import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

const KEYCLOAK_BASE =
  import.meta.env.VITE_KEYCLOAK_URL ||
  (window.location.hostname === "localhost"
    ? "https://group-4-m7011e-ltu.se/auth/realms/pacerly"
    : `${window.location.origin}/auth/realms/pacerly`);
const CLIENT_ID = import.meta.env.VITE_KEYCLOAK_CLIENT_ID || "pacerly-frontend";
const REDIRECT_URI = `${window.location.origin}/`;

const TOKEN_STORAGE_KEY = "pacerly_oidc_tokens";
const PKCE_VERIFIER_KEY = "pacerly_pkce_verifier";
const OAUTH_STATE_KEY = "pacerly_oauth_state";

const AuthContext = createContext(null);

function base64UrlEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generateRandomString(byteLength = 32) {
  const array = new Uint8Array(byteLength);
  window.crypto.getRandomValues(array);
  return base64UrlEncode(array);
}

async function createCodeChallenge(verifier) {
  const data = new TextEncoder().encode(verifier);
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(digest);
}

function parseJwtPayload(token) {
  try {
    const base64Url = token.split(".")[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
        .join("")
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

function isTokenExpired(token, bufferSeconds = 30) {
  const payload = parseJwtPayload(token);
  if (!payload?.exp) return true;
  return Date.now() >= (payload.exp - bufferSeconds) * 1000;
}

export function AuthProvider({ children }) {
  const [tokens, setTokens] = useState(() => {
    try {
      const saved = sessionStorage.getItem(TOKEN_STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const callbackHandledRef = useRef(false);

  const persistTokens = useCallback((nextTokens) => {
    setTokens(nextTokens);
    if (nextTokens) {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(nextTokens));
    } else {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  }, []);

  const refreshAccessToken = useCallback(
    async (refreshToken) => {
      if (!refreshToken) {
        persistTokens(null);
        return null;
      }
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: CLIENT_ID,
        refresh_token: refreshToken,
      });

      const res = await fetch(`${KEYCLOAK_BASE}/protocol/openid-connect/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });

      if (!res.ok) {
        persistTokens(null);
        return null;
      }

      const refreshed = await res.json();
      persistTokens(refreshed);
      return refreshed.access_token;
    },
    [persistTokens]
  );

  // Handle OAuth2 Authorization Code + PKCE callback on page load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const returnedState = params.get("state");
    const errorParam = params.get("error");
    const errorDesc = params.get("error_description");

    if (errorParam) {
      setAuthError(errorDesc || `Authentication failed (${errorParam})`);
      window.history.replaceState({}, document.title, "/");
      setLoading(false);
      return;
    }

    if (!code) {
      setLoading(false);
      return;
    }

    if (callbackHandledRef.current) return;
    callbackHandledRef.current = true;

    (async () => {
      try {
        const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
        const codeVerifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);

        if (!expectedState || returnedState !== expectedState || !codeVerifier) {
          throw new Error("Invalid OAuth state or missing PKCE verifier. Please try logging in again.");
        }

        const body = new URLSearchParams({
          grant_type: "authorization_code",
          client_id: CLIENT_ID,
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: codeVerifier,
        });

        const res = await fetch(`${KEYCLOAK_BASE}/protocol/openid-connect/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Token exchange failed (${res.status}): ${errText}`);
        }

        const tokenData = await res.json();
        persistTokens(tokenData);
        setAuthError("");
      } catch (err) {
        setAuthError(err.message || "Unable to complete Keycloak sign-in.");
        persistTokens(null);
      } finally {
        sessionStorage.removeItem(PKCE_VERIFIER_KEY);
        sessionStorage.removeItem(OAUTH_STATE_KEY);
        window.history.replaceState({}, document.title, "/");
        setLoading(false);
      }
    })();
  }, [persistTokens]);

  const startAuthFlow = useCallback(async ({ isRegister = false } = {}) => {
    setAuthError("");
    const verifier = generateRandomString(32);
    const challenge = await createCodeChallenge(verifier);
    const state = generateRandomString(16);

    sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    sessionStorage.setItem(OAUTH_STATE_KEY, state);

    const authParams = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: "openid profile email",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });

    if (isRegister) {
      authParams.set("prompt", "create");
    }

    window.location.assign(`${KEYCLOAK_BASE}/protocol/openid-connect/auth?${authParams.toString()}`);
  }, []);

  const login = useCallback(() => startAuthFlow({ isRegister: false }), [startAuthFlow]);
  const register = useCallback(() => startAuthFlow({ isRegister: true }), [startAuthFlow]);

  const logout = useCallback(() => {
    const idToken = tokens?.id_token;
    persistTokens(null);

    const logoutParams = new URLSearchParams({
      client_id: CLIENT_ID,
      post_logout_redirect_uri: REDIRECT_URI,
    });
    if (idToken) {
      logoutParams.set("id_token_hint", idToken);
    }

    window.location.assign(
      `${KEYCLOAK_BASE}/protocol/openid-connect/logout?${logoutParams.toString()}`
    );
  }, [tokens, persistTokens]);

  const getValidAccessToken = useCallback(async () => {
    if (!tokens?.access_token) return null;
    if (!isTokenExpired(tokens.access_token)) {
      return tokens.access_token;
    }
    return refreshAccessToken(tokens.refresh_token);
  }, [tokens, refreshAccessToken]);

  const authFetch = useCallback(
    async (url, options = {}) => {
      const accessToken = await getValidAccessToken();
      if (!accessToken) {
        throw new Error("Session expired. Please log in again.");
      }
      const headers = new Headers(options.headers || {});
      headers.set("Authorization", `Bearer ${accessToken}`);
      if (options.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      return fetch(url, { ...options, headers });
    },
    [getValidAccessToken]
  );

  const user = useMemo(() => {
    if (!tokens?.access_token) return null;
    const payload = parseJwtPayload(tokens.access_token);
    if (!payload) return null;
    return {
      userId: payload.sub,
      email: payload.email || "",
      name: payload.name || payload.preferred_username || "Runner",
      username: payload.preferred_username || "",
      roles: payload.realm_access?.roles || [],
      isAdmin: (payload.realm_access?.roles || []).includes("admin"),
    };
  }, [tokens]);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      loading,
      authError,
      login,
      register,
      logout,
      authFetch,
    }),
    [user, loading, authError, login, register, logout, authFetch]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}