import React, { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth";

function formatPace(secPerKm) {
  if (!secPerKm || Number.isNaN(Number(secPerKm))) return "—";
  const total = Number(secPerKm);
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, "0");
  return `${mins}:${secs} /km`;
}

export default function ProfilePage({ onNavigateTab }) {
  const { user, authFetch, logout } = useAuth();

  const [profile, setProfile] = useState(null);
  const [stats, setStats] = useState({ runsCount: 0, totalKm: 0, shoesCount: 0 });
  const [adminProfiles, setAdminProfiles] = useState([]);

  const [form, setForm] = useState({
    display_name: "",
    height_cm: "",
    weight_kg: "",
    resting_hr: "",
    max_hr: "",
    baseline_pace_sec_per_km: "",
    weekly_distance_goal_km: "30",
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState({ type: "", message: "" });

  const hydrateForm = useCallback((data) => {
    setForm({
      display_name: data.display_name ?? "",
      height_cm: data.height_cm ?? "",
      weight_kg: data.weight_kg ?? "",
      resting_hr: data.resting_hr ?? "",
      max_hr: data.max_hr ?? "",
      baseline_pace_sec_per_km: data.baseline_pace_sec_per_km ?? "",
      weekly_distance_goal_km: data.weekly_distance_goal_km ?? "30",
    });
  }, []);

  const loadAllData = useCallback(async () => {
    setLoading(true);
    setFeedback({ type: "", message: "" });

    try {
      // 1. Fetch or auto-provision runner profile from user-service
      const profileRes = await authFetch("/user/me");
      if (!profileRes.ok) {
        throw new Error(`Failed to load profile (HTTP ${profileRes.status})`);
      }
      const profileData = await profileRes.json();
      setProfile(profileData);
      hydrateForm(profileData);

      // 2. Fetch summary counts from teammates' services (graceful fallback if unavailable)
      const [activitiesRes, shoesRes] = await Promise.allSettled([
        authFetch("/activities"),
        authFetch("/shoes"),
      ]);

      let runsCount = 0;
      let totalKm = 0;
      let shoesCount = 0;

      if (activitiesRes.status === "fulfilled" && activitiesRes.value.ok) {
        const activities = await activitiesRes.value.json();
        if (Array.isArray(activities)) {
          runsCount = activities.length;
          totalKm = activities.reduce(
            (sum, item) => sum + Number(item.total_distance_km || item.distance_km || 0),
            0
          );
        }
      }

      if (shoesRes.status === "fulfilled" && shoesRes.value.ok) {
        const shoes = await shoesRes.value.json();
        if (Array.isArray(shoes)) {
          shoesCount = shoes.length;
        }
      }

      setStats({ runsCount, totalKm, shoesCount });

      // 3. If user holds Keycloak "admin" role, load admin directory
      if (user?.isAdmin) {
        const adminRes = await authFetch("/user/admin/profiles");
        if (adminRes.ok) {
          setAdminProfiles(await adminRes.json());
        }
      }
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "Could not load profile." });
    } finally {
      setLoading(false);
    }
  }, [authFetch, hydrateForm, user?.isAdmin]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback({ type: "", message: "" });

    const payload = {
      display_name: form.display_name.trim() || null,
      height_cm: form.height_cm === "" ? null : Number(form.height_cm),
      weight_kg: form.weight_kg === "" ? null : Number(form.weight_kg),
      resting_hr: form.resting_hr === "" ? null : parseInt(form.resting_hr, 10),
      max_hr: form.max_hr === "" ? null : parseInt(form.max_hr, 10),
      baseline_pace_sec_per_km:
        form.baseline_pace_sec_per_km === ""
          ? null
          : parseInt(form.baseline_pace_sec_per_km, 10),
      weekly_distance_goal_km:
        form.weekly_distance_goal_km === "" ? 30 : Number(form.weekly_distance_goal_km),
    };

    try {
      const res = await authFetch("/user/me", {
        method: "PUT",
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const detail = Array.isArray(errData.detail)
          ? errData.detail.map((d) => `${d.loc?.slice(-1)[0]}: ${d.msg}`).join("; ")
          : errData.detail || `Update failed (HTTP ${res.status})`;
        throw new Error(detail);
      }

      const updated = await res.json();
      setProfile(updated);
      hydrateForm(updated);
      setFeedback({ type: "success", message: "Profile & physiological metrics saved." });
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "Failed to update profile." });
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    try {
      const res = await authFetch("/user/me/export");
      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `pacerly-profile-${data.user_id}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setFeedback({ type: "success", message: "Personal profile JSON exported (GDPR Art. 15 & 20)." });
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    }
  };

  const handleDeleteAccount = async () => {
    try {
      const res = await authFetch("/user/me", { method: "DELETE" });
      if (!res.ok && res.status !== 204) {
        throw new Error(`Erasure failed (HTTP ${res.status})`);
      }
      logout();
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    }
  };

  if (loading) {
    return (
      <div>
        <div className="page-heading">
          <div>
            <h1>Profile</h1>
            <p>Loading runner profile...</p>
          </div>
        </div>
      </div>
    );
  }

  const displayName = profile?.display_name || user?.name || "Runner";
  const email = profile?.email || user?.email || "";
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Profile</h1>
        </div>
      </div>

      {/* Top Identity Card */}
      <section className="card profile-header-card">
        <div className="profile-identity">
          <div className="avatar-circle" aria-hidden="true">
            {initial}
          </div>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <h2 className="card-title" style={{ fontSize: "1.35rem" }}>
                {displayName}
              </h2>
              {user?.isAdmin && <span className="badge badge-purple">Admin</span>}
            </div>
            <p className="card-subtitle">{email}</p>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
          <button
            type="button"
            className="btn-primary-pill"
            onClick={() => onNavigateTab("log")}
          >
            Log a run
          </button>
          <button
            type="button"
            className="btn-outline-pill"
            onClick={() => onNavigateTab("shoes")}
          >
            Shoes & pacing
          </button>
        </div>
      </section>

      {/* Three Stat Cards */}
      <section className="stats-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        <div className="card stat-card">
          <div className="stat-value">{stats.runsCount}</div>
          <div className="stat-label">runs logged</div>
        </div>
        <div className="card stat-card">
          <div className="stat-value">{stats.totalKm.toFixed(1)}</div>
          <div className="stat-label">total km</div>
        </div>
        <div className="card stat-card">
          <div className="stat-value">{stats.shoesCount}</div>
          <div className="stat-label">shoes</div>
        </div>
      </section>

      {feedback.message && (
        <div
          className={`banner ${
            feedback.type === "error" ? "banner-error" : "banner-success"
          }`}
          role="status"
        >
          {feedback.message}
        </div>
      )}

      {/* Physiological Metrics & Training Baseline Form (PUT /user/me) */}
      <section className="card" style={{ marginBottom: "20px" }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Runner Physiology & Targets</h2>
            <p className="card-subtitle">
              Used by Adaptive Pacing to calibrate your training zones (current baseline:{" "}
              <strong>{formatPace(form.baseline_pace_sec_per_km)}</strong>).
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="profile-form-grid">
          <div className="form-group full">
            <label htmlFor="display_name">Display name</label>
            <input
              id="display_name"
              name="display_name"
              type="text"
              maxLength={120}
              value={form.display_name}
              onChange={handleChange}
              placeholder="Alex Runner"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="height_cm">Height (cm)</label>
            <input
              id="height_cm"
              name="height_cm"
              type="number"
              step="0.1"
              min="51"
              max="275"
              value={form.height_cm}
              onChange={handleChange}
              placeholder="178"
            />
          </div>

          <div className="form-group">
            <label htmlFor="weight_kg">Weight (kg)</label>
            <input
              id="weight_kg"
              name="weight_kg"
              type="number"
              step="0.1"
              min="21"
              max="350"
              value={form.weight_kg}
              onChange={handleChange}
              placeholder="70"
            />
          </div>

          <div className="form-group">
            <label htmlFor="resting_hr">Resting HR (bpm)</label>
            <input
              id="resting_hr"
              name="resting_hr"
              type="number"
              min="25"
              max="140"
              value={form.resting_hr}
              onChange={handleChange}
              placeholder="52"
            />
          </div>

          <div className="form-group">
            <label htmlFor="max_hr">Max HR (bpm)</label>
            <input
              id="max_hr"
              name="max_hr"
              type="number"
              min="100"
              max="240"
              value={form.max_hr}
              onChange={handleChange}
              placeholder="190"
            />
          </div>

          <div className="form-group">
            <label htmlFor="baseline_pace_sec_per_km">
              Baseline Pace (sec/km) — {formatPace(form.baseline_pace_sec_per_km)}
            </label>
            <input
              id="baseline_pace_sec_per_km"
              name="baseline_pace_sec_per_km"
              type="number"
              min="120"
              max="1200"
              value={form.baseline_pace_sec_per_km}
              onChange={handleChange}
              placeholder="300 (5:00 /km)"
            />
          </div>

          <div className="form-group">
            <label htmlFor="weekly_distance_goal_km">Weekly Goal (km)</label>
            <input
              id="weekly_distance_goal_km"
              name="weekly_distance_goal_km"
              type="number"
              step="0.5"
              min="0"
              max="1000"
              value={form.weekly_distance_goal_km}
              onChange={handleChange}
              placeholder="40"
            />
          </div>

          <div className="form-actions" style={{ gridColumn: "1 / -1", marginTop: "4px" }}>
            <button type="submit" className="btn-primary-pill" disabled={saving}>
              {saving ? "Saving..." : "Save profile"}
            </button>
          </div>
        </form>
      </section>

      {/* GDPR Data Portability & Erasure (REQ24 / REQ25) */}
      <section className="card gdpr-card" style={{ marginBottom: "20px" }}>
        <div>
          <h2 className="card-title">Privacy & Data Controls (GDPR)</h2>
          <p className="card-subtitle">
            Download a machine-readable JSON copy of your profile or permanently erase your
            runner record from User Service.
          </p>
        </div>

        <div className="gdpr-actions">
          <button type="button" className="btn-outline-pill" onClick={handleExportData}>
            Export my data (JSON)
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              className="btn-danger-outline-pill"
              onClick={() => setConfirmDelete(true)}
            >
              Delete profile data
            </button>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleDeleteAccount}
              >
                Confirm permanent deletion
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Admin-Only RBAC View (GET /user/admin/profiles) */}
      {user?.isAdmin && (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              Admin Directory · Registered Runners ({adminProfiles.length})
            </h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Runner</th>
                  <th>Email</th>
                  <th>Baseline Pace</th>
                  <th>Weekly Goal</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {adminProfiles.map((runner) => (
                  <tr key={runner.user_id}>
                    <td>{runner.display_name}</td>
                    <td>{runner.email}</td>
                    <td>{formatPace(runner.baseline_pace_sec_per_km)}</td>
                    <td>{runner.weekly_distance_goal_km} km</td>
                    <td>{runner.profile_completed ? "Complete" : "Incomplete"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}