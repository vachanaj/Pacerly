# System Architecture — C4 Model

Pacerly follows a cloud-native microservices architecture deployed on Kubernetes via Helm charts. Synchronous client-server communication uses REST over HTTPS, while cross-service state updates (shoe mileage and adaptive pace recalculation) use asynchronous event-driven messaging via RabbitMQ.

---

## C4 Level 1: System Context Diagram

Shows how runners and administrators interact with Pacerly and its external identity provider.

```mermaid
flowchart LR
    Runner(["Runner<br/>[Person]<br/>Logs workouts, manages shoes,<br/>views adaptive pace zones"])
    Admin(["System Administrator<br/>[Person]<br/>Manages roles, realms,<br/>and cluster deployments"])

    Pacerly["Pacerly Web System<br/>[Software System]<br/>Cloud-native running tracker,<br/>shoe lifespan monitor, and<br/>adaptive pace zone engine"]

    Keycloak["Keycloak Identity Provider<br/>[External / Auth System]<br/>Handles OAuth 2.0 / OIDC login<br/>and issues signed JWTs"]

    Runner -->|"Logs runs, manages shoe rotation,<br/>checks pace zones (HTTPS)"| Pacerly
    Admin -->|"Configures user roles &<br/>monitors cluster health (HTTPS)"| Pacerly
    Pacerly -->|"Delegates authentication &<br/>verifies JWKS public keys (OIDC)"| Keycloak
```

---

## C4 Level 2: Container Diagram

Decomposes Pacerly into its deployable containers, data stores, message broker, and ingress routing layer.

```mermaid
flowchart TB
    User(["Authenticated Runner"])

    subgraph K8s["Kubernetes Cluster (pacerly-app Namespace)"]
        Ingress["Traefik Ingress Controller<br/>[Container: Ingress]<br/>TLS termination (Let's Encrypt)<br/>& path-based routing"]

        Frontend["Single-Page Application<br/>[Container: React 18 + Vite]<br/>Dashboard, Shoe Rotation,<br/>Run Logger & Profile UI"]

        Keycloak["Keycloak<br/>[Container: Identity Provider]<br/>OAuth 2.0 / OIDC / PKCE"]

        UserSvc["User Service<br/>[Container: Python / FastAPI]<br/>Profiles & baseline pace"]

        ActivitySvc["Activity Service<br/>[Container: Python / FastAPI]<br/>Workout CRUD & Outbox writer"]

        EquipmentSvc["Equipment Service<br/>[Container: Python / FastAPI]<br/>Shoe rotation & wear tracking"]

        PacingSvc["Adaptive Pacing Service<br/>[Container: Python / FastAPI]<br/>7-day volume, fatigue load & zones"]

        RabbitMQ[("RabbitMQ<br/>[Container: Message Broker]<br/>Topic Exchange: pacerly.events")]

        UserDB[("PostgreSQL<br/>[Database: user_svc]")]
        ActivityDB[("PostgreSQL<br/>[Database: activity_svc]")]
        EquipmentDB[("PostgreSQL<br/>[Database: equipment_svc]")]
        PacingDB[("PostgreSQL<br/>[Database: pacing_svc]")]
    end

    User -->|"HTTPS (443)"| Ingress
    Ingress -->|"/"| Frontend
    Ingress -->|"/auth/*"| Keycloak
    Ingress -->|"/api/users/*"| UserSvc
    Ingress -->|"/activities/*"| ActivitySvc
    Ingress -->|"/shoes/*"| EquipmentSvc
    Ingress -->|"/paces/*"| PacingSvc

    Frontend -->|"OIDC Auth Code + PKCE"| Keycloak
    Frontend -->|"JSON / REST + Bearer JWT"| Ingress

    UserSvc -->|"asyncpg (TCP 5432)"| UserDB
    ActivitySvc -->|"asyncpg + Outbox TX"| ActivityDB
    EquipmentSvc -->|"asyncpg (TCP 5432)"| EquipmentDB
    PacingSvc -->|"asyncpg (TCP 5432)"| PacingDB

    ActivitySvc -->|"AMQP Publish<br/>(activity.logged)"| RabbitMQ
    RabbitMQ -->|"AMQP Subscribe<br/>(equipment.activity_logged)"| EquipmentSvc
    RabbitMQ -->|"AMQP Subscribe<br/>(adaptive-pacing.activity_logged)"| PacingSvc
```

---

## C4 Level 3: Component & Event-Driven Interaction Flow

Illustrates internal component responsibilities when a workout is logged, demonstrating decoupled asynchronous state propagation.

```mermaid
sequenceDiagram
    autonumber
    actor Runner
    participant SPA as React Frontend (Dashboard.jsx)
    participant ActAPI as Activity Service (FastAPI)
    participant ActDB as PostgreSQL (activity_svc)
    participant MQ as RabbitMQ Broker
    participant EqWorker as Equipment Service Consumer
    participant PaceWorker as Adaptive Pacing Consumer

    Runner->>SPA: Submit "Log a run" (distance, duration, shoe_id)
    SPA->>ActAPI: POST /activities (Authorization: Bearer JWT)
    ActAPI->>ActAPI: Validate JWT signature & Pydantic schema
    ActAPI->>ActDB: BEGIN TRANSACTION
    ActAPI->>ActDB: INSERT INTO activities (...)
    ActAPI->>ActDB: INSERT INTO outbox_events (activity.logged)
    ActAPI->>ActDB: COMMIT
    ActAPI->>MQ: Publish activity.logged JSON event
    ActAPI->>ActDB: UPDATE outbox_events SET published = TRUE
    ActAPI-->>SPA: 201 Created (Immediate response)

    par Independent Downstream Consumers
        MQ->>EqWorker: Deliver activity.logged
        EqWorker->>EqWorker: Insert shoe_mileage_logs (ON CONFLICT DO NOTHING) & add total_distance_km to shoe
    and
        MQ->>PaceWorker: Deliver activity.logged
        PaceWorker->>PaceWorker: Insert fatigue_activity_ledger (ON CONFLICT DO NOTHING), recalculate 7-day volume, fatigue score & 4 pace zones
    end
```