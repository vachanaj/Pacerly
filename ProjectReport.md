# Lab Report
**Domain:** `https://group-4-m7011e-ltu.se`  
**Kubernetes Namespace:** `pacerly-app`     
**Team:** Gia Bach Chu, Naquib Aqlan Jamal Iskandar, Vachana Javali

## Purpose and Scope
### Motivation as a Dynamic Web System
**Pacerly** is an event-driven endurance training and running-gear management platform designed to solve two common problems faced by runners: unawareness of running-shoe midsole degradation (which increases overuse injury risk) and rigid, static training pace targets that ignore accumulated training fatigue. Rather than serving static pages, Pacerly continuously adapts user-facing content and training prescriptions based on live user actions and physiological state through **three distinct types of dynamic behavior**:

1. **Asynchronous Event-Driven Data Updates (Automated Gear Wear Tracking):** When a runner logs a workout with an assigned shoe (`POST /activities`), `activity-service` persists the run and publishes an `activity.logged` domain event over RabbitMQ (`pacerly.events`). `equipment-service` consumes this event asynchronously in the background, increments `shoes.current_mileage_km`, and automatically recalculates the generated `wear_percentage` column and retirement status without blocking the user interface.
2. **Algorithmic Content Adaptation (7-Day Rolling Fatigue & Target Pacing):** `adaptive-pacing-service` subscribes to `activity.logged` events, records weighted workout loads in `fatigue_activity_ledger`, aggregates the runner's rolling 7-day fatigue score, classifies their recovery state (`fresh`, `optimal`, `fatigued`, or `overreaching`), and dynamically recalculates personalized target paces (`easy`, `long_run`, `tempo`, and `interval` min/km) scaled by a fatigue adjustment factor (`0.99` to `1.06`).
3. **User-Specific Content & Role-Adaptive Interface:** Upon sign-in via Keycloak OIDC/PKCE, `user-service` (`GET /user/me`) auto-provisions and scopes runner biometrics (`height_cm`, `weight_kg`, `resting_hr`, `max_hr`, `baseline_pace_sec_per_km`, and `weekly_distance_goal_km`). The React frontend dynamically adapts badges (`Metrics complete` vs. `Complete physiology`), computes personal mileage/run summaries, and conditionally renders administrative views (`Admin Directory`) exclusively for users holding the `admin` role.

### Target Users & Main Features
* **Endurance Runners (`runner` role — default on self-registration):**
  * Self-register and authenticate via Keycloak OIDC Authorization Code + PKCE (`S256`).
  * Manage physiological metrics and baseline paces (`GET/PUT /user/me`).
  * Manage active and retired running shoes with custom lifespan thresholds (`POST/GET /shoes`, `PATCH /shoes/{id}/retire`).
  * Log workouts and kilometer splits (`POST/GET/DELETE /activities`) with automatic background mileage accumulation.
  * View dynamically recalculated 7-day fatigue scores and zone-specific target paces (`GET /paces`, `POST /paces/recalculate`).
  * Exercise GDPR data portability (`GET /user/me/export`) and right to erasure (`DELETE /user/me`).
* **Platform Administrators (`admin` role):**
  * Includes all `runner` capabilities plus role-gated access to the cross-user runner directory (`GET /user/admin/profiles`) for platform oversight.

### Approved Scope & Key Architectural Changes
Based on the approved Design Seminar proposal (*Pacerly: Dynamic Gear & Endurance Platform*), all core microservices, event flows, and security controls were delivered, with three deliberate refinements made during implementation:
1. **Consolidated PostgreSQL Deployment:** Instead of running five separate PostgreSQL StatefulSets, the five logical databases (`keycloak`, `user_db`, `activities_db`, `equipment_db`, `paces_db`) are hosted inside a single PostgreSQL StatefulSet (`helm/pacerly/charts/postgresql/`) initialized via `databases/init/00-init-databases.sql` through `04-paces-schema.sql`, preserving strict logical database-per-service isolation while reducing cluster memory overhead.
2. **Ingress Path Alignment (`/shoes` & Traefik):** The equipment service route was standardized to `/shoes` (matching the domain resource `/shoes` in `equipment-service` and `Dashboard.jsx`), and Ingress routing (`helm/pacerly/templates/ingress.yaml`) was configured for the cluster's Traefik Ingress controller with automated Let's Encrypt TLS (`cert-manager`).
3. **Transactional Outbox & Consumer Idempotency:** Added `outbox_events` in `activities_db` alongside idempotency ledgers (`shoe_mileage_logs.activity_id` and `fatigue_activity_ledger.activity_id`) so asynchronous RabbitMQ delivery guarantees at-least-once processing with zero duplicate mileage or fatigue increments.

