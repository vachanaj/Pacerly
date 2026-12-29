# Pacerly – Performance Analysis (REQ17)

<!--
  Charts (copied from loadtest/results/<run>/ on the VM; results/ is git-ignored):
    docs/performance/stress-original/cpu.png   <- loadtest/results/stress-20261218-235247/cpu.png
    docs/performance/stress-final/cpu.png      <- loadtest/results/stress-20261228-135036/cpu.png
    docs/performance/stress-final/postgres.png <- loadtest/results/stress-20261228-135036/postgres.png
-->

**Test period:** 2026-12-18 – 2026-12-28
**System under test:** Pacerly backend on Kubernetes (k3s), namespace `pacerly-app`
**Load generator:** k6, see [`loadtest/`](../loadtest/) (REQ18)

## Summary

- The **original** configuration (one replica per service) and the **final** configuration were tested with the same k6 workload.
- **Original:**
  - At **50 concurrent users** it meets all SLOs (p95 354 ms, p99 759 ms, 0 errors).
  - Under **stress (up to 400 users)** it was limited by **activity-service's CPU**: a single pod at its 500m limit, with activity endpoints at a p95 of 5–10 s.
- **Final** (2–3 replicas, two database indexes, a connection limit per pod, RabbitMQ tuning, a consumer bug fix):
  - At 50 users: **p95 276 ms, p99 525 ms**, 0 errors.
  - Under stress: **+62% throughput** (87.5 → 141.3 req/s), and **p95 and p99 both −86%** (5080 → 712 ms and 10.2 → 1.4 s). Errors stay at about 0%.
- **Remaining bottleneck:** commit latency on the VM's disk. 85% of PostgreSQL's active wait time goes to write-ahead-log (WAL) flushes, on a node at 100% CPU.
- **Found during testing:**
  - RabbitMQ consumers that silently never reconnected (fixed)
  - RabbitMQ using most of its CPU while idle (fixed)
  - re-registered users who can't get a profile (open)

## 1. Goals and SLOs

1. Measure response times and throughput at expected load.
2. Find the load level where the system degrades, and the component that limits it.
3. Remove the bottleneck and verify the improvement with the same tests.

| SLO (checked by k6 thresholds) | Target |
|---|---|
| API error rate | < 1% |
| p95 latency, all API requests | < 500 ms |
| p99 latency, all API requests | < 1500 ms |
| k6 checks passing | > 99% |

These are common targets for interactive web APIs. They weren't given by the course requirements.

## 2. Test environment

| Item | Value |
|---|---|
| Cluster | k3s v1.37, **single node** `m7011e-vm-4`: 4 vCPU, 7.7 GiB RAM, 38 GB virtual disk, no swap |
| Ingress | Traefik, TLS via cert-manager, public domain `group-4-m7011e-ltu.se` |
| Deployment | Helm chart `helm/pacerly`, synced from Git by ArgoCD |
| Services | FastAPI (Python): activity, adaptive-pacing, equipment, user; React frontend |
| Auth | Keycloak (realm `pacerly`), JWT validated on every request |
| Database | **One PostgreSQL 16 pod** (`postgresql-0`) hosting `activities_db`, `paces_db`, `equipment_db`, `user_db` and `keycloak` |
| Messaging | RabbitMQ 3.13: `activity.logged` events on topic exchange `pacerly.events`, two durable queues |
| PostgreSQL settings | defaults: `max_connections` 100 (3 reserved for superusers), `shared_buffers` 128 MB, `synchronous_commit` on |

### 2.1 Configurations

| | Original | Final |
|---|---|---|
| activity-service | 1 replica | **3 replicas** |
| adaptive-pacing-service | 1 | **3** |
| equipment-service | 1 | **3** |
| user-service | 1 | **2** |
| keycloak | 1 | **2** |
| frontend | 1 | **2** |
| Service CPU / memory limits | 500m / 512Mi (Keycloak 1 / 1536Mi) | unchanged |
| RabbitMQ | 500m / 512Mi, default scheduler | **1 CPU / 1Gi**, busy-wait disabled (`+sbwt none +sbwtdcpu none +sbwtdio none`) |
| PostgreSQL | 2 CPU / 1Gi | unchanged |
| DB connections per pod | asyncpg `max_size=10`; SQLAlchemy 5 + 10 overflow | **`DB_POOL_MAX`**: 8 (activity), 5 (others; SQLAlchemy without overflow); Keycloak `KC_DB_POOL_MAX_SIZE=10` |
| Indexes in `activities_db` | primary keys only | **`activities (user_id, started_at DESC)`, `activity_splits (activity_id)`** |
| RabbitMQ consumers | first connection attempt only | **retry until connected** |
| Sum of CPU limits | ≈ 5.7 cores | ≈ 10.9 cores |

