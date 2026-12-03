import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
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


class FakeIncomingMessage:
    def __init__(self, payload: dict):
        self.body = json.dumps(payload).encode("utf-8")
        self.processed = False

    @asynccontextmanager
    async def process(self):
        yield
        self.processed = True


def _mock_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        user_id=TEST_USER_ID,
        email="runner@pacerly.local",
        display_name="Test Runner",
        roles=["runner"],
    )


def _sample_shoe_row(shoe_id: UUID, status: str = "active", mileage: float = 120.0) -> dict:
    return {
        "shoe_id": shoe_id,
        "user_id": TEST_USER_ID,
        "brand": "Adidas",
        "model": "Supernova Rise 3",
        "nickname": "Daily Trainer",
        "max_lifespan_km": 800.0,
        "current_mileage_km": mileage,
        "wear_percentage": round((mileage / 800.0) * 100, 2),
        "status": status,
        "is_default": True,
        "purchased_at": date(2026, 10, 1),
        "retired_at": datetime(2026, 12, 3, 12, 0, tzinfo=UTC) if status == "retired" else None,
        "created_at": datetime(2026, 10, 1, 8, 0, tzinfo=UTC),
    }


@pytest.fixture
def auth_client():
    main.app.dependency_overrides[get_current_user] = _mock_user
    client = TestClient(main.app)
    yield client
    main.app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# Happy-Path & RabbitMQ Consumer Tests
# ---------------------------------------------------------------------------


def test_health_check():
    client = TestClient(main.app)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "equipment-service"}


def test_create_shoe_success(auth_client, monkeypatch):
    shoe_id = uuid4()
    fake_conn = FakeConnection(fetchrow_results=[_sample_shoe_row(shoe_id, mileage=0.0)])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.post(
        "/shoes",
        json={
            "brand": "Adidas",
            "model": "Supernova Rise 3",
            "nickname": "Daily Trainer",
            "max_lifespan_km": 800.0,
            "is_default": True,
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["shoe_id"] == str(shoe_id)
    assert body["user_id"] == str(TEST_USER_ID)
    assert body["wear_percentage"] == 0.0


def test_list_shoes_success(auth_client, monkeypatch):
    shoe_id = uuid4()
    fake_conn = FakeConnection(fetch_results=[[_sample_shoe_row(shoe_id)]])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.get("/shoes")
    assert response.status_code == 200
    shoes = response.json()
    assert len(shoes) == 1
    assert shoes[0]["shoe_id"] == str(shoe_id)
    assert shoes[0]["wear_percentage"] == 15.0


def test_retire_shoe_success(auth_client, monkeypatch):
    shoe_id = uuid4()
    fake_conn = FakeConnection(fetchrow_results=[_sample_shoe_row(shoe_id, status="retired")])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.patch(f"/shoes/{shoe_id}/retire")
    assert response.status_code == 200
    assert response.json()["status"] == "retired"


def test_handle_activity_logged_updates_mileage(monkeypatch):
    shoe_id = uuid4()
    activity_id = uuid4()
    log_id = uuid4()
    fake_conn = FakeConnection(fetchval_results=[1, log_id])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    msg = FakeIncomingMessage(
        {
            "activity_id": str(activity_id),
            "user_id": str(TEST_USER_ID),
            "shoe_id": str(shoe_id),
            "total_distance_km": 12.5,
        }
    )
    asyncio.run(main.handle_activity_logged(msg))

    assert msg.processed is True
    assert len(fake_conn.executed) == 1
    assert "UPDATE shoes" in fake_conn.executed[0][0]


# ---------------------------------------------------------------------------
# Failure Tests (REQ7: 401 Unauthorized, 404 Not Found, 422 Validation)
# ---------------------------------------------------------------------------


def test_unauthenticated_shoes_request_returns_401():
    main.app.dependency_overrides.clear()
    client = TestClient(main.app)
    response = client.get("/shoes")
    assert response.status_code == 401


def test_retire_shoe_not_found(auth_client, monkeypatch):
    fake_conn = FakeConnection(fetchrow_results=[None])
    monkeypatch.setattr(main, "db_pool", FakePool(fake_conn))

    response = auth_client.patch(f"/shoes/{uuid4()}/retire")
    assert response.status_code == 404


def test_create_shoe_invalid_lifespan_fails(auth_client):
    response = auth_client.post(
        "/shoes",
        json={
            "brand": "Adidas",
            "model": "Supernova Rise 3",
            "max_lifespan_km": -100.0,
        },
    )
    assert response.status_code == 422