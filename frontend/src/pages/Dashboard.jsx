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
