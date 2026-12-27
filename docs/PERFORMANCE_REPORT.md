# Pacerly – Performance Analysis (REQ17)

<!--
  Charts: copy the PNGs from loadtest/results/<run>/ into docs/performance/<run>/
  (results/ is git-ignored) and check the image paths below.
  Items marked TODO need a value you can only read from the result files.
-->

**Date:** 2026-12-18 – 2026-12-19
**System under test:** Pacerly backend on Kubernetes (k3s), `pacerly-app` namespace
**Load generator:** k6, see [`loadtest/`](../loadtest/README.md) (REQ18)

## Summary

- At **50 concurrent users** (realistic load), the system meets all SLOs: 0% errors, p95 354 ms, p99 759 ms.
- Under **stress (up to 400 users)**, the first bottleneck was **activity-service's CPU limit**. A single pod sat at its 500m limit, and every activity endpoint slowed to a p95 of 5–10 s. Services that don't go through activity-service stayed at a p95 of about 20 ms.
- **Fix:** a Horizontal Pod Autoscaler (2–4 replicas) for activity-service. Overall **p95 −41%** (5080 → 2991 ms), **p99 −54%** (10.2 → 4.7 s), `POST /activities` p99 −62%, throughput +10%.
- The first HPA attempt was undermined by **ArgoCD resetting the replica count to 1 every ~160 s**, a GitOps/autoscaling conflict. Fixed by making `replicas` conditional in the Helm chart and managing the HPA from Git.
- After the fix, the bottleneck **shifted to the node**: VM CPU reached 100%, with **PostgreSQL as the largest consumer** (862m average). Capacity is now limited by running everything on one 4-core VM.
- Found along the way:
  - **Lost events:** after a VM reboot, two RabbitMQ consumers never reconnected. The failure was silent: no queues, events dropped, and health checks still OK.
  - **RabbitMQ** used 60–70% of its 500m CPU limit while **idle**.

## 1. Goals and SLOs

1. Measure response times and throughput at expected load (baseline).
2. Find the load level where the system degrades, and the component that limits it.
3. Remove the main bottleneck and verify the improvement with the same test.

| SLO (checked by k6 thresholds) | Target |
|---|---|
| API error rate | < 1% |
| p95 latency, all API requests | < 500 ms |
| p99 latency, all API requests | < 1500 ms |
| k6 checks passing | > 99% |

## 2. Test environment

| Item | Value |
|---|---|
| Cluster | k3s, **single node** `m7011e-vm-4`: 4 vCPU, 7.7 GiB RAM, no swap |
| Ingress | Traefik, TLS via cert-manager, public domain |
| Deployment | Helm chart `helm/pacerly`, synced by **ArgoCD** |
| Services | FastAPI (Python/asyncpg): activity, adaptive-pacing, equipment, user; React frontend |
| Auth | Keycloak (realm `pacerly`, client `pacerly-frontend`), JWT on every request |
| Database | **One shared PostgreSQL** pod (`postgresql-0`) hosting a database per service |
| Messaging | RabbitMQ: `activity.logged` events on topic exchange `pacerly.events` |
| Replicas (initial) | 1 of every component |
| DB connection pools | asyncpg `max_size=10` per pod (activity, adaptive-pacing, equipment) |

Resource requests and limits as deployed:

| Workload | CPU request | CPU limit | Memory limit |
|---|---|---|---|
| activity-service | 100m | 500m | 512Mi |
| adaptive-pacing-service | 100m | 500m | 512Mi |
| equipment-service | 100m | 500m | 512Mi |
| user-service | 100m | 500m | 512Mi |
| rabbitmq | 100m | 500m | 512Mi |
| keycloak | 300m | 1 | 1536Mi |
| postgresql | 250m | 2 | 1Gi |
| frontend | 50m | 200m | 128Mi |

The CPU limits add up to about 6.2 cores on a 4-core node, so the node is overcommitted.

## 3. Load generator and workload model

The traffic generator (REQ18) is a k6 script in `loadtest/k6/`. It runs as a Kubernetes Job in the same cluster and sends traffic through the public ingress, so Traefik and TLS are included in every measurement.

- **Users:** 50 Keycloak test users (`loadtest-user-1…50`), created by `seed-users.js`. Each virtual user (VU) logs in once (password grant) and refreshes its token, so Keycloak isn't hit on every request.
- **Session:** on start, a VU loads its profile and shoes (creating a shoe if it has none) and lists its activities. It then repeats random actions with 1–3 s think time:

