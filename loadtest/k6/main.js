// Pacerly load test: simulates runners using the app.
//
//   k6 run -e SCENARIO=load -e BASE_URL=https://pacerly.example.com \
//          -e KEYCLOAK_URL=https://auth.example.com main.js
//
// SCENARIO = smoke | load | stress | spike | soak   (see README.md)

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import {
  BASE_URL, HOST_HEADER, PATHS, SCENARIO, SCALE, THINK_MIN, THINK_MAX,
} from './config.js';
import { getToken } from './auth.js';
import { newActivity, newShoe, profileUpdate, randFloat } from './payloads.js';

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
const vus = (n) => Math.max(1, Math.round(n * SCALE));

const SCENARIOS = {
  // Sanity check: does everything work? Run this first.
  smoke: {
    executor: 'constant-vus', vus: vus(2), duration: '1m',
  },
  // Normal expected traffic: is the system fast at a realistic load?
  load: {
    executor: 'ramping-vus', startVUs: 0,
    stages: [
      { duration: '2m', target: vus(50) },
      { duration: '5m', target: vus(50) },
      { duration: '1m', target: 0 },
    ],
    gracefulRampDown: '30s',
  },
  // Step up until it breaks: where is the limit, and what fails first?
  stress: {
    executor: 'ramping-vus', startVUs: 0,
    stages: [
      { duration: '1m', target: vus(50) }, { duration: '2m', target: vus(50) },
      { duration: '1m', target: vus(100) }, { duration: '2m', target: vus(100) },
      { duration: '1m', target: vus(200) }, { duration: '2m', target: vus(200) },
      { duration: '1m', target: vus(300) }, { duration: '2m', target: vus(300) },
      { duration: '1m', target: vus(400) }, { duration: '2m', target: vus(400) },
      { duration: '2m', target: 0 },
    ],
    gracefulRampDown: '30s',
  },
  // Sudden burst: does it survive, does autoscaling react, does it recover?
  spike: {
    executor: 'ramping-vus', startVUs: vus(10),
    stages: [
      { duration: '1m', target: vus(10) },
      { duration: '10s', target: vus(300) },
      { duration: '2m', target: vus(300) },
      { duration: '10s', target: vus(10) },
      { duration: '2m', target: vus(10) },
    ],
    gracefulRampDown: '30s',
  },
  // Moderate load for a long time: memory leaks, growing tables, slow drift.
  soak: {
    executor: 'constant-vus', vus: vus(40), duration: __ENV.SOAK_DURATION || '30m',
  },
};

if (!SCENARIOS[SCENARIO]) {
  throw new Error(`Unknown SCENARIO "${SCENARIO}". Use one of: ${Object.keys(SCENARIOS).join(', ')}`);
}

// Endpoint names used as the `name` tag. A (lenient) threshold per endpoint
// makes k6 report per-endpoint latency in the summary.
const ENDPOINTS = [
  'GET /user/me', 'PUT /user/me',
  'GET /activities', 'GET /activities/{id}', 'POST /activities', 'DELETE /activities/{id}',
  'GET /shoes', 'POST /shoes',
  'GET /paces', 'POST /paces/recalculate',
];

const thresholds = {
  // Pass/fail criteria (your SLOs). Only API traffic counts, not Keycloak logins.
  'http_req_failed{type:api}': ['rate<0.01'],
  'http_req_duration{type:api}': ['p(95)<500', 'p(99)<1500'],
  checks: ['rate>0.99'],
};
for (const ep of ENDPOINTS) {
  thresholds[`http_req_duration{name:${ep}}`] = ['max>=0'];
  thresholds[`http_req_failed{name:${ep}}`] = ['rate>=0'];
  thresholds[`http_reqs{name:${ep}}`] = ['count>=0'];
}

