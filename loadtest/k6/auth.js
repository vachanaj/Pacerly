// Keycloak login for virtual users (Resource Owner Password grant).
//
// Every k6 virtual user (VU) runs in its own JavaScript runtime, so the
// module-level `session` below is private to each VU. A VU logs in once,
// reuses its access token, and refreshes it shortly before it expires, so
// Keycloak is not hit on every request (that would make Keycloak the
// bottleneck and distort the results for your own services).

import http from 'k6/http';
import { check, fail } from 'k6';
import {
  KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_CLIENT_ID, KEYCLOAK_CLIENT_SECRET,
  USER_PREFIX, NUM_USERS, USER_PASSWORD,
} from './config.js';

const TOKEN_URL = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/token`;
const SAFETY_MARGIN_MS = 30 * 1000;

let session = null;

export function usernameForVU(vu) {
  const idx = ((vu - 1) % NUM_USERS) + 1;
  return `${USER_PREFIX}${idx}`;
}

function requestToken(form) {
  if (KEYCLOAK_CLIENT_SECRET) form.client_secret = KEYCLOAK_CLIENT_SECRET;
  const res = http.post(TOKEN_URL, form, {
    tags: { name: 'keycloak_token', type: 'auth' },
  });
  return res;
}

function storeSession(res) {
  const body = res.json();
  const now = Date.now();
  session = {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: now + body.expires_in * 1000,
    refreshExpiresAt: now + (body.refresh_expires_in || 0) * 1000,
  };
}

function login(username) {
  const res = requestToken({
    grant_type: 'password',
    client_id: KEYCLOAK_CLIENT_ID,
    username,
    password: USER_PASSWORD,
    scope: 'openid',
  });
  const ok = check(res, { 'keycloak login 200': (r) => r.status === 200 });
  if (!ok) {
    fail(`Keycloak login failed for ${username}: ${res.status} ${res.body}`);
  }
  storeSession(res);
}

function refresh() {
  const res = requestToken({
    grant_type: 'refresh_token',
    client_id: KEYCLOAK_CLIENT_ID,
    refresh_token: session.refreshToken,
  });
  if (res.status === 200) {
    storeSession(res);
    return true;
  }
  return false;
}

/** Returns a valid access token for the current VU, logging in if needed. */
export function getToken() {
  const now = Date.now();
  if (session && now < session.expiresAt - SAFETY_MARGIN_MS) {
    return session.accessToken;
  }
  if (session && session.refreshToken && now < session.refreshExpiresAt - SAFETY_MARGIN_MS) {
    if (refresh()) return session.accessToken;
  }
  login(usernameForVU(__VU));
  return session.accessToken;
}
