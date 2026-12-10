import React, { useState } from "react";
import { useAuth } from "./auth";
import Landing from "./pages/Landing";
import ProfilePage from "./pages/ProfilePage";
import Dashboard from "./pages/Dashboard";

export default function App() {
  const { isAuthenticated, loading, logout } = useAuth();
  // Default to "profile" immediately after Keycloak login as requested
  const [activeTab, setActiveTab] = useState("profile");

  if (loading) {
    return (
      <div className="loading-screen">
        <span className="brand-eyebrow">Pacerly</span>
        <p className="muted-text">Completing secure sign-in...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Landing />;
  }

  return (
    <div className="app-shell">
      <header className="top-nav">
        <div className="top-nav-inner">
          <div className="nav-left">
            <button
              type="button"
              className="brand-logo-btn"
              onClick={() => setActiveTab("profile")}
            >
              Pacerly
            </button>

            <nav className="nav-tabs" aria-label="Primary">
              <button
                type="button"
                className={`nav-tab ${activeTab === "profile" ? "active" : ""}`}
                onClick={() => setActiveTab("profile")}
              >
                Profile
              </button>
              <button
                type="button"
                className={`nav-tab ${activeTab === "shoes" ? "active" : ""}`}
                onClick={() => setActiveTab("shoes")}
              >
                Shoes &amp; pacing
              </button>
              <button
                type="button"
                className={`nav-tab ${activeTab === "log" ? "active" : ""}`}
                onClick={() => setActiveTab("log")}
              >
                Log a run
              </button>
            </nav>
          </div>

          <button type="button" className="btn-outline-pill" onClick={logout}>
            Log out
          </button>
        </div>
      </header>

      <main className="app-main">
        {activeTab === "profile" ? (
          <ProfilePage onNavigateTab={setActiveTab} />
        ) : (
          <Dashboard initialTab={activeTab} activeTab={activeTab} onTabChange={setActiveTab} />
        )}
      </main>
    </div>
  );
}