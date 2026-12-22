# API & Event Specifications

Pacerly documents both its synchronous REST APIs (via **OpenAPI 3.1 / Swagger UI**) and its asynchronous RabbitMQ event contracts (via **AsyncAPI 2.6**).

---

## 1. Synchronous REST APIs (OpenAPI 3.1 / Swagger)

All four Python microservices are built with **FastAPI**, which automatically generates compliant OpenAPI 3.1 schemas from Pydantic request/response models and type annotations. Every service also exposes an unauthenticated `GET /health` liveness endpoint (`200 OK`).

### Interactive Swagger UI & Schema Endpoints
When deployed (or running locally via `docker compose`), each service exposes live interactive API documentation:

| Microservice | Swagger UI Endpoint | Raw OpenAPI JSON | Primary Resource Paths |
| :--- | :--- | :--- | :--- |
| **User Service** | `/api/users/docs` | `/api/users/openapi.json` | `GET /me`, `PUT /me` |
| **Activity Service** | `/activities/docs` | `/activities/openapi.json` | `GET /activities`, `POST /activities`, `GET /activities/{activity_id}`, `DELETE /activities/{activity_id}` |
| **Equipment Service** | `/shoes/docs` | `/shoes/openapi.json` | `GET /shoes`, `POST /shoes`, `PATCH /shoes/{shoe_id}/retire` |
| **Adaptive Pacing Service** | `/paces/docs` | `/paces/openapi.json` | `GET /paces`, `POST /paces/recalculate` |

### Core Endpoint Contracts

| Method | Endpoint | Auth | Request Payload / Params | Success Status | Error Statuses |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/users/me` | Bearer JWT | — | `200 OK` | `401`, `404` |
| `PUT` | `/api/users/me` | Bearer JWT | `{ display_name, baseline_pace_sec_per_km, weekly_distance_goal_km, height_cm?, weight_kg?, resting_hr?, max_hr? }` | `200 OK` | `401`, `422` |
| `GET` | `/activities` | Bearer JWT | — | `200 OK` | `401` |
| `POST` | `/activities` | Bearer JWT | `{ title, workout_type?, total_distance_km, total_duration_sec, perceived_exertion?, shoe_id?, started_at?, splits? }` | `201 Created` | `401`, `422` |
| `GET` | `/activities/{activity_id}` | Bearer JWT | Path param: `activity_id` (UUID); returns activity with `splits` | `200 OK` | `401`, `404` |
| `DELETE` | `/activities/{activity_id}` | Bearer JWT | Path param: `activity_id` (UUID) | `204 No Content` | `401`, `404` |
| `GET` | `/shoes` | Bearer JWT | — | `200 OK` | `401` |
| `POST` | `/shoes` | Bearer JWT | `{ brand, model, nickname?, max_lifespan_km, is_default?, purchased_at? }` | `201 Created` | `401`, `422` |
| `PATCH` | `/shoes/{shoe_id}/retire` | Bearer JWT | Path param: `shoe_id` (UUID) | `200 OK` | `401`, `404` |
| `GET` | `/paces` | Bearer JWT | — | `200 OK` | `401` |
| `POST` | `/paces/recalculate` | Bearer JWT | — | `200 OK` | `401` |

---

## 2. Asynchronous Messaging API (AsyncAPI 2.6)

Domain events emitted by `activity-service` over the in-cluster RabbitMQ broker (`rabbitmq.pacerly-app.svc.cluster.local:5672`, namespace `pacerly-app`) are documented in the machine-readable specification at [`docs/asyncapi.yaml`](asyncapi.yaml) and can be validated or rendered in [AsyncAPI Studio](https://studio.asyncapi.com/).

* **Exchange:** `pacerly.events` (durable topic exchange)
* **Routing Key:** `activity.logged` (persistent delivery mode)
* **Producer:** `activity-service`
* **Consumers (Durable Queues):**
  * `equipment-service` → `equipment.activity_logged`
  * `adaptive-pacing-service` → `adaptive-pacing.activity_logged`
* **Payload Fields:** `activity_id`, `user_id`, `shoe_id`, `workout_type`, `total_distance_km`, `total_duration_sec`, `avg_pace_sec_per_km`, `started_at`

> **Implementation Notes:** `DELETE /activities/{activity_id}` removes the activity record directly without publishing a deletion event (shoe mileage and fatigue rollbacks are not yet triggered on delete). The `outbox_events` table logs `published = FALSE` inside the database transaction and marks it `TRUE` after broker publish; a background relay worker for retrying unpublished rows is not yet implemented.