Both configurations run on the **same single 4-core node**. The final configuration adds replicas, not hardware.

## 3. Load generator and workload model

The traffic generator (REQ18) is a k6 script in `loadtest/k6/`. It runs as a Kubernetes Job in the same cluster and sends all traffic through the public ingress, so Traefik and TLS are part of every measurement.

- **Users:** 50 Keycloak test users (`loadtest-user-1…50`), created by `seed-users.js`. Each virtual user (VU) logs in once and refreshes its token.
- **Session:** on start, a VU loads its profile and shoes (creating a shoe if needed) and lists its activities. It then repeats random actions with 1–3 s think time:

| Action | Share | Requests |
|---|---|---|
| Open dashboard | 30% | `GET /activities`, `GET /paces` |
| View activity | 25% | `GET /activities/{id}` |
| Log a run | 23% | `POST /activities` (3–25 splits, with shoe), `GET /paces` |
| Check shoes | 8% | `GET /shoes` |
| Edit profile | 6% | `GET /user/me`, `PUT /user/me` |
| Recalculate paces | 4% | `POST /paces/recalculate` |
| Delete a run | 4% | `DELETE /activities/{id}` |

Each `POST /activities` publishes an event that equipment-service and adaptive-pacing-service consume, so the asynchronous path is under load too.

**Workload rationale:** the mix and intensity are **assumptions**, not measured user behaviour. They're read-heavy like most apps, but **deliberately write-heavy and intense** compared with real runners, who log a run perhaps once a day, not every few seconds. This puts enough load on `POST /activities` and the event path to measure them. 50 VUs therefore represent considerably more than 50 real users.

## 4. Method

| Scenario | Profile | Used for |
|---|---|---|
| smoke | 2 VUs, 1 min | functional check before each test series (latency not evaluated) |
| load | ramp to 50 VUs (2 min), hold 5 min, ramp down | baseline at expected load |
| stress | 50 → 100 → 200 → 300 → 400 VUs; 1 min ramp + 2 min hold per step; ~17 min | finding the limit and the bottleneck |

`main.js` also implements `spike` and `soak` scenarios, but they weren't run for this analysis.

`scripts/run-in-cluster.sh` runs each scenario and records the following, sampled every ~5–15 s:
- k6 per-endpoint latency, throughput and errors
- pod CPU and memory (`kubectl top`)
- replica counts
- RabbitMQ queue depth
- PostgreSQL connections
- pod restarts

For the final configuration, two more measurements were recorded:
- VM CPU and disk wait (`vmstat`)
- **PostgreSQL wait events** (`scripts/pg-waits.sh`): active sessions grouped by `wait_event_type` / `wait_event` from `pg_stat_activity`, every 5 s

**Data reset (final configuration):** before each run, the test users were deleted and recreated in Keycloak, and their old profiles removed from `user_db`, so every user started with an empty activity history. Rows of earlier users remain in the tables (see section 9).

## 5. Original configuration

### 5.1 Load test (50 VUs)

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

*Run `load-20261218-225252`, ms. Throughput 30.7 req/s.*

**All SLOs are met at 50 users.** `POST /activities` is the most expensive request, because it does several writes in sequence:
- one INSERT per split
- an outbox insert
- a persistent RabbitMQ publish
- a second database connection for the outbox update

### 5.2 Stress test (up to 400 VUs)

Run `stress-20261218-235247`: 89,360 requests, **87.5 req/s**, errors 0.00%, **p95 5080 ms, p99 10203 ms**. The SLOs fail.

