# Pacerly – Performance Analysis (REQ17)

> Copy this file to `PERFORMANCE_REPORT.md` and fill it in from the `results/` folders.
> Replace every _italic placeholder_; delete these quote lines when done.

## 1. Goal and SLOs

We tested how the Pacerly backend on Kubernetes behaves under increasing load, found the component that limits capacity, and verified a fix.

| SLO | Target |
|---|---|
| API error rate | < 1% |
| p95 latency (all API requests) | < 500 ms |
| p99 latency | < 1500 ms |

## 2. Test environment

| Item | Value |
|---|---|
| Cluster | _e.g. minikube 1.34, 4 CPU / 8 GB, single node_ |
| Services | _replicas, CPU/memory requests and limits per deployment_ |
| Databases | _PostgreSQL version, resources_ |
| Message broker | _RabbitMQ version_ |
| Autoscaling | _HPA settings, or "none"_ |
| Load generator | k6 1.0.0, running as a Kubernetes Job (`loadtest/`) |
| Test data | _N Keycloak test users; DB state before the test_ |

## 3. Workload model

> Summarise the user journey and action mix from `loadtest/README.md`.

## 4. Scenarios run

| Scenario | Profile | Date | Results folder |
|---|---|---|---|
| Load (baseline) | 50 VUs, 5 min hold | | `results/load-...` |
| Stress | 50 → 400 VUs in steps | | `results/stress-...` |
| Spike | 10 → 300 VUs in 10 s | | |
| Soak | 40 VUs, 30 min | | |

## 5. Results

### 5.1 Baseline (load test)

| Endpoint | req/s | p50 | p95 | p99 | errors |
|---|---|---|---|---|---|
| GET /activities | | | | | |
| POST /activities | | | | | |
| GET /activities/{id} | | | | | |
| GET /paces | | | | | |
| GET /shoes | | | | | |
| GET /user/me | | | | | |
| **All API** | | | | | |

_One or two sentences: SLOs met or not?_

### 5.2 Stress test: finding the breaking point

| VUs | Throughput (req/s) | p95 (ms) | p99 (ms) | Error rate |
|---|---|---|---|---|
| 50 | | | | |
| 100 | | | | |
| 200 | | | | |
| 300 | | | | |
| 400 | | | | |

> Get per-step numbers by running `stress` with a smaller `SCALE` per step, by reading the
> time series in Grafana, or by running `load` at several `SCALE` values.

![CPU per deployment](results/stress-.../cpu.png)
![RabbitMQ queue depth](results/stress-.../rabbitmq.png)

**Breaking point:** _e.g. "Above ~150 VUs (~110 req/s), p95 exceeded 500 ms and errors appeared at 250 VUs."_

## 6. Bottleneck identification

> For each candidate: what you expected, what the data showed, and the verdict.
> Show evidence (chart, numbers), not only conclusions.

| # | Hypothesis | Evidence | Verdict |
|---|---|---|---|
| 1 | activity-service CPU-limited (single process / CPU limit) | _cpu-per-pod.png: pods at 500m limit from 100 VUs_ | _Confirmed / Rejected_ |
| 2 | DB connection pool (max 10) exhausted | _postgres.csv flat at 10, DB CPU 30%_ | |
| 3 | POST /activities: one INSERT per split | _slowest endpoint, p95 = … ms_ | |
| 4 | GET /activities unpaginated: grows with data | _latency vs activity_list_size in soak_ | |
| 5 | adaptive-pacing consumer can't keep up | _rabbitmq.png queue depth_ | |
| 6 | Postgres itself (CPU / I/O) | | |

**Primary bottleneck:** _…_ **Secondary:** _…_

## 7. Optimisation and re-test

| Change | Why |
|---|---|
| _e.g. HPA 1–5 replicas at 70% CPU_ | _…_ |
| _e.g. `executemany` for splits_ | _…_ |

| Metric (stress, same profile) | Before | After | Change |
|---|---|---|---|
| Max VUs within SLO | | | |
| Peak throughput (req/s) | | | |
| p95 at 200 VUs | | | |
| Error rate at peak | | | |

## 8. Conclusions and further work

- _Capacity of current setup: …_
- _Remaining bottleneck: …_
- _Recommended next steps: pagination, indexes, separate consumer deployments, connection pooler (PgBouncer), …_

## Appendix: how to reproduce

See `loadtest/README.md`. Commands used:

```bash
./scripts/run-in-cluster.sh load
./scripts/run-in-cluster.sh stress
```
