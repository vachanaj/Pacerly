import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app import main
from shared.auth import AuthenticatedUser, get_current_user


class FakeTransaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False


class FakeConnection:
    def __init__(self, *, fetchrow_results=None, fetchval_result=None):
        self.fetchrow_results = list(fetchrow_results or [])
        self.fetchval_result = fetchval_result
        self.executed_queries = []

    def transaction(self):
        return FakeTransaction()

    async def fetchrow(self, query: str, *args):
        self.executed_queries.append((query.strip(), args))
        if self.fetchrow_results:
            return self.fetchrow_results.pop(0)
        return None

    async def fetchval(self, query: str, *args):
        self.executed_queries.append((query.strip(), args))
        return self.fetchval_result


class FakePool:
    def __init__(self, conn: FakeConnection):
        self.conn = conn
        self.closed = False

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    async def close(self):
        self.closed = True


class FakeIncomingMessage:
    def __init__(self, payload: dict):
        self.body = json.dumps(payload).encode("utf-8")
        self.processed = False

    @asynccontextmanager
    async def process(self):
        yield
        self.processed = True

def _mock_user(user_id: UUID) -> AuthenticatedUser:
    return AuthenticatedUser(
        user_id=user_id,
        email="runner@pacerly.se",
        display_name="Test Runner",
        roles=["runner"],
    )

def _sample_profile_row(
    user_id: UUID,
    distance_km: float = 24.5,
    fatigue_score: float = 42.0,
    fatigue_state: str = "optimal",
    adjustment: float = 1.0,
) -> dict:
    return {
        "user_id": user_id,
        "rolling_7d_distance_km": distance_km,
        "rolling_7d_fatigue_score": fatigue_score,
        "fatigue_state": fatigue_state,
        "pace_adjustment_factor": adjustment,
        "target_easy_pace_sec": 380,
        "target_tempo_pace_sec": 317,
        "target_interval_pace_sec": 290,
        "target_long_run_pace_sec": 363,
        "last_recalculated_at": datetime(2026, 12, 3, 12, 0, tzinfo=UTC),
    }


# ---------------------------------------------------------------------------
# 1. Pure Domain Calculation Unit Tests
# ---------------------------------------------------------------------------


def test_compute_workout_load_weights_and_clamping():
    # Standard tempo workout (clamped_intensity = 330/300 = 1.10, weight = 1.25)
    tempo_load = main.compute_workout_load(
        duration_sec=2400,  # 40 min
        avg_pace_sec_per_km=300,
        workout_type="tempo",
        baseline_pace_sec=330,
    )
    assert tempo_load == round(40.0 * 1.10 * 1.25 * 0.1, 2)

    # Upper intensity clamp (1.40) on fast interval session
    interval_load = main.compute_workout_load(
        duration_sec=1800,  # 30 min
        avg_pace_sec_per_km=180,  # ratio 1.83 -> clamped to 1.40
        workout_type="interval",
        baseline_pace_sec=330,
    )
    assert interval_load == round(30.0 * 1.40 * 1.35 * 0.1, 2)

    # Lower intensity clamp (0.75) + unknown workout_type fallback (1.0)
    slow_unknown_load = main.compute_workout_load(
        duration_sec=3600,  # 60 min
        avg_pace_sec_per_km=600,  # ratio 0.55 -> clamped to 0.75
        workout_type="trail_hike",
        baseline_pace_sec=330,
    )
    assert slow_unknown_load == round(60.0 * 0.75 * 1.0 * 0.1, 2)


def test_derive_pace_targets_all_fatigue_states():
    fresh_state, fresh_adj, fresh_targets = main.derive_pace_targets(10.0, 330)
    assert fresh_state == "fresh"
    assert fresh_adj == 0.99
    assert fresh_targets["target_easy_pace_sec"] == round(330 * 1.15 * 0.99)

    opt_state, opt_adj, _ = main.derive_pace_targets(50.0, 330)
    assert opt_state == "optimal"
    assert opt_adj == 1.00

    fatigued_state, fatigued_adj, _ = main.derive_pace_targets(90.0, 330)
    assert fatigued_state == "fatigued"
    assert fatigued_adj == 1.03

    over_state, over_adj, over_targets = main.derive_pace_targets(135.0, 330)
    assert over_state == "overreaching"
    assert over_adj == 1.06
    assert over_targets["target_interval_pace_sec"] == round(330 * 0.88 * 1.06)


# ---------------------------------------------------------------------------
# 2. REST Endpoint Happy-Path Tests (JWT Overridden)
# ---------------------------------------------------------------------------


def test_health_check():
    client = TestClient(main.app)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "adaptive-pacing-service"}


def test_get_paces_returns_existing_profile(monkeypatch):
    user_id = uuid4()
    existing_row = _sample_profile_row(user_id)
    fake_conn = FakeConnection(fetchrow_results=[existing_row])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))
    main.app.dependency_overrides[get_current_user] = lambda: _mock_user(user_id)

    try:
        client = TestClient(main.app)
        response = client.get("/paces")
    finally:
        main.app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["user_id"] == str(user_id)
    assert body["fatigue_state"] == "optimal"
    assert body["rolling_7d_distance_km"] == 24.5