| Endpoint | Service | p50 | p95 | p99 |
|---|---|---|---|---|
| GET /activities | activity | 296 | **5021** | 9279 |
| GET /activities/{id} | activity | 320 | **5493** | 9572 |
| POST /activities | activity | 1287 | **10053** | 16537 |
| DELETE /activities/{id} | activity | 366 | **6013** | 10402 |
| GET /user/me | user | 10 | 23 | 36 |
| PUT /user/me | user | 62 | 219 | 368 |
| GET /shoes | equipment | 7 | 18 | 36 |
| GET /paces | adaptive-pacing | 7 | 23 | 43 |
| POST /paces/recalculate | adaptive-pacing | 58 | 217 | 354 |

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

- Queue depth was 0 in every sample.
- Disk wait peaked at 22–23%.
- No pod restarted.

The system slowed down rather than failing. Throughput plateaued at about 87 req/s, well below what 400 users with about 2 s think time would generate.

![CPU per deployment, original configuration](performance/stress-original/cpu.png)

### 5.3 Bottleneck identification

| Hypothesis | Evidence | Verdict |
|---|---|---|
| activity-service is CPU-bound (one pod, one Python process, 500m limit) | CPU at its 500m limit. **Only** activity endpoints degraded; every other service stayed at a p95 of about 20 ms. | **Confirmed: primary bottleneck** |
| RabbitMQ is CPU-starved | At its 500m limit, and at **308–357m while idle** (Erlang scheduler busy-waiting). It delays the publish step of `POST /activities`. | **Contributing** |
| Shared PostgreSQL | 397m of 2000m; writes from other services on the same instance stayed fast | Not a bottleneck **at this scale** |
| Event consumers fall behind | Queue depth always 0 | Rejected |
| Load generator distorts the results | k6 ≤ 211m | Rejected |

### 5.4 Finding: events were silently dropped after a restart

During the first load run, RabbitMQ had **no queues and only one client connection**, so every `activity.logged` event was dropped. Shoe mileage and pace profiles stopped updating.

**Cause:** after a VM reboot, RabbitMQ needed 66 s to start.
- activity-service connects in its FastAPI `lifespan`. It crashed and was restarted until RabbitMQ was ready.
- equipment-service and adaptive-pacing-service started their consumer with `asyncio.create_task(...)`. The first connection attempt failed **inside the background task**: the exception was never logged, the pod stayed up and `/health` stayed green. aio-pika's `connect_robust` only reconnects after a first successful connection.

The consumers were restarted before the measurements in 5.1 and 5.2. That first run also showed the cost of delivering events: with no queues, `POST /activities` had a p50 of 101 ms; with events delivered to two durable queues, it's 282 ms.

## 6. Changes in the final configuration

| Change | Reason |
|---|---|
| **Scale out:** activity, adaptive-pacing and equipment 3 replicas; user, Keycloak and frontend 2 | Remove the activity-service CPU bottleneck (5.3) |
| **RabbitMQ:** busy-wait disabled, 1 CPU / 1Gi | Stop RabbitMQ using most of its CPU while idle. Idle CPU dropped from 308–357m to **124–149m**. |
| **Consumer retry:** the consumers retry their first RabbitMQ connection every 5 s | Fix the silent event loss (5.4) |
| **Connection budget:** `DB_POOL_MAX` per pod (8 activity, 5 for the others), `KC_DB_POOL_MAX_SIZE=10` | Scaling out multiplies the connection pools. With the original pool sizes, 3 pods × 10 per service + user-service 2 × 15 + Keycloak exceeds PostgreSQL's 97 usable connections. The budget allows at most **84**. |
| **Indexes:** `activities (user_id, started_at DESC)`, `activity_splits (activity_id)` | Both tables had only primary keys. `GET /activities` scanned the whole `activities` table, and `GET /activities/{id}` and the cascading `DELETE /activities/{id}` scanned all of `activity_splits`. By the final runs the tables held over 55,000 activities and 520,000 splits. |

**Verification of the consumer fix:** RabbitMQ and both consumers were restarted at the same time to reproduce the race. The consumer logged `RabbitMQ not ready ([Errno 110] Connection timed out), retrying in 5s`, then `Connected to RabbitMQ; consuming 'adaptive-pacing.activity_logged'`, and both queues reappeared with 3 consumers each.