export const options = {
  scenarios: { [SCENARIO]: SCENARIOS[SCENARIO] },
  thresholds,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  insecureSkipTLSVerify: __ENV.INSECURE_TLS === 'true',
  tags: { testid: `${SCENARIO}-${new Date().toISOString().slice(0, 16)}` },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const activitiesCreated = new Counter('activities_created');
const activityListSize = new Trend('activity_list_size'); // grows over time -> watch latency

function params(name, extra = {}) {
  const headers = {
    Authorization: `Bearer ${getToken()}`,
    'Content-Type': 'application/json',
  };
  if (HOST_HEADER) headers.Host = HOST_HEADER;
  return { headers, tags: { name, type: 'api' }, ...extra };
}

const url = (path) => `${BASE_URL}${path}`;

function think() {
  sleep(randFloat(THINK_MIN, THINK_MAX));
}

// Per-VU state (each VU has its own copy).
const state = {
  initialised: false,
  shoeId: null,
  ownActivityIds: [], // created by this VU, safe to delete
  seenActivityIds: [], // from list responses, used for detail views
};

function remember(list, id, max = 50) {
  list.push(id);
  if (list.length > max) list.shift();
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------
function getMe() {
  const res = http.get(url(PATHS.me), params('GET /user/me'));
  check(res, { 'GET /user/me 200': (r) => r.status === 200 });
}

function updateMe() {
  const res = http.put(url(PATHS.me), JSON.stringify(profileUpdate()), params('PUT /user/me'));
  check(res, { 'PUT /user/me 200': (r) => r.status === 200 });
}

function listActivities() {
  const res = http.get(url(PATHS.activities), params('GET /activities'));
  const ok = check(res, { 'GET /activities 200': (r) => r.status === 200 });
  if (ok) {
    const items = res.json();
    activityListSize.add(items.length);
    state.seenActivityIds = items.slice(0, 20).map((a) => a.activity_id);
  }
}

function getActivity() {
  const pool = state.seenActivityIds.length ? state.seenActivityIds : state.ownActivityIds;
  if (!pool.length) return listActivities();
  const id = pool[Math.floor(Math.random() * pool.length)];
  // 404 is acceptable: another VU logged in as the same user may have deleted it.
  const res = http.get(
    url(`${PATHS.activities}/${id}`),
    params('GET /activities/{id}', { responseCallback: http.expectedStatuses(200, 404) }),
  );
  check(res, { 'GET /activities/{id} 200|404': (r) => r.status === 200 || r.status === 404 });
}

function createActivity() {
  const res = http.post(
    url(PATHS.activities), JSON.stringify(newActivity(state.shoeId)), params('POST /activities'),
  );
  const ok = check(res, { 'POST /activities 201': (r) => r.status === 201 });
  if (ok) {
    activitiesCreated.add(1);
    remember(state.ownActivityIds, res.json('activity_id'));
  }
}

function deleteActivity() {
  if (!state.ownActivityIds.length) return createActivity();
  const id = state.ownActivityIds.shift(); // oldest first
  const res = http.del(
    url(`${PATHS.activities}/${id}`), null,
    params('DELETE /activities/{id}', { responseCallback: http.expectedStatuses(204, 404) }),
  );
  check(res, { 'DELETE /activities/{id} 204|404': (r) => r.status === 204 || r.status === 404 });
}

function listShoes() {
  const res = http.get(url(PATHS.shoes), params('GET /shoes'));
  check(res, { 'GET /shoes 200': (r) => r.status === 200 });
  return res.status === 200 ? res.json() : [];
}

function createShoe() {
  const res = http.post(url(PATHS.shoes), JSON.stringify(newShoe()), params('POST /shoes'));
  check(res, { 'POST /shoes 201': (r) => r.status === 201 });
  return res.status === 201 ? res.json('shoe_id') : null;
}

function getPaces() {
  const res = http.get(url(PATHS.paces), params('GET /paces'));
  check(res, { 'GET /paces 200': (r) => r.status === 200 });
}

function recalculatePaces() {
  const res = http.post(url(`${PATHS.paces}/recalculate`), null, params('POST /paces/recalculate'));
  check(res, { 'POST /paces/recalculate 200': (r) => r.status === 200 });
}

// First iteration of each VU: like opening the app after logging in.
function init() {
  group('app start', () => {
    getMe();
    const shoes = listShoes();
    const active = shoes.find((s) => s.status !== 'retired');
    state.shoeId = active ? active.shoe_id : createShoe();
    listActivities();
  });
  state.initialised = true;
}

// ---------------------------------------------------------------------------
// The virtual user's behaviour. Weights approximate a read-heavy fitness app.
// ---------------------------------------------------------------------------
export default function () {
  if (!state.initialised) {
    init();
    think();
  }

  const r = Math.random();
  if (r < 0.30) {
    group('open dashboard', () => { listActivities(); getPaces(); });
  } else if (r < 0.55) {
    group('view activity', () => { getActivity(); });
  } else if (r < 0.78) {
    group('log a run', () => { createActivity(); getPaces(); });
  } else if (r < 0.86) {
    group('check shoes', () => { listShoes(); });
  } else if (r < 0.92) {
    group('profile', () => { getMe(); updateMe(); });
  } else if (r < 0.96) {
    group('recalculate paces', () => { recalculatePaces(); });
  } else {
    group('delete activity', () => { deleteActivity(); });
  }

  think();
}

// ---------------------------------------------------------------------------
// Summary: per-endpoint table on stdout + JSON file for your report.
// ---------------------------------------------------------------------------
function fmt(v, digits = 0) {
  return v === undefined || v === null ? '-' : Number(v).toFixed(digits);
}

export function handleSummary(data) {
  const m = data.metrics;
  const durationSec = data.state.testRunDurationMs / 1000;
  const rows = [];
  for (const ep of ENDPOINTS) {
    const d = m[`http_req_duration{name:${ep}}`];
    const f = m[`http_req_failed{name:${ep}}`];
    const c = m[`http_reqs{name:${ep}}`];
    if (!c || !c.values.count) continue;
    rows.push({
      endpoint: ep,
      requests: c.values.count,
      rps: c.values.count / durationSec,
      error_rate: f ? f.values.rate : 0,
      avg_ms: d.values.avg,
      p50_ms: d.values.med,
      p90_ms: d.values['p(90)'],
      p95_ms: d.values['p(95)'],
      p99_ms: d.values['p(99)'],
      max_ms: d.values.max,
    });
  }

  const api = m['http_req_duration{type:api}'];
  const apiFailed = m['http_req_failed{type:api}'];
  const overall = {
    scenario: SCENARIO,
    duration_s: durationSec,
    max_vus: m.vus_max ? m.vus_max.values.max : null,
    total_requests: m.http_reqs ? m.http_reqs.values.count : 0,
    total_rps: m.http_reqs ? m.http_reqs.values.rate : 0,
    api_error_rate: apiFailed ? apiFailed.values.rate : 0,
    api_p95_ms: api ? api.values['p(95)'] : null,
    api_p99_ms: api ? api.values['p(99)'] : null,
    checks_pass_rate: m.checks ? m.checks.values.rate : null,
    activities_created: m.activities_created ? m.activities_created.values.count : 0,
    thresholds_passed: Object.entries(m)
      .filter(([k, v]) => v.thresholds && /type:api|^checks$/.test(k))
      .every(([, v]) => Object.values(v.thresholds).every((t) => t.ok)),
  };

  const pad = (s, n) => String(s).padEnd(n);
  const lpad = (s, n) => String(s).padStart(n);
  let out = '\n';
  out += `=== Pacerly load test: ${SCENARIO} ===\n`;
  out += `duration ${fmt(overall.duration_s)}s | max VUs ${overall.max_vus} | `;
  out += `${overall.total_requests} requests (${fmt(overall.total_rps, 1)} req/s) | `;
  out += `API errors ${fmt(overall.api_error_rate * 100, 2)}% | `;
  out += `API p95 ${fmt(overall.api_p95_ms)} ms, p99 ${fmt(overall.api_p99_ms)} ms | `;
  out += `checks ${fmt((overall.checks_pass_rate || 0) * 100, 2)}%\n`;
  out += `SLO thresholds: ${overall.thresholds_passed ? 'PASSED' : 'FAILED'}\n\n`;
  out += pad('endpoint', 26) + lpad('reqs', 8) + lpad('req/s', 8) + lpad('err%', 7)
    + lpad('avg', 8) + lpad('p50', 8) + lpad('p90', 8) + lpad('p95', 8)
    + lpad('p99', 8) + lpad('max', 8) + '   (ms)\n';
  out += '-'.repeat(106) + '\n';
  for (const r of rows) {
    out += pad(r.endpoint, 26) + lpad(r.requests, 8) + lpad(fmt(r.rps, 1), 8)
      + lpad(fmt(r.error_rate * 100, 2), 7) + lpad(fmt(r.avg_ms), 8) + lpad(fmt(r.p50_ms), 8)
      + lpad(fmt(r.p90_ms), 8) + lpad(fmt(r.p95_ms), 8) + lpad(fmt(r.p99_ms), 8)
      + lpad(fmt(r.max_ms), 8) + '\n';
  }
  const result = { overall, endpoints: rows };
  // Machine-readable copy in the log, so it can be extracted from `kubectl logs`.
  out += `\n###SUMMARY_JSON_START###\n${JSON.stringify(result)}\n###SUMMARY_JSON_END###\n`;

  const file = __ENV.SUMMARY_FILE || `summary-${SCENARIO}.json`;
  return {
    stdout: out,
    [file]: JSON.stringify({ ...result, raw: data }, null, 2),
  };
}
