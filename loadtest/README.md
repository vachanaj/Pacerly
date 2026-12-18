# Pacerly load testing (k6)

This folder holds the traffic generator for **REQ18** and the tooling that produces the evidence for the performance analysis in **REQ17**. The report itself goes in `PERFORMANCE_REPORT.md` (start from `PERFORMANCE_REPORT_TEMPLATE.md`).

```
loadtest/
├── k6/
│   ├── main.js          # the load test: virtual runners using the app (5 scenarios)
│   ├── config.js        # URLs, Keycloak settings, paths (all overridable with -e)
│   ├── auth.js          # Keycloak login + token refresh per virtual user
│   ├── payloads.js      # realistic activities (with per-km splits), shoes, profiles
│   └── seed-users.js    # creates/deletes the test users in Keycloak
├── k8s/
│   ├── k6-config.yaml   # ConfigMap + Secret: where k6 sends traffic
│   └── k6-job.yaml      # Job that runs k6 inside the cluster
├── scripts/
│   ├── run-in-cluster.sh   # one command: run a scenario + collect all evidence
│   ├── collect-metrics.sh  # samples pod CPU/memory, replicas, HPA, RabbitMQ, Postgres
│   └── plot_metrics.py     # turns those samples into PNG charts
└── results/             # created by the scripts, one folder per run
```

## What the traffic looks like

Each virtual user (VU) logs in to Keycloak as one of the test users, opens the app (`GET /user/me`, `GET /shoes`, creates a shoe if needed, `GET /activities`), then repeats random actions with 1–3 s of "think time" between them:

| Action | Share | Requests |
|---|---|---|
| Open dashboard | 30% | `GET /activities`, `GET /paces` |
| View an activity | 25% | `GET /activities/{id}` |
| Log a run | 23% | `POST /activities` (3–25 splits, with shoe) then `GET /paces` |
| Check shoes | 8% | `GET /shoes` |
| Edit profile | 6% | `GET /user/me`, `PUT /user/me` |
| Recalculate paces | 4% | `POST /paces/recalculate` |
| Delete a run | 4% | `DELETE /activities/{id}` |

Every `POST /activities` also publishes an `activity.logged` event, so the test loads the **asynchronous path** too: RabbitMQ → equipment-service and adaptive-pacing-service consumers.

## Scenarios

| `SCENARIO` | Shape | Answers the question |
|---|---|---|
| `smoke` | 2 VUs, 1 min | Does everything work? Run this first. |
| `load` | ramp to 50 VUs, hold 5 min | Is it fast at normal expected load? |
| `stress` | 50 → 100 → 200 → 300 → 400 VUs in steps | Where is the limit and what breaks first? |
| `spike` | 10 → 300 VUs in 10 s, then back | Does it survive a burst, and does it recover / autoscale? |
| `soak` | 40 VUs for 30 min (`SOAK_DURATION`) | Does it degrade over time (memory, growing tables)? |

`SCALE` multiplies all VU counts. On a small cluster (e.g. minikube) start with `SCALE=0.5`.

**Pass/fail criteria (SLOs)** are defined in `main.js`: API error rate < 1%, p95 < 500 ms, p99 < 1500 ms, checks > 99%. k6 exits with a non-zero code when one is crossed. In a stress test that is expected, since the point is to find where it happens.

## One-time setup

### 1. Keycloak

- On the client the frontend uses (default `pacerly-frontend`), enable **Direct access grants**. k6 logs in with username and password, so it needs that. If the client is confidential, also put its secret in `KEYCLOAK_CLIENT_SECRET`.
- **Issuer gotcha:** the token's `iss` claim contains the Keycloak URL used to get it. If k6 uses an in-cluster URL (`http://keycloak:8080`) but your services expect the public one, every request returns **401**. Use the same Keycloak URL your frontend uses, or configure Keycloak's hostname (`KC_HOSTNAME`) so the issuer is always the same.
- Create the test users (50 by default):

```bash
cd loadtest/k6
k6 run -e KEYCLOAK_URL=https://<your-keycloak> -e KEYCLOAK_REALM=pacerly \
       -e KEYCLOAK_ADMIN_USER=admin -e KEYCLOAK_ADMIN_PASSWORD='<admin-password>' \
       -e NUM_USERS=50 seed-users.js
```

(Remove them later with `-e ACTION=delete`.)

### 2. Tools

- [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) locally, for the smoke test and the seeder.
- `metrics-server` in the cluster so `kubectl top` works (minikube: `minikube addons enable metrics-server`).
- Python 3 with `matplotlib` for the charts.

### 3. Point k6 at your app

Edit `k8s/k6-config.yaml` (`BASE_URL`, `HOST_HEADER`, `KEYCLOAK_*`), then:

```bash
kubectl apply -n <namespace> -f k8s/k6-config.yaml
```