The indexes are defined in the activities `schema.sql` and were applied once to the existing database. The pool sizes are set in the Helm values of each service.

## 7. Final configuration

### 7.1 Load test (50 VUs): all SLOs met

Run `load-20261228-133800`: 15,116 requests, **31.4 req/s**, 0% errors, **p95 276 ms, p99 525 ms**.

| Endpoint | Original p50 / p95 | **Final p50 / p95** | Final p99 |
|---|---|---|---|
| GET /user/me | 11 / 19 | 13 / 32 | 104 |
| PUT /user/me | 46 / 194 | 52 / 195 | 318 |
| GET /activities | 16 / 28 | **11 / 20** | 25 |
| GET /activities/{id} | 14 / 28 | **10 / 17** | 23 |
| POST /activities | 282 / 858 | **201 / 572** | 770 |
| DELETE /activities/{id} | 44 / 174 | **39 / 152** | 254 |
| GET /shoes | 7 / 15 | 8 / 14 | 24 |
| GET /paces | 7 / 15 | 8 / 14 | 22 |
| POST /paces/recalculate | 44 / 232 | 45 / **190** | 362 |
| **All API p95 / p99** | 354 / 759 | **276 / 525** | |

### 7.2 Stress test (up to 400 VUs)

Run `stress-20261228-135036`: 144,274 requests, **141.3 req/s**, errors 0.0007% (1 request), **p95 712 ms, p99 1381 ms**. p99 meets its SLO; p95 is still above 500 ms.

| Metric | Original | **Final** | Change |
|---|---|---|---|
| Throughput | 87.5 req/s | **141.3 req/s** | **+62%** |
| All API p95 | 5080 ms | **712 ms** | **−86%** |
| All API p99 | 10203 ms | **1381 ms** | **−86%** |
| Error rate | 0.00% | 0.0007% | |

| Endpoint | Original p95 | **Final p95** | Final p50 | Final p99 |
|---|---|---|---|---|
| GET /activities | 5021 | **490** | 33 | 902 |
| GET /activities/{id} | 5493 | **472** | 15 | 895 |
| POST /activities | 10053 | **1477** | 500 | 2130 |
| DELETE /activities/{id} | 6013 | **544** | 112 | 966 |
| GET /user/me | 23 | 75 | 14 | 160 |
| PUT /user/me | 219 | 273 | 99 | 424 |
| GET /shoes | 18 | 70 | 10 | 160 |
| GET /paces | 23 | 67 | 10 | 168 |
| POST /paces/recalculate | 217 | 274 | 89 | 414 |

- The activity endpoints, previously the bottleneck, are **85–91% faster** at p95.
- The other services handle 60% more traffic. They're somewhat slower than in the original run (e.g. `/paces` p95 23 → 67 ms) but still well under the SLO, because they now share a fully loaded node.

### 7.3 Resource evidence

| Measure (stress) | Original | Final |
|---|---|---|
| activity-service CPU, avg / peak per pod | **364m / 500m** (1 pod, at limit) | 160m / ≈ 420m (3 pods) |
| RabbitMQ CPU, avg / peak | **352m / 499m** (at limit) | 236m / 350m (limit 1000m) |
| PostgreSQL CPU, avg / peak | 277m / 397m | 215m / 449m |
| Peak PostgreSQL connections | not recorded | **69** of 97 usable |
| RabbitMQ queue depth (max) | 0 | 0 |
| Disk wait (`wa`) | 22–23% | 24–25% |
| VM CPU | not recorded | **100%** |
| Pod restarts during the test | 0 | 0 |

Doing 62% more work, PostgreSQL used **less** CPU on average than in the original run, despite tables about five times larger, because the indexed queries no longer scan whole tables.

![CPU per deployment, final configuration](performance/stress-final/cpu.png)
![PostgreSQL connections, final configuration](performance/stress-final/postgres.png)

**PostgreSQL wait events:**