---

## Architecture & Implementation
### [System Architecture](docs/architecture.md)
### [Security Model](docs/security-and-certificates.md)
### [Database Schema](docs/database.md)
### [Privacy Control](docs/gdpr-and-ethics.md)
### Service Responsibilities & Data Ownership
| Component | Path | Primary Responsibility | Owned Database / Tables |
| :--- | :--- | :--- | :--- |
| **Frontend SPA** | `/` | React + Vite UI (`Landing`, `ProfilePage`, `Dashboard`); handles OIDC PKCE login/refresh and attaches `Bearer` JWTs. | Stateless (SessionStorage OIDC tokens) |
| **Keycloak** | `/auth` | Identity Provider (`pacerly` realm); user registration, credential verification, RBAC role assignment (`runner`, `admin`), and RS256 JWT issuance. | `keycloak` (Keycloak managed schema) |
| **User Service** | `/user` | Auto-provisions runner profiles on first login; manages biometrics, baseline pace, weekly goals, GDPR export/erasure, and admin directory. | `user_db`: `user_profiles` |
| **Activity Service** | `/activities` | Validates and stores workouts and kilometer splits; writes `activity.logged` payloads to transactional outbox and publishes to RabbitMQ. | `activities_db`: `activities`, `activity_splits`, `outbox_events` |
| **Equipment Service** | `/shoes` | Manages shoe rotation lifecycle (`active` / `retired`), consumes `activity.logged` events idempotently, and tracks cumulative wear %. | `equipment_db`: `shoes`, `shoe_mileage_logs` |
| **Adaptive Pacing Service** | `/paces` | Consumes `activity.logged` events, calculates 7-day weighted training load, and derives adjusted zone paces (`easy`, `long_run`, `tempo`, `interval`). | `paces_db`: `adaptive_pace_profiles`, `fatigue_activity_ledger` |

### GitOps CI/CD Pipeline
Continuous Integration and GitOps Continuous Deployment are automated via GitHub Actions (`.github/workflows/ci.yml`) and Argo CD (`helm/argocd/pacerly-app.yaml`):

```mermaid
flowchart LR
    Dev["Developer Push / PR to main"] --> GHA["GitHub Actions (ci.yml)"]

    subgraph CI["CI Pipeline"]
        Test["Job 1: Backend Pytest Matrix<br/>user, activity, equipment, adaptive-pacing<br/>(--cov-fail-under=50 + failure tests)"]
        Build["Job 2: Docker Build & Push<br/>6 images tagged with git SHA<br/>pushed to ghcr.io/vachanaj/pacerly-*"]
        GitOps["Job 3: Update Helm Values<br/>Commit new image tags to<br/>helm/pacerly/charts/*/values.yaml [skip ci]"]
        Test --> Build --> GitOps
    end

    GHA --> Test
    GitOps --> Repo["GitHub Repository (main)<br/>helm/pacerly/"]
    Argo["Argo CD Controller<br/>(pacerly-app.yaml)"] -- "Polls & Auto-Syncs" --> Repo
    Argo -- "Helm Upgrade / Rollout" --> Cluster["Kubernetes Namespace: pacerly-app"]
```

---

## Core verification
### 1. Functional & Endpoint Failure Tests (`REQ5` & `REQ7`)
Automated test suites use `pytest`, `httpx.AsyncClient` / FastAPI `TestClient`, and dependency overrides for JWT authentication (`get_current_user`) so both positive business flows and security/validation failure paths are verified on every CI commit.

