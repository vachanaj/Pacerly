<<<<<<< Updated upstream
import { useEffect, useMemo, useRef, useState } from 'react'
import '../shoe-cards.css'

const SHOE_TYPES = {
  daily: { label: 'Daily trainer', pace: 330 },  // seconds per km
  tempo: { label: 'Tempo / race', pace: 290 },
  long:  { label: 'Long run', pace: 345 },
}

const fmtPace = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} /km`

// Recommended pace: the shoe's base pace, eased by up to 30 s/km as the shoe approaches its lifespan.
function recommendedPace(shoe) {
  const wear = Math.min(shoe.km / shoe.maxKm, 1)
  return SHOE_TYPES[shoe.type].pace + Math.round(wear * 30)
}

function usePersisted(key, initial) {
  const [value, setValue] = useState(() => {
    try { return JSON.parse(localStorage.getItem(key)) ?? initial } catch { return initial }
  })
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value])
  return [value, setValue]
}

export default function Dashboard({ activeTab = 'shoes', onTabChange = () => {} }) {
  const [shoes, setShoes] = usePersisted('pacerly:shoes', [])
  const [runs, setRuns] = usePersisted('pacerly:runs', [])

  const shoesWithKm = useMemo(
    () => shoes.map((s) => ({ ...s, km: runs.filter((r) => r.shoeId === s.id).reduce((a, r) => a + r.km, 0) })),
    [shoes, runs]
  )

  return (
    <div className="dash-body">
      {activeTab === 'shoes' && <Shoes shoes={shoesWithKm} setShoes={setShoes} goLog={() => onTabChange('log')} />}
      {activeTab === 'log' && <LogRun shoes={shoesWithKm} runs={runs} setRuns={setRuns} />}
    </div>
  )
}

function Shoes({ shoes, setShoes, goLog }) {
  const [form, setForm] = useState({ name: '', type: 'daily', maxKm: 700 })
  const dialogRef = useRef(null)
  const openDialog = () => dialogRef.current?.showModal()
  const closeDialog = () => dialogRef.current?.close()
  const add = (e) => {
    e.preventDefault()
    setShoes((s) => [...s, { id: crypto.randomUUID(), name: form.name.trim(), type: form.type, maxKm: Number(form.maxKm) }])
    setForm({ name: '', type: 'daily', maxKm: 700 })
    closeDialog()
  }
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
        <h2>Your shoes</h2>
        <button type="button" className="btn btn-primary" onClick={openDialog}>Add a shoe</button>
      </div>
      {shoes.length === 0 && <p className="muted-text">No shoes yet. Add your first pair to get a pace recommendation.</p>}
      <div className="shoe-grid">
        {shoes.map((s) => {
          const wear = Math.min(Math.round((s.km / s.maxKm) * 100), 100)
          return (
            <article key={s.id} className="card shoe">
              <h3>{s.name}</h3>
              <p className="muted-text">{SHOE_TYPES[s.type].label}</p>
              <div className="wear-bar" role="progressbar" aria-valuenow={wear} aria-valuemin="0" aria-valuemax="100" aria-label={`${s.name} wear`}>
                <div className={`wear-fill ${wear >= 90 ? 'danger' : wear >= 70 ? 'warn' : ''}`} style={{ width: `${wear}%` }} />
              </div>
              <p className="small">{s.km.toFixed(1)} of {s.maxKm} km · {wear}% worn</p>
              <p className="pace-label">Pace for your next run</p>
              <p className="pace">{fmtPace(recommendedPace(s))}</p>
              <button className="btn-outline-pill" onClick={goLog}>Log a run</button>
            </article>
          )
        })}
      </div>
      <dialog ref={dialogRef} className="card" aria-labelledby="add-shoe-title" onClick={(e) => { if (e.target === dialogRef.current) closeDialog() }}>
        <form className="add-shoe" onSubmit={add}>
          <h3 id="add-shoe-title">Add a shoe</h3>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nike Pegasus 41" required /></label>
          <label>Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {Object.entries(SHOE_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
          <label>Lifespan (km)<input type="number" min="100" value={form.maxKm} onChange={(e) => setForm({ ...form, maxKm: e.target.value })} required /></label>
          <button type="submit" className="btn btn-primary">Add shoe</button>
          <button type="button" className="btn-outline-pill" onClick={closeDialog}>Cancel</button>
        </form>
      </dialog>
    </>
  )
}

function LogRun({ shoes, runs, setRuns }) {
  const today = new Date().toISOString().slice(0, 10)
  const [form, setForm] = useState({ shoeId: '', date: today, km: '', minutes: '' })
  if (shoes.length === 0) return <><h2>Log a run</h2><p className="muted-text">Add a shoe first, then you can log runs against it.</p></>

  const submit = (e) => {
    e.preventDefault()
    setRuns((r) => [{ id: crypto.randomUUID(), shoeId: form.shoeId || shoes[0].id, date: form.date, km: Number(form.km), minutes: Number(form.minutes) }, ...r])
    setForm({ ...form, km: '', minutes: '' })
  }
  return (
    <>
      <h2>Log a run</h2>
      <form className="card add-shoe" onSubmit={submit}>
        <label>Shoe
          <select value={form.shoeId || shoes[0].id} onChange={(e) => setForm({ ...form, shoeId: e.target.value })}>
            {shoes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>Date<input type="date" value={form.date} max={today} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></label>
        <label>Distance (km)<input type="number" step="0.01" min="0.1" value={form.km} onChange={(e) => setForm({ ...form, km: e.target.value })} required /></label>
        <label>Time (minutes)<input type="number" step="0.1" min="1" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} required /></label>
        <button className="btn btn-primary">Save run</button>
      </form>
      <h3>Recent runs</h3>
      {runs.length === 0 ? <p className="muted-text">No runs logged yet.</p> : (
        <ul className="runs">
          {runs.slice(0, 15).map((r) => (
            <li key={r.id}>
              <span>{r.date}</span>
              <span>{shoes.find((s) => s.id === r.shoeId)?.name ?? 'Removed shoe'}</span>
              <span>{r.km} km</span>
              <span>{fmtPace((r.minutes * 60) / r.km)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
=======
import React, { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth";

function formatPace(secPerKm) {
  if (!secPerKm || Number.isNaN(Number(secPerKm)) || Number(secPerKm) <= 0) {
    return "—";
  }
  const total = Math.round(Number(secPerKm));
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, "0");
  return `${mins}:${secs} /km`;
}

function formatDuration(totalSec) {
  const sec = Number(totalSec || 0);
  if (sec <= 0) return "0m";
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  return hrs > 0 ? `${hrs}h ${mins}m ${remSec}s` : `${mins}m ${remSec}s`;
}

const FATIGUE_BADGE_CLASS = {
  fresh: "badge badge-green",
  optimal: "badge badge-purple",
  fatigued: "badge badge-amber",
  overreaching: "badge badge-red",
};

export default function Dashboard({ activeTab = "shoes", onTabChange }) {
  const { authFetch } = useAuth();

  const [shoes, setShoes] = useState([]);
  const [activities, setActivities] = useState([]);
  const [paces, setPaces] = useState(null);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState({ type: "", message: "" });

  useEffect(() => {
    if (!feedback?.message || feedback.type === "error") return;
    const timer = setTimeout(() => {
      setFeedback({ type: "", message: "" });
    }, 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const [shoeForm, setShoeForm] = useState({
    brand: "",
    model: "",
    nickname: "",
    max_lifespan_km: "800",
    purchased_at: "",
    is_default: false,
  });

  const [runForm, setRunForm] = useState({
    title: "",
    workout_type: "easy",
    total_distance_km: "",
    duration_min: "",
    duration_sec: "0",
    perceived_exertion: "5",
    shoe_id: "",
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [shoesRes, activitiesRes, pacesRes] = await Promise.allSettled([
        authFetch("/shoes"),
        authFetch("/activities"),
        authFetch("/paces"),
      ]);

      if (shoesRes.status === "fulfilled" && shoesRes.value.ok) {
        const data = await shoesRes.value.json();
        const list = Array.isArray(data) ? data : [];
        setShoes(list);

        const defaultShoe =
          list.find((s) => s.status === "active" && s.is_default) ||
          list.find((s) => s.status === "active");
        if (defaultShoe) {
          setRunForm((prev) => ({
            ...prev,
            shoe_id: prev.shoe_id || defaultShoe.shoe_id,
          }));
        }
      }

      if (activitiesRes.status === "fulfilled" && activitiesRes.value.ok) {
        const data = await activitiesRes.value.json();
        setActivities(Array.isArray(data) ? data : []);
      }

      if (pacesRes.status === "fulfilled" && pacesRes.value.ok) {
        setPaces(await pacesRes.value.json());
      }
    } catch (err) {
      setFeedback({
        type: "error",
        message: err.message || "Failed to load training data.",
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddShoe = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback({ type: "", message: "" });

    try {
      const res = await authFetch("/shoes", {
        method: "POST",
        body: JSON.stringify({
          brand: shoeForm.brand.trim(),
          model: shoeForm.model.trim(),
          nickname: shoeForm.nickname.trim() || null,
          max_lifespan_km: Number(shoeForm.max_lifespan_km),
          purchased_at: shoeForm.purchased_at || null,
          is_default: shoeForm.is_default,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Failed to add shoe (HTTP ${res.status})`);
      }

      setShoeForm({
        brand: "",
        model: "",
        nickname: "",
        max_lifespan_km: "800",
        purchased_at: "",
        is_default: false,
      });
      setFeedback({ type: "success", message: "Running shoe added to your rotation." });
      await loadData();
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetireShoe = async (shoeId) => {
    setFeedback({ type: "", message: "" });
    try {
      const res = await authFetch(`/shoes/${shoeId}/retire`, {
        method: "PATCH",
      });
      if (!res.ok) {
        throw new Error(`Failed to retire shoe (HTTP ${res.status})`);
      }
      setFeedback({ type: "success", message: "Shoe marked as retired." });
      await loadData();
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    }
  };

  const handleRecalculatePaces = async () => {
    setFeedback({ type: "", message: "" });
    try {
      const res = await authFetch("/paces/recalculate", { method: "POST" });
      if (!res.ok) {
        throw new Error(`Failed to recalculate paces (HTTP ${res.status})`);
      }
      setPaces(await res.json());
      setFeedback({ type: "success", message: "Adaptive pace zones recalculated." });
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    }
  };

  const handleLogRun = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback({ type: "", message: "" });

    const totalDurationSec =
      Number(runForm.duration_min || 0) * 60 + Number(runForm.duration_sec || 0);

    if (totalDurationSec <= 0) {
      setSubmitting(false);
      setFeedback({ type: "error", message: "Duration must be greater than 0 seconds." });
      return;
    }

    try {
      const res = await authFetch("/activities", {
        method: "POST",
        body: JSON.stringify({
          title:
            runForm.title.trim() ||
            `${runForm.workout_type.charAt(0).toUpperCase() + runForm.workout_type.slice(1)} Run`,
          workout_type: runForm.workout_type,
          total_distance_km: Number(runForm.total_distance_km),
          total_duration_sec: totalDurationSec,
          perceived_exertion: runForm.perceived_exertion
            ? Number(runForm.perceived_exertion)
            : null,
          shoe_id: runForm.shoe_id || null,
          splits: [],
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Failed to log run (HTTP ${res.status})`);
      }

      setRunForm((prev) => ({
        ...prev,
        title: "",
        total_distance_km: "",
        duration_min: "",
        duration_sec: "0",
      }));
      setFeedback({
        type: "success",
        message: "Workout logged! Shoe mileage and adaptive pace zones are updating.",
      });
      await loadData();
      setTimeout(loadData, 1200);
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRun = async (activityId) => {
    setFeedback({ type: "", message: "" });
    try {
      const res = await authFetch(`/activities/${activityId}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 204) {
        throw new Error(`Failed to delete workout (HTTP ${res.status})`);
      }
      setActivities((prev) => prev.filter((a) => a.activity_id !== activityId));
      setFeedback({ type: "success", message: "Workout deleted." });
    } catch (err) {
      setFeedback({ type: "error", message: err.message });
    }
  };

  const activeShoes = shoes.filter((s) => s.status === "active");
  const shoeNameById = Object.fromEntries(
    shoes.map((s) => [s.shoe_id, `${s.brand} ${s.model}`])
  );

  if (loading && shoes.length === 0 && activities.length === 0 && !paces) {
    return (
      <div className="stack-lg">
        <div className="page-heading">
          <div>
            <h1>{activeTab === "log" ? "Log a run" : "Shoes & pacing"}</h1>
            <p>Loading your training data...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stack-lg">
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

      {/* SHOES & PACING VIEW */}
      {activeTab === "shoes" && (
        <>
          <div className="page-heading">
            <div>
              <h1>Shoes & pacing</h1>
              <p>
                Fatigue-calibrated training zones and automatic shoe mileage tracking.
              </p>
            </div>
            {onTabChange && (
              <button
                type="button"
                className="btn-primary-pill"
                onClick={() => onTabChange("log")}
              >
                Log a run
              </button>
            )}
          </div>

          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Adaptive Training Pace Zones</h2>
                <p className="card-subtitle">
                  {paces ? (
                    <>
                      7-day volume:{" "}
                      <strong>{paces.rolling_7d_distance_km.toFixed(1)} km</strong> ·
                      Fatigue load:{" "}
                      <strong>{paces.rolling_7d_fatigue_score.toFixed(1)}</strong> ·
                      Adjustment:{" "}
                      <strong>{paces.pace_adjustment_factor.toFixed(2)}x</strong>
                    </>
                  ) : (
                    "Calibrated automatically from your rolling 7-day training load."
                  )}
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                {paces && (
                  <span
                    className={
                      FATIGUE_BADGE_CLASS[paces.fatigue_state] || "badge badge-neutral"
                    }
                    style={{ textTransform: "capitalize" }}
                  >
                    {paces.fatigue_state}
                  </span>
                )}
                <button
                  type="button"
                  className="btn-outline-pill btn-sm"
                  onClick={handleRecalculatePaces}
                >
                  Recalculate
                </button>
              </div>
            </div>

            {paces && (
              <div className="pace-grid">
                <div className="pace-card">
                  <div className="stat-label">Easy / Recovery</div>
                  <div className="stat-value">
                    {formatPace(paces.target_easy_pace_sec)}
                  </div>
                </div>
                <div className="pace-card">
                  <div className="stat-label">Long Run</div>
                  <div className="stat-value">
                    {formatPace(paces.target_long_run_pace_sec)}
                  </div>
                </div>
                <div className="pace-card">
                  <div className="stat-label">Tempo / Threshold</div>
                  <div className="stat-value">
                    {formatPace(paces.target_tempo_pace_sec)}
                  </div>
                </div>
                <div className="pace-card">
                  <div className="stat-label">Interval</div>
                  <div className="stat-value">
                    {formatPace(paces.target_interval_pace_sec)}
                  </div>
                </div>
              </div>
            )}
          </section>

          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Your Shoe Rotation ({shoes.length})</h2>
                  <p className="card-subtitle">
                    Mileage updates automatically via RabbitMQ when runs are logged.
                  </p>
                </div>
              </div>

              {shoes.length === 0 ? (
                <p className="card-subtitle">
                  No shoes registered yet. Add your first pair on the right.
                </p>
              ) : (
                <div className="stack-md">
                  {shoes.map((shoe) => {
                    const wearPct = Math.min(100, Number(shoe.wear_percentage || 0));
                    const fillClass =
                      wearPct >= 85
                        ? "wear-fill danger"
                        : wearPct >= 65
                          ? "wear-fill warn"
                          : "wear-fill";

                    return (
                      <div
                        key={shoe.shoe_id}
                        className="activity-item"
                        style={{ display: "block" }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "10px",
                            marginBottom: "8px",
                          }}
                        >
                          <div>
                            <strong>
                              {shoe.brand} {shoe.model}
                            </strong>
                            {shoe.nickname && (
                              <span className="card-subtitle"> ({shoe.nickname})</span>
                            )}
                            {shoe.is_default && (
                              <span
                                className="badge badge-purple"
                                style={{ marginLeft: "8px" }}
                              >
                                Default
                              </span>
                            )}
                          </div>

                          {shoe.status === "active" ? (
                            <button
                              type="button"
                              className="btn-outline-pill btn-sm"
                              onClick={() => handleRetireShoe(shoe.shoe_id)}
                            >
                              Retire
                            </button>
                          ) : (
                            <span className="badge badge-neutral">Retired</span>
                          )}
                        </div>

                        <div className="wear-bar">
                          <div className={fillClass} style={{ width: `${wearPct}%` }} />
                        </div>

                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            marginTop: "6px",
                            fontSize: "0.84rem",
                            color: "var(--text-secondary)",
                          }}
                        >
                          <span>
                            {Number(shoe.current_mileage_km).toFixed(1)} /{" "}
                            {Number(shoe.max_lifespan_km).toFixed(0)} km
                          </span>
                          <span>{wearPct.toFixed(0)}% worn</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="card" style={{ alignSelf: "start" }}>
              <div className="card-header">
                <div>
                  <h2 className="card-title">Add a Running Shoe</h2>
                  <p className="card-subtitle">
                    Set a lifespan target to track foam wear across workouts.
                  </p>
                </div>
              </div>

              <form onSubmit={handleAddShoe} className="form-grid">
                <div className="form-group">
                  <label htmlFor="shoe_brand">Brand</label>
                  <input
                    id="shoe_brand"
                    type="text"
                    placeholder="Adidas"
                    value={shoeForm.brand}
                    onChange={(e) =>
                      setShoeForm({ ...shoeForm, brand: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="shoe_model">Model</label>
                  <input
                    id="shoe_model"
                    type="text"
                    placeholder="Supernova Rise 3"
                    value={shoeForm.model}
                    onChange={(e) =>
                      setShoeForm({ ...shoeForm, model: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="shoe_nickname">Nickname (optional)</label>
                  <input
                    id="shoe_nickname"
                    type="text"
                    placeholder="Daily Trainer"
                    value={shoeForm.nickname}
                    onChange={(e) =>
                      setShoeForm({ ...shoeForm, nickname: e.target.value })
                    }
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="shoe_lifespan">Max Lifespan (km)</label>
                  <input
                    id="shoe_lifespan"
                    type="number"
                    min="50"
                    max="3000"
                    value={shoeForm.max_lifespan_km}
                    onChange={(e) =>
                      setShoeForm({ ...shoeForm, max_lifespan_km: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="form-group full">
                  <label htmlFor="shoe_purchased">Purchase Date (optional)</label>
                  <input
                    id="shoe_purchased"
                    type="date"
                    value={shoeForm.purchased_at}
                    onChange={(e) =>
                      setShoeForm({ ...shoeForm, purchased_at: e.target.value })
                    }
                  />
                </div>

                <div className="form-group full">
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={shoeForm.is_default}
                      onChange={(e) =>
                        setShoeForm({ ...shoeForm, is_default: e.target.checked })
                      }
                      style={{ width: "auto" }}
                    />
                    Set as default shoe when logging runs
                  </label>
                </div>

                <div className="form-actions full">
                  <button
                    type="submit"
                    className="btn-primary-pill"
                    disabled={submitting}
                  >
                    {submitting ? "Adding..." : "Add shoe"}
                  </button>
                </div>
              </form>
            </section>
          </div>
        </>
      )}

      {/* LOG A RUN VIEW */}
      {activeTab === "log" && (
        <>
          <div className="page-heading">
            <div>
              <h1>Log a run</h1>
              <p>
                Record a workout to update shoe mileage and recalculate adaptive paces.
              </p>
            </div>
          </div>

          <div className="grid-2">
            <section className="card" style={{ alignSelf: "start" }}>
              <div className="card-header">
                <div>
                  <h2 className="card-title">New Workout</h2>
                  <p className="card-subtitle">
                    Publishes an <code>activity.logged</code> event to RabbitMQ.
                  </p>
                </div>
              </div>

              <form onSubmit={handleLogRun} className="form-grid">
                <div className="form-group full">
                  <label htmlFor="run_title">Workout title</label>
                  <input
                    id="run_title"
                    type="text"
                    placeholder="Morning Easy Run"
                    value={runForm.title}
                    onChange={(e) =>
                      setRunForm({ ...runForm, title: e.target.value })
                    }
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="run_type">Workout type</label>
                  <select
                    id="run_type"
                    value={runForm.workout_type}
                    onChange={(e) =>
                      setRunForm({ ...runForm, workout_type: e.target.value })
                    }
                  >
                    <option value="easy">Easy</option>
                    <option value="recovery">Recovery</option>
                    <option value="long">Long Run</option>
                    <option value="tempo">Tempo</option>
                    <option value="interval">Interval</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="run_shoe">Running shoe</label>
                  <select
                    id="run_shoe"
                    value={runForm.shoe_id}
                    onChange={(e) =>
                      setRunForm({ ...runForm, shoe_id: e.target.value })
                    }
                  >
                    <option value="">No shoe selected</option>
                    {activeShoes.map((s) => (
                      <option key={s.shoe_id} value={s.shoe_id}>
                        {s.brand} {s.model} ({Number(s.current_mileage_km).toFixed(0)} km)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="run_distance">Distance (km)</label>
                  <input
                    id="run_distance"
                    type="number"
                    step="0.01"
                    min="0.1"
                    placeholder="10.0"
                    value={runForm.total_distance_km}
                    onChange={(e) =>
                      setRunForm({
                        ...runForm,
                        total_distance_km: e.target.value,
                      })
                    }
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="run_rpe">Perceived exertion (RPE 1–10)</label>
                  <input
                    id="run_rpe"
                    type="number"
                    min="1"
                    max="10"
                    value={runForm.perceived_exertion}
                    onChange={(e) =>
                      setRunForm({
                        ...runForm,
                        perceived_exertion: e.target.value,
                      })
                    }
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="run_min">Duration (minutes)</label>
                  <input
                    id="run_min"
                    type="number"
                    min="0"
                    placeholder="52"
                    value={runForm.duration_min}
                    onChange={(e) =>
                      setRunForm({ ...runForm, duration_min: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="run_sec">Duration (seconds)</label>
                  <input
                    id="run_sec"
                    type="number"
                    min="0"
                    max="59"
                    value={runForm.duration_sec}
                    onChange={(e) =>
                      setRunForm({ ...runForm, duration_sec: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="form-actions full">
                  <button
                    type="submit"
                    className="btn-primary-pill"
                    disabled={submitting}
                  >
                    {submitting ? "Saving run..." : "Save run"}
                  </button>
                </div>
              </form>
            </section>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Recent Runs ({activities.length})</h2>
                  <p className="card-subtitle">
                    Your recorded workouts sorted by date.
                  </p>
                </div>
              </div>

              {activities.length === 0 ? (
                <p className="card-subtitle">
                  No runs logged yet. Record your first run on the left.
                </p>
              ) : (
                <div className="stack-md">
                  {activities.map((act) => (
                    <div key={act.activity_id} className="activity-item">
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <strong>{act.title}</strong>
                          <span
                            className="badge badge-purple"
                            style={{ textTransform: "capitalize" }}
                          >
                            {act.workout_type}
                          </span>
                        </div>
                        <div className="card-subtitle" style={{ marginTop: "4px" }}>
                          {Number(act.total_distance_km).toFixed(2)} km ·{" "}
                          {formatDuration(act.total_duration_sec)} ·{" "}
                          <strong>{formatPace(act.avg_pace_sec_per_km)}</strong>
                          {act.shoe_id && shoeNameById[act.shoe_id]
                            ? ` · ${shoeNameById[act.shoe_id]}`
                            : ""}
                        </div>
                        <div
                          style={{
                            fontSize: "0.78rem",
                            color: "var(--text-muted)",
                            marginTop: "2px",
                          }}
                        >
                          {new Date(act.started_at).toLocaleString()}
                          {act.perceived_exertion
                            ? ` · RPE ${act.perceived_exertion}/10`
                            : ""}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn-danger-outline-pill btn-sm"
                        onClick={() => handleDeleteRun(act.activity_id)}
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
>>>>>>> Stashed changes