| Wait | Load (75 samples) | Stress (331 samples) | Meaning |
|---|---|---|---|
| IO WALSync + LWLock WALWrite (+ WALInitSync) | **97%** | **85%** | commit waits for the WAL flush to disk |
| CPU | 3% | 7% | computing |
| Lock, transactionid | — | 4% | row locked by another transaction (same pace profile or shoe) |
| Client, ClientRead | — | 2% | waiting for the application |

### 7.4 Remaining bottleneck

The final configuration is limited by **write commit latency on the shared virtual disk**, on a **fully used 4-core node**:
- With `synchronous_commit = on`, every commit waits until its write-ahead log is flushed to disk. 85–97% of PostgreSQL's active time is spent on this.
- RabbitMQ's persistent messages go to the same virtual disk.
- The node's CPU is at 100%, shared by the 3 activity pods, RabbitMQ, PostgreSQL, Keycloak, k3s and the k6 generator itself.

This is why `POST /activities` remains the slowest endpoint (p95 1477 ms at 400 VUs). Per request, it does the most commits and a persistent publish. It's also why the overall p95 SLO is met at 50 VUs but not at 400.

## 8. Bottleneck summary

| | Original | Final |
|---|---|---|
| First limit | activity-service CPU (single pod at 500m) | commit latency on the VM disk + node CPU at 100% |
| Evidence | pod at its limit; only activity endpoints slow | 85% WAL waits; VM CPU 100%; services below their limits |
| Stress throughput / p95 | 87.5 req/s / 5080 ms | **141.3 req/s / 712 ms** |
| SLOs at 50 VUs | met | met (better) |

## 9. Threats to validity

- **Synthetic workload.** The action mix and think time are assumptions (section 3), more write-heavy and intense than real use. The absolute numbers describe this workload, not a measured user population.
- **Several changes at once.** The final configuration combines scale-out, database fixes, RabbitMQ tuning and the consumer fix. The overall improvement is measured, but it can't be split exactly between the individual changes. The resource evidence (7.3) shows each targeted problem is gone: no CPU-limited pod, connections under the limit, no large scans.
- **Growing tables.** Old rows remain after each data reset. The original stress test ran with about 4,000–14,000 activities in the table, the final runs with about 57,000–74,000. The final configuration was faster **despite** larger tables, so the improvement is, if anything, understated.
- **Shared infrastructure.** The VM runs on shared university infrastructure, so disk performance may vary between days (the original runs were on 18 December, the final ones on 28 December).
- **Load generator on the same node.** k6 used 160–200m on average and competes with the system under test.
- **Closed workload model.** VUs wait for each response, so throughput falls as latency rises. Latency is the primary metric.
- **Not tested:** sudden bursts (`spike`) and long-running behaviour (`soak`).
- **Sampling.** Resource metrics and wait events are sampled every 5–15 s, so short spikes can be missed.

## 10. Other findings

- **Re-registered users can't get a profile.** `user-service` creates a profile on the first `/user/me`, keyed by the Keycloak user ID, and the email column is unique. When a user is deleted and recreated in Keycloak (new ID, same email), every `/user/me` fails. This happened to the test users during the data reset, and was worked around by deleting their old profiles. **Fix:** in `_get_or_provision_profile`, look up an existing profile by email and update its `user_id`.
- **RabbitMQ memory:** with the original 512Mi limit, RabbitMQ (208–238Mi) ran around its default 40% memory watermark (≈ 205Mi), and its `system_memory_high_watermark` alarm briefly switched on and off. While that alarm is set, RabbitMQ blocks publishers. The final 1Gi limit removes this risk.
- **Resilience:** no pod restarted or was OOMKilled during any load or stress test. The restart counts before and after each run were identical.

## 11. Conclusions

1. The **original configuration** meets the SLOs at realistic load (50 users). Under stress, it is limited by **activity-service's per-pod CPU limit**, with RabbitMQ also CPU-starved.
2. The **final configuration** scales out the services. It also protects the shared PostgreSQL that every replica depends on, with a connection budget and indexes for the hot queries. The result: **+62% throughput** and **−86% p95/p99** under stress, and better latency at realistic load.
3. Scaling stateless services only pays off if the shared stateful components behind them can take the extra concurrency. Here, the database needed a connection budget and indexes for the scale-out to help.
4. The remaining limit is **commit latency on the shared VM disk** on a fully used single node. Removing it needs infrastructure changes or fewer disk flushes per request.
5. Load testing also found and fixed an operational bug (silently lost events) and a RabbitMQ sizing problem, and found one functional bug (profile provisioning for re-registered users).

