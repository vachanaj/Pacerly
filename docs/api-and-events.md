# API & Event Specifications

Pacerly documents both its synchronous REST APIs (via **OpenAPI 3.1 / Swagger UI**) and its asynchronous RabbitMQ event contracts (via **AsyncAPI 2.6**).

---

## 1. Synchronous REST APIs (OpenAPI 3.1 / Swagger)

All four Python microservices are built with **FastAPI**, which automatically generates compliant OpenAPI 3.1 schemas from Pydantic request/response models and type annotations.

### Interactive Swagger UI & Schema Endpoints
When deployed (or running locally via `docker compose`), each service exposes live interactive API documentation:

| Microservice | Swagger UI Endpoint | Raw OpenAPI JSON | Primary Resource Paths |
| :--- | :--- | :--- | :--- |
| **User Service** | `/api/users/docs` | `/api/users/openapi.json` | `GET /me`, `PUT /me` |
| **Activity Service** | `/api/activities/docs` | `/api/activities/openapi.json` | `GET /`, `POST /`, `DELETE /{activity_id}` |
| **Equipment Service** | `/api/equipment/docs` | `/api/equipment/openapi.json` | `GET /shoes`, `POST /shoes`, `PATCH /shoes/{shoe_id}/retire` |
| **Adaptive Pacing Service** | `/api/pacing/docs` | `/api/pacing/openapi.json` | `GET /zones`, `POST /recalculate` |

### Core Endpoint Contracts

| Method | Endpoint | Auth | Request Payload / Params | Success Status | Error Statuses |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/users/me` | Bearer JWT | — | `200 OK` | `401`, `404` |
| `PUT` | `/api/users/me` | Bearer JWT | `{ display_name, baseline_pace_sec_per_km, weekly_distance_goal_km, height_cm?, weight_kg?, resting_hr?, max_hr? }` | `200 OK` | `401`, `422` |
| `GET` | `/api/activities` | Bearer JWT | Optional query filters (`limit`, `offset`) | `200 OK` | `401` |
| `POST` | `/api/activities` | Bearer JWT | `{ title, workout_type, total_distance_km, total_duration_sec, shoe_id?, perceived_exertion?, started_at? }` | `201 Created` | `401`, `422` |
| `DELETE` | `/api/activities/{activity_id}` | Bearer JWT | Path param: `activity_id` (UUID) | `204 No Content` | `401`, `403`, `404` |
| `GET` | `/api/equipment/shoes` | Bearer JWT | — | `200 OK` | `401` |
| `POST` | `/api/equipment/shoes` | Bearer JWT | `{ brand, model, nickname?, max_lifespan_km, is_default, purchased_at? }` | `201 Created` | `401`, `422` |
| `PATCH` | `/api/equipment/shoes/{shoe_id}/retire` | Bearer JWT | Path param: `shoe_id` (UUID) | `200 OK` | `401`, `403`, `404` |
| `GET` | `/api/pacing/zones` | Bearer JWT | — | `200 OK` | `401` |
| `POST` | `/api/pacing/recalculate` | Bearer JWT | — | `200 OK` | `401` |

---

## 2. Asynchronous Messaging API (AsyncAPI 2.6)

Domain events emitted by `activity-service` (`activity.created` and `activity.deleted` on the `pacerly.activities` exchange) are documented in the machine-readable specification at [`docs/asyncapi.yaml`](asyncapi.yaml) and can be validated or rendered in [AsyncAPI Studio](https://studio.asyncapi.com/).