| Service | Test Suite Path | Verified Functional Cases | Verified Failure Cases (`>= 2` per service) | Measured Coverage (`app/`) |
| :--- | :--- | :--- | :--- | :--- |
| **User Service** | `backend/user-service/tests/test_user_service.py` | Auto-provisioning `GET /user/me` (`200`), biometric updates `PUT /user/me` (`200`), GDPR export `GET /user/me/export` (`200`), GDPR erasure `DELETE /user/me` (`204`), admin directory `GET /user/admin/profiles` (`200` for `admin`). | • `401 Unauthorized` when `Authorization` header is missing.<br>• `403 Forbidden` when a non-admin `runner` calls `GET /user/admin/profiles`.<br>• `422 Unprocessable Entity` on out-of-range biometric inputs (e.g., negative weight / invalid HR). | **`80.62%`** *(gate: `>= 50%`)* |
| **Activity Service** | `backend/activity-service/tests/test_main.py` | Creating workouts with splits + outbox event `POST /activities` (`201`), listing user runs `GET /activities` (`200`), retrieving single run `GET /activities/{id}` (`200`), deleting run `DELETE /activities/{id}` (`204`). | • `401 Unauthorized` on unauthenticated `POST /activities`.<br>• `404 Not Found` on `GET` / `DELETE` for non-existent `activity_id`.<br>• `422 Unprocessable Entity` on negative `total_distance_km` or invalid split data. | **`91.95%`** *(gate: `>= 50%`)* |
| **Equipment Service** | `backend/equipment-service/tests/test_main.py` | Adding shoes `POST /shoes` (`201`), listing rotation `GET /shoes` (`200`), retiring shoes `PATCH /shoes/{id}/retire` (`200`), idempotent `activity.logged` event mileage increment. | • `401 Unauthorized` on unauthenticated `GET /shoes`.<br>• `404 Not Found` when retiring a non-existent `shoe_id`.<br>• `422 Unprocessable Entity` on invalid `max_lifespan_km <= 0`. | **`77.53%`** *(gate: `>= 50%`)* |
| **Adaptive Pacing Service** | `backend/adaptive-pacing-service/tests/test_main.py` | Fetching target paces `GET /paces` (`200`), manual recalculation `POST /paces/recalculate` (`200`), fatigue state transitions (`fresh` $\rightarrow$ `overreaching`) on `activity.logged` events. | • `401 Unauthorized` on unauthenticated `GET /paces` and `POST /paces/recalculate`.<br>• `405 Method Not Allowed` on unsupported HTTP methods.<br>• `422 Unprocessable Entity` on malformed recalculation payload. | **`89.74%`** *(gate: `>= 50%`)* |

---

### 2. Deployment & Production Verification (`REQ6`, `REQ10`, `REQ12`, `REQ22`)
Deployment health on `https://group-4-m7011e-ltu.se` was verified across GitOps sync, pod readiness, TLS termination, and end-to-end user flows:
* **GitOps Sync & Workloads:** Argo CD (`pacerly-app`) synced all workloads in namespace `pacerly-app` (`frontend`, `keycloak`, `user-service`, `activity-service`, `equipment-service`, `adaptive-pacing-service`, `postgresql-0`, `rabbitmq`) to `Healthy` / `Synced` status.
* **HTTPS & Health Probes:** Verified valid Let's Encrypt TLS certificate (`group-4-m7011e-ltu-tls`) and `HTTP 200` responses from `/`, `/auth/realms/pacerly`, `/user/health`, `/activities/health`, `/shoes/health`, and `/paces/health`.
* **End-to-End Integration:** Verified self-registration and login via Keycloak PKCE, automatic profile creation in `user_db`, workout submission in `activities_db`, asynchronous shoe mileage update in `equipment_db`, and target pace recalculation in `paces_db`.

---

### 3. Load Testing & Bottleneck Analysis (`REQ17` & `REQ18`)
*To be continued*
* **Traffic-Generation Tool & Script:** `[Link to load-tests/pacerly-load-test.js (k6) or load-tests/locustfile.py]`
* **Test Environment:**
  * **Target:** `https://group-4-m7011e-ltu.se` (Kubernetes namespace `pacerly-app`, 1 replica per microservice, PostgreSQL StatefulSet, RabbitMQ broker).
  * **Client Runner:** `[Specify VM / local WSL specs and network location]`.