The paths default to `/user/me`, `/activities`, `/shoes` and `/paces`. Override them with `PATH_*` env vars if your Ingress uses prefixes.

## Running

**Smoke test from your machine first:**

```bash
cd loadtest/k6
k6 run -e SCENARIO=smoke -e BASE_URL=https://<your-ingress> -e KEYCLOAK_URL=https://<your-keycloak> main.js
```

**Real tests inside the cluster** (the load generator then doesn't depend on your laptop's network or CPU):

```bash
cd loadtest
export NAMESPACE=<namespace>
export RABBITMQ_POD=<rabbitmq-pod-name>                         # optional, shows consumer backlog
export POSTGRES_PODS="<activity-db-pod> <pacing-db-pod> <equipment-db-pod>"   # optional, shows DB connections

./scripts/run-in-cluster.sh load
./scripts/run-in-cluster.sh stress
./scripts/run-in-cluster.sh spike
```

Each run writes `results/<scenario>-<timestamp>/` containing:

| File | Contents |
|---|---|
| `k6-output.txt` | full k6 output with the per-endpoint latency table |
| `summary.json` | the same numbers, machine-readable |
| `pods.csv`, `cpu.png`, `cpu-per-pod.png`, `memory.png` | which pod ran hot |
| `replicas.csv`, `replicas.png`, `hpa.csv` | whether and when autoscaling reacted |
| `rabbitmq.csv`, `rabbitmq.png` | whether consumers keep up (a growing queue means they don't) |
| `postgres.csv`, `postgres.png` | DB connections (a flat line at the pool limit means pool exhaustion) |
| `restarts.txt`, `events.txt` | OOMKills, failed probes, restarts during the test |
| `before.txt`, `after.txt` | deployments, HPAs and pods before and after |

**Sanity check:** in `pods.csv`, make sure the `k6-...` pod itself did not sit at its CPU limit. If it did, the load generator was the bottleneck: raise its limit in `k6-job.yaml` or lower `SCALE`.

## Where to look for bottlenecks (hypotheses from the code)

Use the stress test to confirm or reject each of these with evidence. That *is* the "bottleneck identification" part of REQ17.

1. **DB connection pools are small.** activity, equipment and adaptive-pacing each use `asyncpg.create_pool(max_size=10)` per pod. Under load, requests queue waiting for a connection. *Signature:* latency rises while app CPU and Postgres CPU are not saturated, and `postgres.csv` shows connections flat at 10 × replicas. In adaptive-pacing and equipment, the **RabbitMQ consumer shares the same pool** as the HTTP endpoints.
2. **`POST /activities` makes many sequential round trips.** It does one `INSERT` per split in a loop (up to ~25 for a long run), an outbox insert, a persistent RabbitMQ publish, then a *second* pool checkout for the outbox `UPDATE`. Expect it to be the slowest endpoint. *Fix to test:* `conn.executemany(...)` for the splits.
3. **`GET /activities` has no pagination.** It returns *all* of a user's activities with `SELECT *`. As the test creates runs, responses grow, and latency and CPU (JSON serialization) climb over time. Watch the `activity_list_size` metric in the k6 output and the soak test. *Fix to test:* `LIMIT/OFFSET` or a cursor, plus an index on `activities(user_id, started_at DESC)`.
4. **Adaptive-pacing consumer backlog.** For every event it runs a 7-day `SUM` over `fatigue_activity_ledger` and an upsert. With `prefetch_count=10` and one consumer per pod, the queue can grow faster than it drains. *Signature:* rising `adaptive-pacing.activity.logged` depth in `rabbitmq.png` while HTTP latency looks fine, meaning users see stale paces. *Fix to test:* index on `(user_id, activity_date)`, more replicas, or a separate consumer deployment.
5. **One Python process per pod.** If each container runs a single uvicorn worker, a pod can use at most ~1 CPU core, and much less if its CPU limit is e.g. `500m`, in which case it gets **throttled**. *Signature:* a service's pods pinned at their CPU limit in `cpu-per-pod.png`. *Fix to test:* HPA on CPU, more replicas, or higher limits.
6. **JWT validation (`shared.auth`).** Check whether it caches Keycloak's public keys (JWKS). If it fetches them per request, Keycloak becomes a hidden dependency of every call. *Signature:* Keycloak CPU rises with API traffic even though k6 only logs in occasionally.
7. **user-service** uses SQLAlchemy's default pool (5 + 10 overflow) and runs a select (plus insert on first call) on every `/user/me`.

## Suggested workflow for the report

1. `smoke` → fix anything that fails.
2. `load` → your **baseline** numbers.
3. `stress` → find the **breaking point** (the VU level where p95 or errors jump) and *which resource saturated first*.
4. Apply **one** fix for the main bottleneck (e.g. HPA plus bigger pools, or batched split inserts).
5. Re-run `stress` and compare **before and after** in a table.
6. Optional: `spike` (autoscaling reaction time) and `soak` (degradation over time).
