# Database Schema & Design Motivation 

## 1. Entity-Relationship Diagram (ERD)

Pacerly partitions persistence across four isolated PostgreSQL databases/roles (`user_svc`, `activity_svc`, `equipment_svc`, `pacing_svc`) aligned with each microservice's bounded context.

```mermaid
erDiagram
    USER_PROFILES {
        uuid user_id PK "Keycloak JWT sub"
        varchar email UK
        varchar display_name
        numeric height_cm
        numeric weight_kg
        int resting_hr
        int max_hr
        int baseline_pace_sec_per_km
        numeric weekly_distance_goal_km
        timestamptz created_at
        timestamptz updated_at
    }

    SHOES {
        uuid shoe_id PK
        uuid user_id FK "Logical ref -> user_profiles.user_id"
        varchar brand
        varchar model
        varchar nickname
        numeric max_lifespan_km
        numeric current_mileage_km
        numeric wear_percentage "Generated column"
        varchar status
        boolean is_default
        date purchased_at
        timestamptz retired_at
        timestamptz created_at
    }

    ADAPTIVE_PACE_PROFILES {
        uuid user_id PK, FK "Logical ref -> user_profiles.user_id"
        numeric rolling_7d_distance_km
        numeric rolling_7d_fatigue_score
        varchar fatigue_state
        numeric pace_adjustment_factor
        int target_easy_pace_sec
        int target_tempo_pace_sec
        int target_interval_pace_sec
        int target_long_run_pace_sec
        timestamptz last_recalculated_at
    }

    ACTIVITIES {
        uuid activity_id PK
        uuid user_id FK "Logical ref -> user_profiles.user_id"
        uuid shoe_id FK "Optional logical ref -> shoes.shoe_id"
        varchar title
        varchar workout_type
        numeric total_distance_km
        int total_duration_sec
        int avg_pace_sec_per_km
        int perceived_exertion
        timestamptz started_at
        timestamptz created_at
    }

    ACTIVITY_SPLITS {
        uuid split_id PK
        uuid activity_id FK "Physical FK -> activities.activity_id"
        int split_number
        numeric distance_km
        int duration_sec
        int pace_sec_per_km
        numeric elevation_gain_m
    }

    OUTBOX_EVENTS {
        uuid event_id PK
        uuid aggregate_id "activity_id (no FK)"
        varchar routing_key
        jsonb payload
        boolean published
        timestamptz created_at
    }

    SHOE_MILEAGE_LOGS {
        uuid log_id PK
        uuid shoe_id FK "Physical FK -> shoes.shoe_id"
        uuid activity_id UK "Idempotency key (no FK)"
        numeric distance_added_km
        timestamptz logged_at
    }

    FATIGUE_ACTIVITY_LEDGER {
        uuid activity_id PK "Idempotency key (no FK)"
        uuid user_id FK "Logical ref -> user_profiles.user_id"
        numeric distance_km
        int duration_sec
        int avg_pace_sec_per_km
        numeric training_load_score
        timestamptz activity_date
        timestamptz processed_at
    }

    USER_PROFILES ||--o{ SHOES : "owns"
    USER_PROFILES ||--o| ADAPTIVE_PACE_PROFILES : "has"
    USER_PROFILES ||--o{ ACTIVITIES : "logs"
    USER_PROFILES ||--o{ FATIGUE_ACTIVITY_LEDGER : "accumulates"
    SHOES ||--o{ ACTIVITIES : "worn in"
    SHOES ||--o{ SHOE_MILEAGE_LOGS : "accumulates"
    ACTIVITIES ||--o{ ACTIVITY_SPLITS : "contains"
    ACTIVITIES ||--o{ OUTBOX_EVENTS : "emits"
    ACTIVITIES ||--o| SHOE_MILEAGE_LOGS : "events trigger"
    ACTIVITIES ||--o| FATIGUE_ACTIVITY_LEDGER : "events ingest"
```

---

## 2. Service Ownership & Table Breakdown