## 12. Further work (prioritised)

| # | Change | Expected effect |
|---|---|---|
| 1 | Faster storage or a separate node for PostgreSQL; or `synchronous_commit = off` for non-critical writes (risk: losing the last few hundred ms of commits on a crash, without corruption) | Addresses the remaining main bottleneck |
| 2 | Batch split inserts (`executemany`) in `POST /activities` | Fewer round trips; shorter transaction for the slowest endpoint |
| 3 | Paginate `GET /activities` (`LIMIT` + cursor) | Constant response size as a user's history grows |
| 4 | More nodes; run the load generator on a separate machine | Higher capacity; cleaner measurements |
| 5 | Fix profile provisioning for re-registered users | `/user/me` works after re-registration |
| 6 | Index review for the other services (e.g. `fatigue_activity_ledger (user_id, activity_date)` in `paces_db`) | Prevents the same scan problem as data grows |
| 7 | Run `spike` and `soak` | Behaviour under bursts and over time |

## Appendix A – Reproducing the tests

All paths are relative to the repository root. `[Laptop]` means any machine with k6 or Docker; `[Cluster VM]` means a machine with `kubectl` access to `pacerly-app`. Use `tmux` on the VM.

```bash
# [Laptop] once, and to reset the test data before each run: delete and recreate the test users
k6 run -e ACTION=delete -e KEYCLOAK_URL=https://group-4-m7011e-ltu.se/auth -e KEYCLOAK_REALM=pacerly \
       -e KEYCLOAK_ADMIN_USER=<admin> -e KEYCLOAK_ADMIN_PASSWORD=<password> loadtest/k6/seed-users.js
k6 run -e KEYCLOAK_URL=https://group-4-m7011e-ltu.se/auth -e KEYCLOAK_REALM=pacerly \
       -e KEYCLOAK_ADMIN_USER=<admin> -e KEYCLOAK_ADMIN_PASSWORD=<password> loadtest/k6/seed-users.js

# [Cluster VM] remove the old test profiles (part of the reset)
kubectl exec -n pacerly-app postgresql-0 -- sh -c 'PGPASSWORD="${POSTGRES_PASSWORD:-$POSTGRESQL_PASSWORD}" psql -U "${POSTGRES_USER:-postgres}" -d user_db \
  -c "DELETE FROM user_profiles WHERE email LIKE '"'"'loadtest-user-%@loadtest.pacerly.local'"'"';"'

# [Cluster VM] once: configure the in-cluster runner
kubectl apply -n pacerly-app -f loadtest/k8s/k6-config.yaml

# [Cluster VM] run a test with all measurements
export NAMESPACE=pacerly-app POSTGRES_PODS=postgresql-0
export RABBITMQ_POD=$(kubectl get pods -n pacerly-app -o name | grep rabbitmq | cut -d/ -f2)
mkdir -p loadtest/results
vmstat 5 > loadtest/results/vmstat-stress.txt &
./loadtest/scripts/pg-waits.sh loadtest/results/pg-waits-stress.txt &
./loadtest/scripts/run-in-cluster.sh stress        # or: load
kill %1 %2
```

## Appendix B – Test runs

The raw output of each run (k6 output, `summary.json`, CSV samples) was saved on the test VM under `loadtest/results/<run>/`. That folder is git-ignored, so it isn't in the repository. The charts used in this report were copied to `docs/performance/`.

| Run | Run ID | Key numbers |
|---|---|---|
| Original – load | `load-20261218-225252` | 30.7 req/s, p95 354 ms, p99 759 ms |
| Original – stress | `stress-20261218-235247` | 87.5 req/s, p95 5080 ms, p99 10203 ms |
| Final – load | `load-20261228-133800` | 31.4 req/s, p95 276 ms, p99 525 ms |
| Final – stress | `stress-20261228-135036` | 141.3 req/s, p95 712 ms, p99 1381 ms |
