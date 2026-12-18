// Creates the load-test users in Keycloak (run once before testing).
//
//   k6 run -e KEYCLOAK_URL=https://auth.example.com \
//          -e KEYCLOAK_ADMIN_USER=admin -e KEYCLOAK_ADMIN_PASSWORD=... \
//          -e NUM_USERS=50 seed-users.js
//
// Users are named loadtest-user-1 ... loadtest-user-N and all share
// USER_PASSWORD. Existing users are skipped, so it is safe to run again.
// Set ACTION=delete to remove them again after the project.

import http from 'k6/http';
import { check, fail } from 'k6';
import {
  KEYCLOAK_URL, KEYCLOAK_REALM, USER_PREFIX, NUM_USERS, USER_PASSWORD,
} from './config.js';

export const options = { vus: 1, iterations: 1, insecureSkipTLSVerify: __ENV.INSECURE_TLS === 'true' };

const ADMIN_REALM = __ENV.KEYCLOAK_ADMIN_REALM || 'master';
const ADMIN_USER = __ENV.KEYCLOAK_ADMIN_USER;
const ADMIN_PASSWORD = __ENV.KEYCLOAK_ADMIN_PASSWORD;
const ACTION = __ENV.ACTION || 'create';

function adminToken() {
  const res = http.post(
    `${KEYCLOAK_URL}/realms/${ADMIN_REALM}/protocol/openid-connect/token`,
    { grant_type: 'password', client_id: 'admin-cli', username: ADMIN_USER, password: ADMIN_PASSWORD },
  );
  if (res.status !== 200) fail(`Admin login failed: ${res.status} ${res.body}`);
  return res.json('access_token');
}

export default function () {
  if (!ADMIN_USER || !ADMIN_PASSWORD) fail('Set KEYCLOAK_ADMIN_USER and KEYCLOAK_ADMIN_PASSWORD');

  const usersUrl = `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`;
  let token = adminToken();
  let created = 0; let skipped = 0; let deleted = 0;

  for (let i = 1; i <= NUM_USERS; i++) {
    // Admin tokens are short-lived (60 s by default), so renew regularly.
    if (i % 20 === 0) token = adminToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const username = `${USER_PREFIX}${i}`;

    if (ACTION === 'delete') {
      const found = http.get(`${usersUrl}?username=${username}&exact=true`, { headers }).json();
      if (found.length) {
        const res = http.del(`${usersUrl}/${found[0].id}`, null, { headers });
        if (res.status === 204) deleted++;
      }
      continue;
    }

    const res = http.post(usersUrl, JSON.stringify({
      username,
      email: `${username}@loadtest.pacerly.local`,
      firstName: 'Load',
      lastName: `Tester ${i}`,
      enabled: true,
      emailVerified: true,
      requiredActions: [],
      credentials: [{ type: 'password', value: USER_PASSWORD, temporary: false }],
    }), { headers, responseCallback: http.expectedStatuses(201, 409) });

    check(res, { 'user created or exists': (r) => r.status === 201 || r.status === 409 });
    if (res.status === 201) created++;
    else if (res.status === 409) skipped++;
    else console.error(`Failed to create ${username}: ${res.status} ${res.body}`);
  }

  console.log(ACTION === 'delete'
    ? `Deleted ${deleted} users`
    : `Created ${created} users, ${skipped} already existed`);
}