* **Workload Profile:**
  * `[Describe virtual users (VUs), ramp-up duration, steady-state duration, and endpoint mix—e.g., 50 concurrent VUs over 3 minutes executing GET /user/me (40%), GET /shoes (25%), GET /paces (20%), and POST /activities (15%)]`.

#### Benchmark Results
| Endpoint / Scenario | Requests | Throughput (req/s) | p50 Latency (ms) | p95 Latency (ms) | p99 Latency (ms) | Error Rate (%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /user/me` | `[N]` | `[X.X]` | `[XX]` | `[XX]` | `[XX]` | `[0.0%]` |
| `POST /activities` (+ RabbitMQ publish) | `[N]` | `[X.X]` | `[XX]` | `[XX]` | `[XX]` | `[0.0%]` |
| `GET /shoes` | `[N]` | `[X.X]` | `[XX]` | `[XX]` | `[XX]` | `[0.0%]` |
| `GET /paces` | `[N]` | `[X.X]` | `[XX]` | `[XX]` | `[XX]` | `[0.0%]` |
| **Overall System** | **`[Total]`** | **`[X.X]`** | **`[XX]`** | **`[XX]`** | **`[XX]`** | **`[0.0%]`** |

#### Bottleneck Identification
* **CPU / Memory Observation (`kubectl top pods -n pacerly-app`):** `[Record peak CPU/RAM usage—e.g., Keycloak JVM and PostgreSQL shared connections vs. FastAPI worker pods]`.
* **Primary Bottleneck & Mitigation:** `[Explain observed bottleneck—e.g., synchronous JWT JWKS verification or single-replica FastAPI worker saturation under burst POST /activities traffic—and how JWKS key caching, asyncpg connection pooling, and horizontal pod scaling mitigate it]`.

#### Reproduction Instructions
```bash
# 1. Obtain a test runner JWT from Keycloak
export ACCESS_TOKEN=$(curl -s -X POST "https://group-4-m7011e-ltu.se/auth/realms/pacerly/protocol/openid-connect/token" \
  -d "client_id=pacerly-frontend" \
  -d "grant_type=password" \
  -d "username=<TEST_USER>" \
  -d "password=<TEST_PASSWORD>" | jq -r '.access_token')

# 2. Run the load test script against the live deployment
k6 run -e BASE_URL=https://group-4-m7011e-ltu.se -e TOKEN="$ACCESS_TOKEN" load-tests/pacerly-load-test.js
# (Or if using Locust: locust -f load-tests/locustfile.py --host=https://group-4-m7011e-ltu.se)

# 3. Monitor pod resource utilization during the test
kubectl top pods -n pacerly-app
```

---

## Discussion & contribution
### Architectural Reflections & Lessons Learned
* **Event-Driven Decoupling vs. Eventual Consistency:** Using RabbitMQ (`activity.logged`) with a transactional outbox and consumer idempotency ledgers prevented `POST /activities` latency from increasing as downstream features (`equipment-service` and `adaptive-pacing-service`) were added. However, eventual consistency requires designing the frontend to handle brief propagation delays between logging a workout and refreshing updated shoe mileage and target paces.
* **OIDC PKCE & Reverse-Proxy Routing:** Terminating TLS at Traefik Ingress while serving Keycloak under `/auth` and the React SPA under `/` required careful alignment of `KC_HOSTNAME`, proxy forwarding headers (`X-Forwarded-Proto`), and `SameSite`/`Secure` cookie policies across local development and Kubernetes production.
* **Secrets & Configuration Hygiene:** Separating runtime credentials (database passwords, RabbitMQ credentials) into Kubernetes `Secret` manifests outside public Git history—while keeping non-sensitive structural schemas in ConfigMaps—was a critical operational takeaway for GitOps deployments.

### Team Contributions
| Team Member | Primary Responsibilities & Deliverables |
| :--- | :--- |
| **Bach Chu** | Keycloak OIDC/PKCE authentication & RBAC (realm-pacerly.json, shared/auth.py), User Service (/user/me, GDPR export/erasure, admin directory), React Landing & Profile UI, frontend containerization & Helm integration. |
| **Naquib** | Activity Service (`/activities` CRUD, outbox publishing), Equipment Service (`/shoes` CRUD, mileage consumer), RabbitMQ (`pacerly.events` exchange, `activity.logged` routing, retry & broker tuning), and React Log a Run UI. |
| **Vachana** | *Fill your contribution* |
---

## Grade 4 - Advanced feature and engineering quality
Not included in this submission

---

## Grade 5 - Scientific Evaluation
Not included in this submission

---

## Appendix A - Requirements checklist
| ID | Course Requirement | Implementation & Evidence |
| :--- | :--- | :--- |
| **REQ1** | Students must propose a project proposal document and get it approved by the instructors | **Proposal & Approval:** [*Pacerly: Dynamic Gear & Endurance Platform*](docs/Design%20Seminar%20-%20Adaptive%20Endurance%20Platform.pdf).<br>**Agreed Scope Refinements:**<br>• Consolidated the 5 logical PostgreSQL databases (`keycloak`, `user_db`, `activities_db`, `equipment_db`, `paces_db`) into a single PostgreSQL StatefulSet (`databases/init/00-init-databases.sql`) for cluster resource efficiency.<br>• Aligned the equipment Ingress path to `/shoes` (`helm/pacerly/templates/ingress.yaml`) to match REST resource naming.<br>• Adaptive pacing service is now using RabbitMQ to receive update whenever the user logs a workout. |
| **REQ2** | System must demonstrate content adaptation based on approved proposal design, specifically the system must implement at least two types of dynamic behavior (e.g., user-specific content, real-time data updates, adaptive interfaces) | **1. Asynchronous / Real-Time Data Updates (Gear Wear Tracking):** Logging a workout via `POST /activities` (`backend/activity-service/app/main.py`) records an `activity.logged` event in `outbox_events` and publishes it to RabbitMQ (`pacerly.events`). `equipment-service` (`backend/equipment-service/app/main.py`) consumes the event asynchronously, deduplicates via `shoe_mileage_logs.activity_id`, and increments `shoes.current_mileage_km`, updating PostgreSQL's generated `wear_percentage` column displayed in `frontend/src/pages/Dashboard.jsx`.<br>**2. Algorithmic Content Adaptation (7-Day Adaptive Target Pacing):** `adaptive-pacing-service` (`backend/adaptive-pacing-service/app/main.py`) consumes `activity.logged` into `fatigue_activity_ledger`, calculates 7-day rolling fatigue load (`compute_workout_load`), classifies `fatigue_state` (`fresh`, `optimal`, `fatigued`, `overreaching`), and recalculates personalized `target_easy_pace_sec`, `target_long_run_pace_sec`, `target_tempo_pace_sec`, and `target_interval_pace_sec` via `derive_pace_targets`.<br>**3. User-Specific Content & Role-Adaptive UI:** `frontend/src/pages/ProfilePage.jsx` scopes all data to the caller's Keycloak JWT `sub` UUID (`GET /user/me`), dynamically updates completion badges (`Metrics complete` vs. `Complete physiology`), and conditionally renders the **Admin Directory** (`GET /user/admin/profiles`) only for users holding the `admin` role. |
| **REQ3** | System must include functional frontend using React, Vue, Angular, or similar modern frontend framework. *Note: Minimal focus, backend emphasis* | **Framework & User Flow:** Built with **React 18 + Vite** (`frontend/package.json`).<br>• **Authentication:** Standard OAuth 2.0 Authorization Code + PKCE (`S256`) flow against Keycloak (`frontend/src/auth.jsx`).<br>• **Views:** `Landing.jsx` (unauthenticated hero with Log in / Register), `ProfilePage.jsx` (runner biometrics, summary stats, GDPR export/delete, admin directory), and `Dashboard.jsx` (shoe rotation wear tracking, workout logging with splits, adaptive target paces). |
| **REQ4** | System must include backend API built with Node.js, Python, Rust or Go (recommended) | **Language & Framework:** **Python 3.12 + FastAPI** across four domain microservices:<br>• `user-service` (`/user` — `backend/user-service/app/main.py`)<br>• `activity-service` (`/activities` — `backend/activity-service/app/main.py`)<br>• `equipment-service` (`/shoes` — `backend/equipment-service/app/main.py`)<br>• `adaptive-pacing-service` (`/paces` — `backend/adaptive-pacing-service/app/main.py`)<br>• Supported by shared JWT/RBAC middleware (`backend/shared/auth.py`) and Keycloak 26 (`/auth`). |
| **REQ5** | System must achieve minimum 50% code coverage on backend services (UI testing not required) | **Coverage Configuration & CI Gate:** Configured in each service's `pyproject.toml` (`source = ["app"]`, omitting `tests/*` and `app/__init__.py`, with `fail_under = 50`). Enforced automatically on every push and pull request in `.github/workflows/ci.yml` via `pytest --cov=app --cov-report=term-missing --cov-fail-under=50`. *(Attach exact coverage percentages from the GitHub Actions CI run log.)* |
| **REQ6** | System must include functional GitHub Actions CI pipeline and Argo GitOps | **Delivery Path:**<br>• **CI (`.github/workflows/ci.yml`):** Runs `pytest` with coverage checks on all 4 FastAPI services, builds multi-stage Docker images for `keycloak`, `frontend`, and all 4 backend services, pushes tagged images to `ghcr.io/vachanaj/pacerly-*`, and commits updated image tags (`[skip ci]`) into `helm/pacerly/charts/*/values.yaml`.<br>• **GitOps CD (`helm/argocd/pacerly-app.yaml`):** Argo CD monitors `helm/pacerly` on `main` and automatically syncs manifests into namespace `pacerly-app`. |
| **REQ7** | System must include at least 2 endpoint failure test cases per service or component (e.g., unauthorized access, validation errors) | **Failure Test Cases per Service:**<br>• **`user-service` (`backend/user-service/tests/test_user_service.py`):** `401` unauthenticated access on `/user/me`, `403` non-`runner` / non-`admin` RBAC denial on `/user/admin/profiles`, `422` invalid physiological metrics (`height_cm`, `max_hr`).<br>• **`activity-service` (`backend/activity-service/tests/test_main.py`):** `401` missing JWT token, `404` non-existent `activity_id` on `GET`/`DELETE`, `422` negative workout distance.<br>• **`equipment-service` (`backend/equipment-service/tests/test_main.py`):** `401` missing JWT token, `404` non-existent `shoe_id` on `PATCH /shoes/{id}/retire`, `422` invalid `max_lifespan_km`.<br>• **`adaptive-pacing-service` (`backend/adaptive-pacing-service/tests/test_main.py`):** `401` unauthenticated `GET /paces` and `POST /paces/recalculate`, `405` disallowed HTTP method. |
| **REQ8** | System must select and implement a suitable database technology (e.g., PostgreSQL, MongoDB) with justification for the choice based on project requirements | **Database & Justification:** **PostgreSQL** (`helm/pacerly/charts/postgresql/`, documented in `docs/database.md`). Selected for ACID transactions (required for atomic activity + outbox event writes), strict relational integrity (`FOREIGN KEY`, `CHECK`, `UNIQUE`), PostgreSQL generated columns (`wear_percentage`), and logical database-per-service isolation (`keycloak`, `user_db`, `activities_db`, `equipment_db`, `paces_db`). |
| **REQ9** | System must include documented and well-designed database schema with proper relationships (must be able to explain and motivate design choices) | **Schema & Design Choices:** Documented with ER diagrams in `docs/database.md` and SQL DDL in `databases/init/00-init-databases.sql` through `04-paces-schema.sql` plus `databases/*-db/schema.sql`.<br>• **Intra-Service FKs:** `activity_splits.activity_id -> activities.activity_id` (`ON DELETE CASCADE`) and `shoe_mileage_logs.shoe_id -> shoes.shoe_id` (`ON DELETE CASCADE`).<br>• **Cross-Service Loose Coupling:** References `user_id` (Keycloak `sub` UUID) and `activity_id` (idempotency key) without cross-database foreign keys so services deploy and scale independently. |
| **REQ10** | System must include Docker containerization | **Container Images:**<br>• `frontend/Dockerfile`: Multi-stage Node 22 build $\rightarrow$ unprivileged `nginxinc/nginx-unprivileged:stable-alpine` listening on non-root port `8080` (`frontend/nginx.conf`).<br>• `backend/keycloak/Dockerfile`: Multi-stage Quarkus build baking `realm-pacerly.json` into `/opt/keycloak/data/import/`.<br>• `backend/<service>/Dockerfile`: `python:3.12-slim` images packaging `backend/shared/` alongside each FastAPI app.<br>• `docker-compose.yml`: Local multi-container parity stack. |
| **REQ11** | System must implement microservices architecture with multiple logical services (e.g., user service, content service) | **Separately Running Microservices:**<br>1. `keycloak` (`/auth`): OIDC/OAuth2 identity provider and RBAC token issuer.<br>2. `user-service` (`/user`): Runner profiles, physiological baselines, GDPR export/deletion, admin directory.<br>3. `activity-service` (`/activities`): Workout & split ingestion plus transactional outbox publisher.<br>4. `equipment-service` (`/shoes`): Running shoe lifecycle management and async mileage tracking.<br>5. `adaptive-pacing-service` (`/paces`): 7-day fatigue modeling and adaptive target pace computation. |
| **REQ12** | System must include Kubernetes deployment for all components using Helm charts | **Umbrella Helm Chart (`helm/pacerly/`):** `Chart.yaml` and `values.yaml` manage 8 subcharts (`frontend`, `keycloak`, `user-service`, `activity-service`, `equipment-service`, `adaptive-pacing-service`, `postgresql`, `rabbitmq`) and unified Ingress routing (`helm/pacerly/templates/ingress.yaml`) in namespace `pacerly-app`. |
| **REQ13** | System must implement RESTful API with proper HTTP methods and status codes | **REST Design & Status Codes:** Resource-oriented endpoints with semantic HTTP verbs:<br>• `GET /user/me` $\rightarrow$ `200 OK`, `PUT /user/me` $\rightarrow$ `200 OK`, `DELETE /user/me` $\rightarrow$ `204 No Content`<br>• `POST /activities` $\rightarrow$ `201 Created`, `GET /activities` $\rightarrow$ `200 OK`, `DELETE /activities/{id}` $\rightarrow$ `204 No Content`<br>• `POST /shoes` $\rightarrow$ `201 Created`, `PATCH /shoes/{id}/retire` $\rightarrow$ `200 OK`<br>• `GET /paces` $\rightarrow$ `200 OK`, `POST /paces/recalculate` $\rightarrow$ `200 OK`<br>• Consistent error responses: `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, and `422 Unprocessable Entity`. |
| **REQ14** | System must implement loosely coupled architecture where individual microservices can be updated and restarted separately, e.g., implement an event-driven architecture using message queues (RabbitMQ, Kafka) for intra-communication between microservices | **RabbitMQ Event-Driven Architecture:** Deployed via `helm/pacerly/charts/rabbitmq/`. `activity-service` persists `activity.logged` events in `outbox_events` and publishes them to topic exchange `pacerly.events` (routing key `activity.logged`). `equipment-service` and `adaptive-pacing-service` consume from independent durable queues with idempotency ledgers (`shoe_mileage_logs`, `fatigue_activity_ledger`), ensuring zero lost or duplicate updates across service restarts. |
| **REQ15** | System must include comprehensive API documentation using OpenAPI, Swagger, or AsyncAPI specifications | **OpenAPI & AsyncAPI Specs:**<br>• **OpenAPI / Swagger UI:** Automatically served by FastAPI at `/user/docs`, `/activities/docs`, `/shoes/docs`, and `/paces/docs` (with JSON schemas at `.../openapi.json`).<br>• **AsyncAPI 2.6:** Machine-readable RabbitMQ event contract in `docs/asyncapi.yaml` and human-readable reference in `docs/api-and-events.md`. |
| **REQ16** | Project must include comprehensive architecture diagram using C4 model or equivalent architectural documentation, and documentation in GitHub repository | **Architecture Documentation:** Documented in `docs/architecture.md` and `README.md`, detailing C4 context, container diagrams, Kubernetes Ingress routing, database isolation, and synchronous vs. asynchronous communication flows. |
| **REQ17** | `[ ]` | Project must include performance analysis with load testing results and bottleneck identification | **Pending Evidence:** Add `docs/performance-analysis.md` containing benchmark results (throughput req/s, `p50`/`p95`/`p99` latency, error rate) and Kubernetes pod CPU/memory bottleneck measurements (`kubectl top pods -n pacerly-app`) from executing the `REQ18` load test against `https://group-4-m7011e-ltu.se`. |
| **REQ18** | `[ ]` | Project must include implemented script or tool that generates traffic to simulate system load | **Pending Evidence:** Add traffic generation script under `load-tests/` (e.g., `load-tests/pacerly-load-test.js` in k6 or `load-tests/locustfile.py` in Locust) simulating concurrent Keycloak authentication, `GET /user/me`, `POST /activities`, `GET /shoes`, and `GET /paces`. |
| **REQ19** | System must implement secure authentication using JWT or OAuth 2.0 based on Keycloak | **Keycloak OIDC & JWKS Validation:** `backend/keycloak/realm-pacerly.json` defines the `pacerly` realm and public PKCE client `pacerly-frontend`. `frontend/src/auth.jsx` manages Authorization Code + PKCE (`S256`) login and token refresh; `backend/shared/auth.py` validates `RS256` JWT signatures against Keycloak's internal JWKS endpoint (`.../protocol/openid-connect/certs`). |
| **REQ20** | System must provide authorization mechanisms to restrict access to sensitive data and operations based on user roles | **RBAC & Ownership Enforcement:** `realm-pacerly.json` defines realm roles `runner` (default) and `admin`. `require_role("admin")` in `backend/shared/auth.py` protects `GET /user/admin/profiles` (`403 Forbidden` for regular runners), while all `/user/me`, `/activities`, `/shoes`, and `/paces` endpoints filter queries strictly by JWT `sub` (`current_user.user_id`). |
| **REQ21** | Project must include documented protection against SQL injection and XSS attacks | **SQLi & XSS Protections (`docs/security-and-certificates.md`):**<br>• **SQL Injection:** Parameterized SQLAlchemy ORM queries and `asyncpg` positional bind parameters (`$1, $2`), plus Pydantic type/range validation on all request payloads.<br>• **XSS:** Automatic JSX output escaping in React (`frontend/src/`), `sessionStorage` token handling, and defensive HTTP headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`). |
| **REQ22** | Project must implement HTTPS for all communications using SSL/TLS certificates (automatic via Let's Encrypt) | **HTTPS / TLS Ingress:** Configured in `helm/pacerly/templates/ingress.yaml` and `helm/pacerly/charts/keycloak/templates/ingress.yaml` for `group-4-m7011e-ltu.se` using TLS secret `group-4-m7011e-ltu-tls` and automatic HTTP-to-HTTPS redirection. |
| **REQ23** | Project must include documentation of certificate management and automatic renewal processes | **Certificate Management (`docs/security-and-certificates.md`):** Documents `cert-manager` integration with the `letsencrypt-prod` `ClusterIssuer`, ACME HTTP-01 domain validation, TLS secret storage, and automated renewal ~30 days before expiration. |
| **REQ24** | Project must include GDPR compliance considerations and data privacy measures documentation | **GDPR Documentation & Endpoints (`docs/gdpr-and-ethics.md`):** Covers lawful basis (explicit user consent), data subject rights, retention policies, and working API endpoints for **Right of Access & Data Portability** (`GET /user/me/export` — GDPR Art. 15 & 20) and **Right to Erasure** (`DELETE /user/me` — GDPR Art. 17). |
| **REQ25** | Project must document how data privacy measures (e.g., data minimization, user consent) are implemented | **Privacy-by-Design Measures (`docs/gdpr-and-ethics.md`):** Documents data minimization (only running-relevant biometrics are stored, all optional), separation of credentials (Keycloak) from profile data (`user_db`), explicit confirmation before account deletion (`ProfilePage.jsx`), and strict per-user tenant isolation via JWT `sub`. |
| **REQ26** | Project must include ethical analysis of sensitive data handling, privacy implications, and societal impact | **Ethical Analysis (`docs/gdpr-and-ethics.md`):** Evaluates physiological/location sensitivity, algorithmic bias and overtraining injury risks in adaptive pace recommendations, transparency of fatigue formulas, and positive societal impact on sustainable injury prevention. |