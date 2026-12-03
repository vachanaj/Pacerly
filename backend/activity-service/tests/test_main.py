from contextlib import asynccontextmanager
from datetime import UTC, datetime
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app import main
from shared.auth import AuthenticatedUser, get_current_user

TEST_USER_ID = UUID("11111111-1111-1111-1111-111111111111")


class FakeTransaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False


class FakeConnection:
    def __init__(self, *, fetchrow_results=None, fetch_results=None, fetchval_results=None):
        self.fetchrow_results = list(fetchrow_results or [])
        self.fetch_results = list(fetch_results or [])
        self.fetchval_results = list(fetchval_results or [])
        self.executed = []

    def transaction(self):
        return FakeTransaction()

    async def fetchrow(self, query: str, *args):
        if self.fetchrow_results:
            return self.fetchrow_results.pop(0)
        return None

    async def fetch(self, query: str, *args):
        if self.fetch_results:
            return self.fetch_results.pop(0)
        return []

    async def fetchval(self, query: str, *args):
        if self.fetchval_results:
            return self.fetchval_results.pop(0)
        return None

    async def execute(self, query: str, *args):
        self.executed.append((query.strip(), args))


class FakePool:
    def __init__(self, conn: FakeConnection):
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn


def _mock_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        user_id=TEST_USER_ID,
        email="runner@pacerly.local",
        display_name="Test Runner",
        roles=["runner"],
    )


def _sample_activity_row(activity_id: UUID) -> dict:
    now = datetime(2026, 12, 3, 10, 0, tzinfo=UTC)
    return {
        "activity_id": activity_id,
        "user_id": TEST_USER_ID,
        "shoe_id": None,
        "title": "Morning Easy Run",
        "workout_type": "easy",
        "total_distance_km": 10.0,
        "total_duration_sec": 3300,
        "avg_pace_sec_per_km": 330,
        "perceived_exertion": 5,
        "started_at": now,
        "created_at": now,
    }


@pytest.fixture
def auth_client():
    main.app.dependency_overrides[get_current_user] = _mock_user
    client = TestClient(main.app)
    yield client
    main.app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# Happy-Path Tests
# ---------------------------------------------------------------------------


def test_health_check():
    client = TestClient(main.app)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "activity-service"}


def test_create_activity_success(auth_client, monkeypatch):
    activity_id = uuid4()
    event_id = uuid4()
    fake_conn = FakeConnection(
        fetchrow_results=[_sample_activity_row(activity_id)],
        fetchval_results=[event_id],
    )
    fake_exchange = AsyncMock()
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))
    monkeypatch.setattr(main, "rmq_exchange", fake_exchange)

    payload = {
        "title": "Morning Easy Run",
        "workout_type": "easy",
        "total_distance_km": 10.0,
        "total_duration_sec": 3300,
        "perceived_exertion": 5,
        "splits": [
            {
                "split_number": 1,
                "distance_km": 1.0,
                "duration_sec": 325,
                "elevation_gain_m": 5.0,
            }
        ],
    }
    response = auth_client.post("/activities", json=payload)

    assert response.status_code == 201
    body = response.json()
    assert body["activity_id"] == str(activity_id)
    assert body["user_id"] == str(TEST_USER_ID)
    assert body["total_distance_km"] == 10.0
    fake_exchange.publish.assert_awaited_once()


def test_list_and_get_activity_success(auth_client, monkeypatch):
    activity_id = uuid4()
    row = _sample_activity_row(activity_id)
    split_row = {
        "split_id": uuid4(),
        "activity_id": activity_id,
        "split_number": 1,
        "distance_km": 1.0,
        "duration_sec": 325,
        "pace_sec_per_km": 325,
        "elevation_gain_m": 5.0,
    }
    fake_conn = FakeConnection(
        fetchrow_results=[row],
        fetch_results=[[row], [split_row]],
    )
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    list_res = auth_client.get("/activities")
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1
    assert list_res.json()[0]["activity_id"] == str(activity_id)

    detail_res = auth_client.get(f"/activities/{activity_id}")
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["activity_id"] == str(activity_id)
    assert len(detail["splits"]) == 1
    assert detail["splits"][0]["distance_km"] == 1.0


def test_delete_activity_success(auth_client, monkeypatch):
    activity_id = uuid4()
    fake_conn = FakeConnection(fetchval_results=[activity_id])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.delete(f"/activities/{activity_id}")
    assert response.status_code == 204


# ---------------------------------------------------------------------------
# Failure Tests (REQ7: 401 Unauthorized, 404 Not Found, 422 Validation)
# ---------------------------------------------------------------------------


def test_unauthenticated_request_returns_401():
    main.app.dependency_overrides.clear()
    client = TestClient(main.app)
    response = client.get("/activities")
    assert response.status_code == 401


def test_get_activity_not_found(auth_client, monkeypatch):
    fake_conn = FakeConnection(fetchrow_results=[None])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.get(f"/activities/{uuid4()}")
    assert response.status_code == 404


def test_delete_activity_not_found(auth_client, monkeypatch):
    fake_conn = FakeConnection(fetchval_results=[None])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.delete(f"/activities/{uuid4()}")
    assert response.status_code == 404


def test_create_activity_negative_distance_fails(auth_client):
    response = auth_client.post(
        "/activities",
        json={
            "title": "Invalid Run",
            "total_distance_km": -5.0,
            "total_duration_sec": 1500,
        },
    )
    assert response.status_code == 422