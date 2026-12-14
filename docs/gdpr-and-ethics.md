# GDPR Compliance, Privacy Measures & Ethical Analysis 

## 1. GDPR Compliance Considerations 

Pacerly is designed in alignment with the EU General Data Protection Regulation (GDPR — Regulation (EU) 2016/679):

- **Lawful Basis for Processing (Article 6(1)(a) — Explicit Consent):** Personal fitness, physiological baseline, and equipment records are processed strictly on the basis of explicit, informed user consent granted during account onboarding.
- **Purpose Limitation (Article 5(1)(b)):** Collected workout, physiological, and shoe data are used solely to compute adaptive training pace zones and monitor shoe midsole wear—never sold, shared with third-party advertisers, or used for cross-site behavioral profiling.
- **Storage Limitation (Article 5(1)(e)):** User data is retained only for the lifetime of an active account and purged upon account deletion.
- **Data Subject Rights (Articles 15–20):**
  - *Right of Access (Art. 15):* Authenticated users can inspect their complete profile, logged activities, shoe rotation, and calculated pace zones at any time via the dashboard and REST APIs.
  - *Right to Rectification (Art. 16):* Users can update their `display_name`, physiological metrics (`height_cm`, `weight_kg`, `resting_hr`, `max_hr`), `baseline_pace_sec_per_km`, and `weekly_distance_goal_km` on the Profile page (`PUT /api/users/me`), as well as delete inaccurate workout entries.
  - *Right to Erasure / "Right to be Forgotten" (Art. 17):* Account deletion removes the user's identity from Keycloak and deletes all associated rows keyed by `user_id` across `user_profiles`, `activities`, `shoes`, `adaptive_pace_profiles`, and `fatigue_activity_ledger`.

---

## 2. Implementation of Data Privacy Measures 

| Privacy Principle | Concrete Technical Implementation in Pacerly |
| :--- | :--- |
| **Data Minimization** | Pacerly collects only the attributes required for training calibration and shoe tracking: Keycloak `user_id` (`sub`), `email`, `display_name`, optional physiological baselines (`height_cm`, `weight_kg`, `resting_hr`, `max_hr`, `baseline_pace_sec_per_km`, `weekly_distance_goal_km`), workout summaries, and running shoe metadata. High-risk continuous telemetry—such as GPS route coordinates, home addresses, beat-by-beat ECG/HR streams, and clinical medical records—is intentionally **not** collected. |
| **Identity Separation & Pseudonymization** | Authentication credentials (passwords, MFA, and login sessions) are isolated inside **Keycloak**. Downstream microservices (`activity-service`, `equipment-service`, and `adaptive-pacing-service`) store only Keycloak's pseudonymous subject UUID (`sub`) as `user_id`, ensuring workout, shoe, and fatigue tables contain no direct PII such as email addresses or password hashes. |
| **User Consent & Transparency** | During registration and profile setup, users receive a clear overview of which workout and baseline metrics are stored and how adaptive pace zones are calculated, requiring explicit confirmation before profile creation. |
| **Strict Access Isolation** | Every API endpoint enforces row-level ownership filtering (`WHERE user_id = <verified_jwt_sub>`), preventing cross-user data exposure even if an external actor guesses a valid `activity_id` or `shoe_id` UUID. |
| **Encryption in Transit** | All client-to-cluster traffic to `https://group-4-m7011e-ltu.se` is encrypted via TLS 1.2/1.3 terminated at Traefik using Let's Encrypt certificates (`group-4-m7011e-ltu-tls`), protecting JWT tokens and fitness payloads from network interception. |

---

## 3. Ethical Analysis 

### Sensitive Health & Physiological Data Implications
- **Quasi-Medical Inference Risks:** Under GDPR Article 9, health-related data warrants heightened protection. Even though Pacerly avoids clinical records and GPS tracking, attributes such as `resting_hr`, `max_hr`, `height_cm`, `weight_kg`, and longitudinal fatigue states (`rolling_7d_fatigue_score`, `fatigue_state`) can indirectly reveal a user's physical fitness, illness, or injury recovery periods.
- **Mitigation:** If leaked, longitudinal fitness patterns could be misused by insurers or employers to infer health status. Pacerly minimizes exposure by excluding geolocation tracking (preventing home-address or routine inference), isolating user records behind Keycloak JWT authentication, and avoiding third-party analytics or advertising trackers on the frontend.

### Algorithmic Safety & Prevention of Physical Harm
- **Risk of Overtraining & Injury:** Automated fitness systems carry an ethical obligation not to prescribe unsafe training loads that contribute to stress fractures, tendinopathy, or burnout.
- **Built-In Safety Guardrails:**
  1. *Conservative Fatigue Scaling:* When `rolling_7d_distance_km` and `rolling_7d_fatigue_score` indicate elevated fatigue, `adaptive-pacing-service` increases `pace_adjustment_factor`—**slowing down** recommended target paces (`target_easy_pace_sec`, `target_tempo_pace_sec`, `target_interval_pace_sec`, and `target_long_run_pace_sec`) to encourage physiological recovery rather than pushing overtraining.
  2. *Bounded Adjustment Guardrails:* `pace_adjustment_factor` is constrained within safe bounds so outlier workout entries cannot produce erratic or hazardous pace prescriptions.
  3. *Preventative Equipment Alerts:* Tracking shoe midsole degradation (`wear_percentage` computed from `current_mileage_km / max_lifespan_km`) warns runners before worn-out cushioning increases musculoskeletal injury risk.

### Societal Impact
- **Democratizing Safe Endurance Training:** Structured adaptive pacing and shoe rotation analytics are traditionally locked behind expensive GPS smartwatches and paid subscription ecosystems. By offering a lightweight, hardware-agnostic web platform, Pacerly makes injury-aware training guidance accessible to recreational runners regardless of device ownership.