| Action | Share | Requests |
|---|---|---|
| Open dashboard | 30% | `GET /activities`, `GET /paces` |
| View activity | 25% | `GET /activities/{id}` |
| Log a run | 23% | `POST /activities` (3–25 per-km splits, with shoe), `GET /paces` |
| Check shoes | 8% | `GET /shoes` |
| Edit profile | 6% | `GET /user/me`, `PUT /user/me` |
| Recalculate paces | 4% | `POST /paces/recalculate` |
| Delete a run | 4% | `DELETE /activities/{id}` |

Each `POST /activities` also publishes an event that is consumed by equipment-service (shoe mileage) and adaptive-pacing-service (fatigue and pace targets), so the asynchronous path is under load too.

**Scenarios used**

| Scenario | Profile |
|---|---|
| smoke | 2 VUs, 1 min |
| load | ramp to 50 VUs (2 min), hold 5 min, ramp down |
| stress | 50 → 100 → 200 → 300 → 400 VUs; 1 min ramp + 2 min hold per step; ~17 min |

**Metrics collected** (`scripts/run-in-cluster.sh` / `collect-metrics.sh`, sampled every ~5–15 s):
- k6: per-endpoint latency (p50/p90/p95/p99/max), throughput, errors
- pod CPU and memory (`kubectl top`)
- deployment and HPA replica counts
- RabbitMQ queue depth
- PostgreSQL connections (from the after-fix runs onward)
- pod restarts and events
- VM CPU and disk wait (`vmstat`)

## 4. Results

### 4.1 Smoke test

2 VUs for 1 min: 90 requests, **0% errors**, p95 319 ms. All endpoints worked. `POST /activities` was already the slowest endpoint (avg 292 ms, p90 553 ms; reads were about 50 ms).

### 4.2 Baseline: load test (50 VUs)

The load test was run twice. Between the runs we found that domain events were being lost (see 4.3).

| Endpoint | p50 | p95 | p99 | Errors |
|---|---|---|---|---|
| GET /user/me | 11 | 19 | 26 | 0% |
| PUT /user/me | 46 | 194 | 319 | 0% |
| GET /activities | 16 | 28 | 37 | 0% |
| GET /activities/{id} | 14 | 28 | 40 | 0% |
| **POST /activities** | **282** | **858** | **1430** | 0% |
| DELETE /activities/{id} | 44 | 174 | 294 | 0% |
| GET /shoes | 7 | 15 | 23 | 0% |
| GET /paces | 7 | 15 | 22 | 0% |
| POST /paces/recalculate | 44 | 232 | 419 | 0% |
| **All API** | | **354** | **759** | **0%** |

*Run 2 (events delivered), `results/load-20261218-225252`. All values in ms. Throughput: 30.7 req/s.*

**All SLOs are met at 50 users.** Reads are fast (p95 15–40 ms). Writes are slower. `POST /activities` is the most expensive request: per call it does one INSERT per split, an outbox insert, a persistent RabbitMQ publish and a second pool checkout for the outbox update.

Throughput at this level is set by the user model (50 VUs × 1–3 s think time), not by the system's capacity.

### 4.3 Finding: events were silently dropped after a restart

During the first load run, RabbitMQ had **no queues and no bindings**, and only **one** client connection (activity-service). Every `activity.logged` event was published to an exchange with nothing bound to it, so it was discarded.

**Root cause:** the VM had rebooted, and RabbitMQ needed 66 s to start.
- activity-service connects to RabbitMQ in its FastAPI `lifespan`. It crashed and was restarted by Kubernetes until RabbitMQ was ready, and then connected.
- equipment-service and adaptive-pacing-service start their consumer with `asyncio.create_task(consume_events())`. The first connection attempt failed **inside the background task**, so the exception was never logged, the pod never crashed and `/health` stayed green. aio-pika's `connect_robust` only reconnects after an initial connection has succeeded.

After restarting the two consumers, both queues appeared with one consumer each. The comparison shows what delivering events costs:

| POST /activities | Run 1: events dropped | Run 2: events delivered | Change |
|---|---|---|---|
| p50 | 101 ms | 282 ms | 2.8× |
| p95 | 514 ms | 858 ms | +67% |
| avg | 176 ms | 353 ms | 2.0× |
| All API p95 | 170 ms | 354 ms | 2.1× |

With queues in place, every persistent message goes to two durable queues and must be confirmed before the request returns.

**Fix (code):** wrap the initial RabbitMQ connection in a retry loop, or connect in `lifespan` so a failure crashes the pod.

### 4.4 Stress test before optimisation (up to 400 VUs)

`results/stress-20261218-235247`: 1021 s, 89,360 requests, **87.5 req/s**, errors 0.00%, **p95 5080 ms, p99 10203 ms**. The SLOs fail.

