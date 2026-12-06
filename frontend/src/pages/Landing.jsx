import { Link } from 'react-router-dom'
import ShoeArt from './ShoeArt.jsx'

export default function Landing() {
  return (
    <main className="landing">
      <div className="landing-copy">
        <p className="brand">Pacerly</p>
        <h1>Welcome to Pacerly</h1>
        <Link to="/login" className="btn btn-primary btn-lg">Log in</Link>
      </div>
      <div className="landing-art">
        <ShoeArt />
      </div>
    </main>
  )
}
