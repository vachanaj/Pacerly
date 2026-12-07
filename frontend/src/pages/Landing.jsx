import React from "react";
import { useAuth } from "../auth";
import ShoeArt from "./ShoeArt";

export default function Landing() {
  const { login, register, authError } = useAuth();

  return (
    <main className="landing-page">
      <div className="landing-container">
        <section className="landing-copy">
          <span className="brand-eyebrow">Pacerly</span>
          <h1 className="landing-title">
            Welcome to
            <br />
            Pacerly
          </h1>
          <p className="landing-subtitle">
            Track shoe mileage automatically, adapt workout paces to 7-day fatigue, and keep your
            runner profile in sync.
          </p>

          {authError && (
            <div className="alert-banner alert-error" role="alert">
              {authError}
            </div>
          )}

          <div className="landing-actions">
            <button type="button" className="btn-primary-pill" onClick={login}>
              Log in
            </button>
            <button type="button" className="btn-outline-pill" onClick={register}>
              Register
            </button>
          </div>
        </section>

        <section className="landing-visual" aria-hidden="true">
          <ShoeArt />
        </section>
      </div>
    </main>
  );
}