| Microservice | Owned Tables | Primary Keys & Constraints | Secondary Indexes |
| :--- | :--- | :--- | :--- |
| **User Service (`user_svc`)** | `user_profiles` | `user_id` (`PK`, Keycloak `sub`), `email` (`UK`) | — |
| **Activity Service (`activity_svc`)** | `activities`, `activity_splits`, `outbox_events` | `activity_id` (`PK`), `split_id` (`PK`, `FK` → `activities`), `event_id` (`PK`) | `idx_activities_user_started` on `activities (user_id, started_at DESC)`, `idx_activity_splits_activity` on `activity_splits (activity_id)` |
| **Equipment Service (`equipment_svc`)** | `shoes`, `shoe_mileage_logs` | `shoe_id` (`PK`), `log_id` (`PK`, `FK` → `shoes`), `activity_id` (`UK`) | — |
| **Adaptive Pacing Service (`pacing_svc`)** | `adaptive_pace_profiles`, `fatigue_activity_ledger` | `user_id` (`PK`), `activity_id` (`PK`) | — |

---

## 3. Architectural Motivation for Design Choices

1. **Physical Foreign Keys Inside Services vs. Logical References Across Services:**
   - Within a single database boundary (`activity_splits.activity_id` → `activities.activity_id` and `shoe_mileage_logs.shoe_id` → `shoes.shoe_id`), strict database-level foreign keys enforce parent-child referential integrity.
   - Across microservice boundaries (`user_id`, `shoe_id`, `activity_id` on `outbox_events.aggregate_id`, `shoe_mileage_logs.activity_id`, and `fatigue_activity_ledger.activity_id`), identifiers are stored as logical references without cross-database foreign keys. This prevents distributed lock contention and lets each microservice deploy, migrate, and restart independently.
2. **Transactional Outbox (`outbox_events`):**
   - When a workout is logged or deleted, `activity-service` inserts the row into `activities` and writes the corresponding event (`routing_key`, JSONB `payload`, `published = false`) into `outbox_events` inside the **same ACID transaction**. This guarantees at-least-once event delivery to RabbitMQ even if the message broker experiences transient downtime.
3. **Idempotent Event Consumption (`shoe_mileage_logs` & `fatigue_activity_ledger`):**
   - Because RabbitMQ guarantees at-least-once delivery, duplicate messages can occur on network retries. Enforcing a `UNIQUE` constraint on `shoe_mileage_logs.activity_id` and using `activity_id` as the `PRIMARY KEY` of `fatigue_activity_ledger` ensures duplicate workout events are safely ignored rather than double-counting mileage or fatigue.
4. **Database-Computed Column & Pre-Aggregated Read Models:**
   - `shoes.wear_percentage` is implemented as a PostgreSQL **generated column** derived from `current_mileage_km` and `max_lifespan_km`, preventing drift between stored mileage and displayed wear percentage.
   - `adaptive_pace_profiles` caches `rolling_7d_distance_km`, `rolling_7d_fatigue_score`, `fatigue_state`, `pace_adjustment_factor`, and all four target paces (`target_easy_pace_sec`, `target_tempo_pace_sec`, `target_interval_pace_sec`, `target_long_run_pace_sec`) so dashboard `GET` requests return immediately without re-aggregating historical runs on every page load.
5. **Secondary Indexes on the Activity Query Paths:**
   - `idx_activities_user_started` (`activities (user_id, started_at DESC)`) serves `GET /activities`, which lists one runner's workouts newest first. The index matches both the filter and the sort order.
   - `idx_activity_splits_activity` (`activity_splits (activity_id)`) serves the split lookup in `GET /activities/{id}` and the `ON DELETE CASCADE` of `DELETE /activities/{id}`. PostgreSQL doesn't index foreign-key columns automatically.
   - Both indexes were added after load testing showed full-table scans: with about 55,000 activities and 520,000 splits, these queries dominated PostgreSQL's CPU. See [`PERFORMANCE_REPORT.md`](PERFORMANCE_REPORT.md).