def test_get_paces_initializes_profile_when_missing(monkeypatch):
    user_id = uuid4()
    created_row = _sample_profile_row(
        user_id,
        distance_km=0.0,
        fatigue_score=0.0,
        fatigue_state="fresh",
        adjustment=0.99,
    )
    # 1st fetchrow: SELECT returns None; 2nd: 7d aggregate; 3rd: INSERT RETURNING *
    fake_conn = FakeConnection(
        fetchrow_results=[
            None,
            {"rolling_7d_distance_km": 0, "rolling_7d_fatigue_score": 0},
            created_row,
        ]
    )
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))
    main.app.dependency_overrides[get_current_user] = lambda: _mock_user(user_id)

    try:
        client = TestClient(main.app)
        response = client.get("/paces")
    finally:
        main.app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["user_id"] == str(user_id)
    assert body["fatigue_state"] == "fresh"
    assert body["pace_adjustment_factor"] == 0.99


def test_post_recalculate_paces(monkeypatch):
    user_id = uuid4()
    recalculated_row = _sample_profile_row(
        user_id,
        distance_km=52.0,
        fatigue_score=88.5,
        fatigue_state="fatigued",
        adjustment=1.03,
    )
    fake_conn = FakeConnection(
        fetchrow_results=[
            {"rolling_7d_distance_km": 52.0, "rolling_7d_fatigue_score": 88.5},
            recalculated_row,
        ]
    )
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))
    main.app.dependency_overrides[get_current_user] = lambda: _mock_user(user_id)

    try:
        client = TestClient(main.app)
        response = client.post("/paces/recalculate")
    finally:
        main.app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["user_id"] == str(user_id)
    assert body["fatigue_state"] == "fatigued"
    assert body["pace_adjustment_factor"] == 1.03


# ---------------------------------------------------------------------------
# 3. Endpoint Failure Tests (REQ7)
# ---------------------------------------------------------------------------


def test_get_paces_missing_jwt_returns_401():
    main.app.dependency_overrides.clear()
    client = TestClient(main.app)
    response = client.get("/paces")
    assert response.status_code == 401


def test_recalculate_paces_missing_jwt_returns_401():
    main.app.dependency_overrides.clear()
    client = TestClient(main.app)
    response = client.post("/paces/recalculate")
    assert response.status_code == 401


def test_paces_unsupported_http_method_returns_405():
    client = TestClient(main.app)
    response = client.delete("/paces")
    assert response.status_code == 405


# ---------------------------------------------------------------------------
# 4. RabbitMQ Event Consumer & Lifespan Tests
# ---------------------------------------------------------------------------


def test_handle_activity_logged_new_event_recalculates_profile(monkeypatch):
    activity_id = uuid4()
    user_id = uuid4()
    updated_row = _sample_profile_row(
        user_id,
        distance_km=10.0,
        fatigue_score=31.0,
        fatigue_state="optimal",
        adjustment=1.0,
    )
    fake_conn = FakeConnection(
        fetchval_result=activity_id,
        fetchrow_results=[
            {"rolling_7d_distance_km": 10.0, "rolling_7d_fatigue_score": 31.0},
            updated_row,
        ],
    )
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    msg = FakeIncomingMessage(
        {
            "activity_id": str(activity_id),
            "user_id": str(user_id),
            "total_distance_km": 10.0,
            "total_duration_sec": 3000,
            "avg_pace_sec_per_km": 300,
            "workout_type": "long",
            "started_at": "2026-12-03T10:00:00",  # naive ISO timestamp branch
        }
    )

    asyncio.run(main.handle_activity_logged(msg))

    assert msg.processed is True
    assert len(fake_conn.executed_queries) == 3
    assert "INSERT INTO fatigue_activity_ledger" in fake_conn.executed_queries[0][0]
    assert "INSERT INTO adaptive_pace_profiles" in fake_conn.executed_queries[2][0]


def test_handle_activity_logged_duplicate_event_is_idempotent(monkeypatch):
    activity_id = uuid4()
    user_id = uuid4()
    # ON CONFLICT (activity_id) DO NOTHING returns None when already processed
    fake_conn = FakeConnection(fetchval_result=None)
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    msg = FakeIncomingMessage(
        {
            "activity_id": str(activity_id),
            "user_id": str(user_id),
            "total_distance_km": 5.0,
            "total_duration_sec": 1500,
            "avg_pace_sec_per_km": 300,
        }
    )

    asyncio.run(main.handle_activity_logged(msg))

    assert msg.processed is True
    # Only the idempotency insert runs; recalculation is skipped
    assert len(fake_conn.executed_queries) == 1


def test_lifespan_startup_and_shutdown(monkeypatch):
    fake_pool = FakePool(FakeConnection())
    monkeypatch.setattr(main.asyncpg, "create_pool", AsyncMock(return_value=fake_pool))

    async def fake_consume():
        try:
            await asyncio.Future()
        except asyncio.CancelledError:
            pass

    monkeypatch.setattr(main, "consume_events", MagicMock(side_effect=fake_consume))

    with TestClient(main.app) as client:
        res = client.get("/health")
        assert res.status_code == 200

    assert fake_pool.closed is True