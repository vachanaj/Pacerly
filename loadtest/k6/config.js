// Central configuration. Everything can be overridden with `-e NAME=value`
// on the k6 command line or with env vars in the Kubernetes Job.

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost').replace(/\/$/, '');

// Optional: set when BASE_URL points at the ingress controller's Service
// directly and your Ingress routes by host name.
export const HOST_HEADER = __ENV.HOST_HEADER || '';

export const KEYCLOAK_URL = (__ENV.KEYCLOAK_URL || 'http://localhost:8080').replace(/\/$/, '');
export const KEYCLOAK_REALM = __ENV.KEYCLOAK_REALM || 'pacerly';
export const KEYCLOAK_CLIENT_ID = __ENV.KEYCLOAK_CLIENT_ID || 'pacerly-frontend';
export const KEYCLOAK_CLIENT_SECRET = __ENV.KEYCLOAK_CLIENT_SECRET || ''; // only for confidential clients

// Test users created by seed-users.js: loadtest-user-1 ... loadtest-user-N
export const USER_PREFIX = __ENV.USER_PREFIX || 'loadtest-user-';
export const NUM_USERS = parseInt(__ENV.NUM_USERS || '50', 10);
export const USER_PASSWORD = __ENV.USER_PASSWORD || 'LoadTest123!';

export const SCENARIO = __ENV.SCENARIO || 'smoke';

// Multiplies the number of virtual users in every scenario, e.g. 0.5 or 2.
export const SCALE = parseFloat(__ENV.SCALE || '1');

// Think time between user actions, in seconds.
export const THINK_MIN = parseFloat(__ENV.THINK_MIN || '1');
export const THINK_MAX = parseFloat(__ENV.THINK_MAX || '3');

// API paths (as exposed by your Ingress). Change these if your routes differ.
export const PATHS = {
  me: __ENV.PATH_ME || '/user/me',
  activities: __ENV.PATH_ACTIVITIES || '/activities',
  shoes: __ENV.PATH_SHOES || '/shoes',
  paces: __ENV.PATH_PACES || '/paces',
};
