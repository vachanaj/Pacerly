import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth.jsx'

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

export default function Dashboard() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [tab, setTab] = useState('shoes')
  const [shoes, setShoes] = usePersisted('pacerly:shoes', [])
  const [runs, setRuns] = usePersisted('pacerly:runs', [])

  const shoesWithKm = useMemo(
    () => shoes.map((s) => ({ ...s, km: runs.filter((r) => r.shoeId === s.id).reduce((a, r) => a + r.km, 0) })),
    [shoes, runs]
  )

  const tabs = [['shoes', 'Shoes & pacing'], ['log', 'Log a run'], ['profile', 'Profile']]

  return (
    <div className="dash">
      <header className="dash-head">
        <span className="brand">Pacerly</span>
        <nav aria-label="Dashboard">
          {tabs.map(([id, label]) => (
            <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>
        <button className="btn btn-ghost" onClick={() => { logout(); navigate('/') }}>Log out</button>
      </header>
      <main className="dash-body">
        {tab === 'shoes' && <Shoes shoes={shoesWithKm} setShoes={setShoes} goLog={() => setTab('log')} />}
        {tab === 'log' && <LogRun shoes={shoesWithKm} runs={runs} setRuns={setRuns} />}
        {tab === 'profile' && <Profile user={user} shoes={shoesWithKm} runs={runs} />}
      </main>
    </div>
  )
}

function Shoes({ shoes, setShoes, goLog }) {
  const [form, setForm] = useState({ name: '', type: 'daily', maxKm: 700 })
  const add = (e) => {
    e.preventDefault()
    setShoes((s) => [...s, { id: crypto.randomUUID(), name: form.name.trim(), type: form.type, maxKm: Number(form.maxKm) }])
    setForm({ name: '', type: 'daily', maxKm: 700 })
  }
  return (
    <>
      <h2>Your shoes</h2>
      {shoes.length === 0 && <p className="muted">No shoes yet. Add your first pair below to get a pace recommendation.</p>}
      <div className="shoe-grid">
        {shoes.map((s) => {
          const wear = Math.min(Math.round((s.km / s.maxKm) * 100), 100)
          return (
            <article key={s.id} className="card shoe">
              <h3>{s.name}</h3>
              <p className="muted">{SHOE_TYPES[s.type].label}</p>
              <div className="bar" role="progressbar" aria-valuenow={wear} aria-valuemin="0" aria-valuemax="100" aria-label={`${s.name} wear`}>
                <span style={{ width: `${wear}%` }} />
              </div>
              <p className="small">{s.km.toFixed(1)} of {s.maxKm} km · {wear}% worn</p>
              <p className="pace-label">Pace for your next run</p>
              <p className="pace">{fmtPace(recommendedPace(s))}</p>
              <button className="btn btn-ghost" onClick={goLog}>Log a run</button>
            </article>
          )
        })}
      </div>
      <form className="card add-shoe" onSubmit={add}>
        <h3>Add a shoe</h3>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nike Pegasus 41" required /></label>
        <label>Type
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {Object.entries(SHOE_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label>Lifespan (km)<input type="number" min="100" value={form.maxKm} onChange={(e) => setForm({ ...form, maxKm: e.target.value })} required /></label>
        <button className="btn btn-primary">Add shoe</button>
      </form>
    </>
  )
}

function LogRun({ shoes, runs, setRuns }) {
  const today = new Date().toISOString().slice(0, 10)
  const [form, setForm] = useState({ shoeId: '', date: today, km: '', minutes: '' })
  if (shoes.length === 0) return <><h2>Log a run</h2><p className="muted">Add a shoe first, then you can log runs against it.</p></>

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
      {runs.length === 0 ? <p className="muted">No runs logged yet.</p> : (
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

function Profile({ user, shoes, runs }) {
  const total = runs.reduce((a, r) => a + r.km, 0)
  return (
    <>
      <h2>Profile</h2>
      <div className="card profile">
        <div className="avatar" aria-hidden="true">{user.name[0]?.toUpperCase()}</div>
        <div>
          <h3>{user.name}</h3>
          <p className="muted">{user.email}</p>
        </div>
      </div>
      <div className="stats">
        <div className="card"><p className="big">{runs.length}</p><p className="muted">runs logged</p></div>
        <div className="card"><p className="big">{total.toFixed(1)}</p><p className="muted">total km</p></div>
        <div className="card"><p className="big">{shoes.length}</p><p className="muted">shoes</p></div>
      </div>
    </>
  )
}
