# Security Defenses & Certificate Management 

## 1. Protection Against SQL Injection & XSS 

### SQL Injection (SQLi) Prevention
Pacerly eliminates SQL injection vectors across all four Python microservices (`user-service`, `activity-service`, `equipment-service`, `adaptive-pacing-service`) using defense-in-depth:

1. **Parameterized Queries & ORM Binding (No String Interpolation):**
   - All database operations use parameterized queries and bound variables (`WHERE user_id = :user_id`, `WHERE activity_id = :activity_id`) rather than raw string concatenation or f-strings. User-supplied inputs are transmitted separately from the SQL statement structure, preventing malicious payloads (e.g., `' OR '1'='1`) from altering query logic.
2. **Strict Request & Type Validation via Pydantic v2:**
   - Every FastAPI route validates incoming JSON payloads, path parameters, and query strings against Pydantic schemas before any database session is opened. Fields such as `user_id`, `activity_id`, and `shoe_id` must parse as valid `UUID` types, numeric metrics (`total_distance_km`, `total_duration_sec`, `max_lifespan_km`) enforce positive bounds, and `workout_type` is restricted to allowed enum values. Invalid inputs are rejected immediately with `422 Unprocessable Entity`.
3. **Database Role Isolation:**
   - Each microservice authenticates to PostgreSQL using its own dedicated, least-privilege database user (`user_svc`, `activity_svc`, `equipment_svc`, `pacing_svc`) restricted strictly to DML operations (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) on its own bounded-context tables.

### Cross-Site Scripting (XSS) Prevention
Pacerly mitigates both stored and reflected XSS across the React frontend (`frontend/src/`) and FastAPI backend (`backend/`):

1. **Automatic JSX Escaping in React:**
   - All user-controlled text rendered in `Dashboard.jsx` and `ProfilePage.jsx`—including workout titles (`{activity.title}`), shoe names (`{shoe.brand}`, `{shoe.model}`, `{shoe.nickname}`), display names, and feedback banners—is interpolated through standard React JSX expressions. React automatically HTML-escapes special characters (`<`, `>`, `&`, `"`, `'`) into safe text nodes before inserting them into the DOM.
   - Unsafe DOM sinks such as `dangerouslySetInnerHTML`, `innerHTML`, and `eval()` are never used anywhere in the frontend codebase.
2. **Strict JSON API Responses & Input Constraints:**
   - FastAPI endpoints return `Content-Type: application/json` rather than server-rendered HTML, ensuring browsers never execute API response bodies as active markup.
   - Pydantic schemas enforce maximum character lengths and strip invalid control characters on free-text string fields before persistence.

---

## 2. TLS Certificate Management & Automatic Renewal 

All external traffic enters the Kubernetes cluster through the **Traefik Ingress Controller** (`ingressClassName: traefik` in `helm/pacerly/templates/ingress.yaml`) at **`https://group-4-m7011e-ltu.se`**, with SSL/TLS certificates provisioned and renewed automatically by **`cert-manager`** and **Let's Encrypt**.

### Certificate Issuance Workflow
1. **`ClusterIssuer` Configuration:** A cluster-wide `ClusterIssuer` resource (`letsencrypt-prod`) is configured against the Let's Encrypt ACME v2 production API (`https://acme-v02.api.letsencrypt.org/directory`) using an **HTTP-01 challenge solver** routed via Traefik (`web` entrypoint).
2. **Umbrella Ingress Annotation Trigger:** The unified Ingress manifest (`pacerly-ingress`) sets `cert-manager.io/cluster-issuer: "letsencrypt-prod"` alongside a `tls:` block mapping `group-4-m7011e-ltu.se` to the Kubernetes TLS Secret `group-4-m7011e-ltu-tls`. HTTP requests on the `web` entrypoint are automatically upgraded to HTTPS (`websecure`) via the `pacerly-app-redirect-https@kubernetescrd` middleware.
3. **ACME HTTP-01 Domain Validation:**
   - When `pacerly-ingress` is deployed or updated, `cert-manager` automatically creates `Certificate`, `CertificateRequest`, `Order`, and `Challenge` custom resources.
   - `cert-manager` spins up an ephemeral HTTP-01 solver pod and exposes `http://group-4-m7011e-ltu.se/.well-known/acme-challenge/<token>` through Traefik so Let's Encrypt's validation servers can verify domain ownership.
4. **TLS Secret Provisioning & Termination:** Once validated, Let's Encrypt issues a signed X.509 certificate, and `cert-manager` stores both `tls.crt` and `tls.key` inside the Kubernetes `Secret` (`group-4-m7011e-ltu-tls`). Traefik mounts this `Secret` to terminate TLS 1.2/1.3 for all frontend, Keycloak (`/auth/*`), and backend (`/api/*`) routes.

### Automatic Renewal Process
- **90-Day Certificate Lifespan:** Let's Encrypt X.509 certificates are issued with a 90-day validity window.
- **Proactive Renewal (~30 Days Before Expiry):** `cert-manager`'s controller continuously monitors the `notAfter` timestamp of the `Certificate` resource backing `group-4-m7011e-ltu-tls`. By default (`renewBefore: 720h`), once the certificate enters its final **30 days** before expiration, `cert-manager` automatically initiates a renewal ACME order in the background.
- **Zero-Downtime Certificate Rotation:** Upon completing the HTTP-01 challenge, `cert-manager` updates the existing `group-4-m7011e-ltu-tls` Kubernetes `Secret` in place with the renewed certificate and private key. Traefik watches the `Secret` and hot-reloads the updated certificate without dropping active user sessions or requiring manual intervention.