| Endpoint | Service | p50 | p95 | p99 | max |
|---|---|---|---|---|---|
| GET /activities | activity | 296 | **5021** | 9279 | 32240 |
| GET /activities/{id} | activity | 320 | **5493** | 9572 | 26532 |
| POST /activities | activity | 1287 | **10053** | 16537 | 40606 |
| DELETE /activities/{id} | activity | 366 | **6013** | 10402 | 18435 |
| GET /user/me | user | 10 | 23 | 36 | 152 |
| PUT /user/me | user | 62 | 219 | 368 | 658 |
| GET /shoes | equipment | 7 | 18 | 36 | 390 |
| GET /paces | adaptive-pacing | 7 | 23 | 43 | 481 |
| POST /paces/recalculate | adaptive-pacing | 58 | 217 | 354 | 746 |

| Pod | Avg CPU | Peak CPU | Limit |
|---|---|---|---|
| **activity-service** | 364m | **500m** | 500m |
| **rabbitmq** | 352m | **499m** | 500m |
| postgresql | 277m | 397m | 2000m |
| k6 (load generator) | 163m | 211m | 2000m |
| keycloak | 129m | 553m | 1000m |
| adaptive-pacing-service | 107m | 167m | 500m |
| user-service | 50m | 79m | 500m |
| equipment-service | 37m | 56m | 500m |

- RabbitMQ queue depth was 0 in every sample.
- Disk wait (`vmstat wa`) peaked at 22–23%.
- No pod restarts or OOMKills.

The system didn't fail with errors. It got slower: requests waited instead of failing. Throughput plateaued at about 87 req/s, well below the roughly 200 req/s that 400 users with about 2 s think time would generate.

<!-- TODO (optional): breaking point. Run in the results folder:
     awk -F, '$2 ~ /^activity-service/ {if(!t0)t0=$1; printf "%5.1f min  %4d m\n", ($1-t0)/60, $3}' pods.csv
     and map the minute where CPU stays at ~500m to the stage: 0–3 min = 50 VUs, 3–6 = 100, 6–9 = 200, 9–12 = 300, 12–15 = 400. -->
**Breaking point:** activity-service reaches its CPU limit at approximately **TODO** VUs.

![CPU per deployment before](performance/stress-before/cpu.png)

### 4.5 Bottleneck identification

