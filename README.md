# Pacerly

Cloud-native running tracker, shoe rotation lifespan monitor, and adaptive pace zone engine built with a microservices architecture for **M7011E**.

**Live Deployment:** [https://group-4-m7011e-ltu.se](https://group-4-m7011e-ltu.se)

---

## Key Features

- **Workout Logging & History:** Log runs with distance, duration, splits, and perceived exertion, publishing domain events via a Transactional Outbox.
- **Shoe Rotation & Wear Tracking:** Automatically increments shoe mileage and calculates wear percentage when workouts are logged or deleted.
- **Adaptive Pace Zones:** Recalculates 7-day rolling volume, fatigue load, and safe target pace zones (Easy, Tempo, Interval, Long Run) asynchronously via RabbitMQ.
- **Identity & Access Management:** OAuth 2.0 / OIDC authentication with PKCE powered by Keycloak.

---

## Tech Stack

- **Frontend:** React 18, Vite
- **Backend Microservices:** Python, FastAPI, Pydantic v2, AsyncPG (`user-service`, `activity-service`, `equipment-service`, `adaptive-pacing-service`)
- **Databases & Messaging:** PostgreSQL (isolated per service), RabbitMQ (`pacerly.activities` topic exchange)
- **Auth & Security:** Keycloak (OIDC / JWT), Traefik Ingress, `cert-manager` + Let's Encrypt TLS
- **Deployment:** Docker Compose (local), Kubernetes, Helm, ArgoCD

---

## Repository Structure

```text
Pacerly/
├── backend/          # FastAPI microservices (user, activity, equipment, adaptive-pacing) & Keycloak config
├── frontend/         # React + Vite single-page application
├── databases/        # PostgreSQL initialization scripts and schemas
├── helm/             # Kubernetes Helm charts (pacerly/) and GitOps manifests (argocd/)
├── docs/             # Architecture, ERD, API specs, security, and GDPR documentation
└── docker-compose.yml
```

---

## Running Locally

Start all services locally using Docker Compose:

```bash
docker compose up --build
```

Once running, interactive Swagger UI (OpenAPI 3.1) documentation is available on each FastAPI service at `/docs` (e.g., `/api/activities/docs`).

---

## System Documentation

Comprehensive architectural, database, API, security, and privacy documentation is available in the [`docs/`](docs/) directory:

| Document | Requirements | Description |
| :--- | :--- | :--- |
| **[System Architecture (C4 Model)](docs/architecture.md)** | `REQ16` | C4 Level 1 (System Context), Level 2 (Kubernetes Containers), and Level 3 (RabbitMQ Sequence Flow). |
| **[Database Schema & Design](docs/database.md)** | `REQ9` | 8-table Entity-Relationship Diagram (ERD), bounded-context service ownership, Transactional Outbox, and idempotency keys. |
| **[REST API & Event Specifications](docs/api-and-events.md)** | `REQ15` | FastAPI OpenAPI 3.1 / Swagger UI endpoints, core REST contracts, and RabbitMQ topic exchange overview. |
| **[AsyncAPI 2.6 Specification](docs/asyncapi.yaml)** | `REQ15` | Machine-readable event schema for `activity.created` and `activity.deleted` messages on `pacerly.activities`. |
| **[Security & TLS Certificates](docs/security-and-certificates.md)** | `REQ21`, `REQ23` | SQL injection & XSS mitigations, plus automated Let's Encrypt TLS issuance and renewal via `cert-manager` and Traefik. |
| **[GDPR Compliance & Ethics](docs/gdpr-and-ethics.md)** | `REQ24`–`REQ26` | Lawful basis, data minimization, Keycloak pseudonymization, data subject rights, and safe fatigue-scaling guardrails. |