| # | Hypothesis | Evidence | Verdict |
|---|---|---|---|
| 1 | activity-service is CPU-bound (one pod, one Python process, 500m limit) | CPU at its 500m limit; **only** activity endpoints degraded (p95 5–10 s); every other service stayed at a p95 of about 20 ms | **Confirmed: primary bottleneck** |
| 2 | Shared PostgreSQL is the limit | 397m of 2000m; writes in other services on the same DB stayed fast (`PUT /user/me` p95 219 ms); disk wait ≤ 23% | **Rejected** as first bottleneck |
| 3 | RabbitMQ throttling slows `POST /activities` | At its CPU limit in every run, including while idle (see 6); `POST /activities` 2.8× slower once events were persisted | **Contributing** |
| 4 | Event consumers can't keep up | Queue depth 0 in every sample; adaptive-pacing ≤ 193m | **Rejected** |
| 5 | `POST /activities` does too many sequential round trips | Slowest endpoint in every run; one INSERT per split (up to 25) while holding a pool connection | **Supported** (adds to #1) |
| 6 | `GET /activities` grows with data (no pagination) | The test keeps adding activities; every list call returns all of a user's rows | **Plausible**, not isolated (see 7) |
| 7 | DB connection pool (10 per pod) exhausted | Not measured in the before run (connection collector not yet working) | **Not verified** |
| 8 | The load generator distorts results | k6 ≤ 211m in the before run | **Rejected** (see 7) |

## 5. Optimisation: autoscaling activity-service

**Change:** a HorizontalPodAutoscaler for activity-service, `minReplicas: 2`, `maxReplicas: 4`, target **350m average CPU per pod**.

An absolute target (`AverageValue`) was used because a percentage target is relative to the CPU *request* (100m): "70%" would mean scaling at 70m. 350m scales out before a pod reaches its 500m limit.

### 5.1 First attempt: ArgoCD fought the HPA

`results/stress-20261219-002805` showed the ready replica count going **2 → 1 → 2 → … → 4 → 1 → 2 → 4**, dropping to 1 every **~160 s**, starting 96 s into the test. That's too regular to come from the load. Evidence:
- Kubernetes events showed `Scaled down replica set … to 1` with **no** matching HPA event, followed by the HPA reporting `Current number of replicas below Spec.MinReplicas`.
- The Deployment's `managedFields` showed `argocd-controller` updating it during the test.
- 18 different activity-service pod names appeared, although the maximum was 4.

ArgoCD's self-heal kept re-applying `replicas: {{ .Values.replicaCount }}` (= 1) from the Helm chart, undoing the HPA. Pods deleted mid-request caused **errors only on activity endpoints (0.4–0.85%)**.

This run (106.4 req/s, p95 2478 ms, p99 7620 ms, 0.23% errors) is therefore **excluded** from the before/after comparison.

**Fix (GitOps):**
- `charts/activity-service/templates/deployment.yaml` renders `replicas` only when `autoscaling.enabled` is false.
- A new `templates/hpa.yaml` creates the HPA from `values.yaml` (`autoscaling.enabled/minReplicas/maxReplicas/targetCPU`).

After the sync, the deployment stayed at 2/2 through several ArgoCD reconcile cycles.

### 5.2 Stress test after optimisation

`results/stress-20261219-013338`: 1022 s, 98,601 requests. The HPA scaled **2 → 3** after ~7.5 min and **3 → 4** after ~11 min, then held at 4. There were no drops and no restarts.

| Metric | Before (1 pod) | After (HPA 2–4) | Change |
|---|---|---|---|
| Throughput | 87.5 req/s | 96.5 req/s | **+10%** |
| All API p95 | 5080 ms | 2991 ms | **−41%** |
| All API p99 | 10203 ms | 4686 ms | **−54%** |
| POST /activities p95 | 10053 ms | 4854 ms | **−52%** |
| POST /activities p99 | 16537 ms | 6280 ms | **−62%** |
| POST /activities max | 40.6 s | 11.4 s | −72% |
| GET /activities p95 | 5021 ms | 2946 ms | −41% |
| Error rate | 0.00% | 0.05% | +0.05 pp |
| activity-service CPU | 1 pod at 500m limit | 4 pods, peaks 351–464m | limit no longer reached |

p95 per endpoint (ms):

| Endpoint | Before | After |
|---|---|---|
| GET /activities | 5021 | 2946 |
| GET /activities/{id} | 5493 | 2769 |
| POST /activities | 10053 | 4854 |
| DELETE /activities/{id} | 6013 | 2756 |
| GET /user/me | 23 | 1461 |
| PUT /user/me | 219 | 1543 |
| GET /shoes | 18 | 1393 |
| GET /paces | 23 | 1379 |
| POST /paces/recalculate | 217 | 1652 |

![activity-service replicas after](performance/stress-after/replicas.png)

### 5.3 The bottleneck shifted to the node

| Pod | Avg CPU before | Avg CPU after | Peak after |
|---|---|---|---|
| **postgresql** | 277m | **862m** | 1351m |
| activity-service (sum of pods) | 364m | ~1050m (4 pods) | — |
| rabbitmq | 352m | 328m | 484m (limit 500m) |
| k6 | 163m | 250m | 388m |
| keycloak | 129m | 133m | 1001m |

- **VM CPU reached 100%** (`vmstat`).
- Services whose code didn't change slowed together: `/user/me`, `/shoes` and `/paces` went from a p95 of about 20 ms to about 1.4 s.

With the per-pod limit removed, more requests reach PostgreSQL. Its CPU tripled, and together with 4 activity pods, RabbitMQ, Keycloak, k3s, ArgoCD and the k6 generator, it saturates the single 4-core node. More activity replicas wouldn't help, because they would compete for the same cores.

The system's capacity is now limited by the **single node**, and **PostgreSQL** is its largest consumer.

![CPU per deployment after](performance/stress-after/cpu.png)

The SLOs still fail at 400 VUs, but tail latency is halved, and the slowdown is spread evenly instead of concentrated in one overloaded pod.

## 6. Other observations

- **RabbitMQ CPU at idle:** with no traffic, RabbitMQ measured **308–357m** (5 samples, 10 s apart), and 409–500m during the cool-down after a test. This matches Erlang scheduler busy-waiting in a CPU-limited container. Most of its 500m budget is used before any message arrives.
- **RabbitMQ memory alarm:** the log shows `system_memory_high_watermark` set at 14:47 UTC, cleared at 16:06, and set again at 16:07 on 2026-12-18. RabbitMQ used 208–238Mi, just around the default 40% watermark of a 512Mi limit (≈205Mi). While the alarm is set, RabbitMQ blocks publishers. It wasn't active during the later runs, but the margin is thin.
- **Resilience:** no pod restarted or was OOMKilled in any test.

## 7. Threats to validity

- **Growing test data.** Activities accumulate across runs, and `GET /activities` returns all of a user's rows. By rough count (creates minus deletes), test users had ≈70 activities each at the start of the before-stress run and ≈540 at the start of the after-stress run.
  - The "after" run therefore did **more work per request**, so the improvement is, if anything, **understated**.
  - It also partly explains the rise in PostgreSQL CPU.
  - <!-- TODO: confirm with the activity_list_size metric in each run's summary.json (raw.metrics.activity_list_size.values). -->
  - Future runs should reset the test users' data between runs.
- **Load generator on the same node.** k6 used 160–250m on average. It takes CPU from the system under test, so the measured capacity is slightly pessimistic.
- **Closed workload model.** VUs wait for each response, so throughput falls as latency rises. Throughput numbers are therefore conservative, and latency is the primary metric.
- **Environment changes.** The ArgoCD sync that introduced the HPA also replaced the keycloak, user, equipment, adaptive-pacing and frontend pods. <!-- TODO: state whether that sync contained other code changes. -->
- **Sampling.** Resource metrics are sampled every ~5–15 s, so short spikes, e.g. queue bursts, can be missed.

## 8. Conclusions

1. At **realistic load (50 users)**, Pacerly meets its SLOs: p95 354 ms, p99 759 ms, 0 errors.
2. The **first bottleneck** under stress was **activity-service's per-pod CPU limit**: a single Python process capped at 500m, handling the most expensive endpoint (`POST /activities`).
3. **Horizontal autoscaling** removed that bottleneck: p95 −41%, p99 −54%, `POST /activities` p99 −62%. It only worked after the **GitOps conflict** was resolved, by having Helm stop setting `replicas` when the HPA owns it.
4. The **next bottleneck** is the **single 4-core node**, with **PostgreSQL** as its largest consumer.
5. Testing also revealed a **correctness bug** (silently lost events after a restart) and a **RabbitMQ sizing problem** (idle CPU burn, memory watermark).

## 9. Further work (prioritised)

| Priority | Change | Expected effect |
|---|---|---|
| 1 | Retry or crash on the initial RabbitMQ connection in the consumers | No more silent event loss after restarts |
| 2 | Paginate `GET /activities` (`LIMIT`/cursor) + index `activities(user_id, started_at DESC)` | Constant cost per request; less PostgreSQL and activity CPU |
| 3 | Batch split inserts (`executemany`) in `POST /activities` | Fewer DB round trips; shorter connection hold time |
| 4 | RabbitMQ: disable busy-wait (`RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS="+sbwt none +sbwtdcpu none +sbwtdio none"`), raise its memory limit | Frees ~300m of node CPU; avoids publisher blocking |
| 5 | Add a second node, or move k6 to a separate machine | Raises the node-level ceiling; cleaner measurements |
| 6 | PostgreSQL: tune or add a connection pooler (PgBouncer), consider per-service instances | Reduces the shared-database contention seen after the fix |

All changes go through Git and Helm, because ArgoCD reverts manual `kubectl` changes.

## Appendix A – Reproducing the tests

See [`loadtest/README.md`](../loadtest/README.md). In short:

```bash
# once
kubectl apply -n pacerly-app -f loadtest/k8s/k6-config.yaml
k6 run -e KEYCLOAK_URL=https://group-4-m7011e-ltu.se/auth -e KEYCLOAK_REALM=pacerly \
       -e KEYCLOAK_ADMIN_USER=... -e KEYCLOAK_ADMIN_PASSWORD=... loadtest/k6/seed-users.js

# per run (on the VM)
export NAMESPACE=pacerly-app RABBITMQ_POD=<rabbitmq-pod> POSTGRES_PODS=postgresql-0
cd loadtest && ./scripts/run-in-cluster.sh load      # or: stress
```

## Appendix B – Result folders

| Run | Folder | Notes |
|---|---|---|
| Load 1 (events dropped) | `results/load-20261218-200400` | 31.4 req/s, p95 170 ms, p99 550 ms |
| Load 2 (baseline) | `results/load-20261218-225252` | 30.7 req/s, p95 354 ms, p99 759 ms |
| Stress before | `results/stress-20261218-235247` | 87.5 req/s, p95 5080 ms, p99 10203 ms |
| Stress, HPA + ArgoCD conflict | `results/stress-20261219-002805` | 106.4 req/s, p95 2478 ms, p99 7620 ms, 0.23% errors (excluded) |
| Stress after | `results/stress-20261219-013338` <!-- TODO: check exact folder name --> | 96.5 req/s, p95 2991 ms, p99 4686 ms |
