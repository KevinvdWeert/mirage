"""The agent API has no login, so requests from other websites must be refused."""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.middleware.cors import CORSMiddleware

from mirage.server.origin_guard import OriginGuardMiddleware
from mirage.server.plugins_api import app as plugins_app


@pytest.fixture
def calls() -> list[str]:
    return []


@pytest.fixture
def client(calls: list[str]) -> TestClient:
    app = FastAPI()
    # LangGraph adds this permissive default behind the custom middleware.
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"])
    app.add_middleware(OriginGuardMiddleware)

    @app.post("/runs")
    def start_run() -> dict[str, bool]:
        calls.append("run")
        return {"ok": True}

    return TestClient(app)


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "http://localhost:9999"])
def test_other_websites_cannot_start_a_run(
    client: TestClient, calls: list[str], origin: str
) -> None:
    # text/plain needs no preflight, so the request itself must be stopped.
    response = client.post(
        "/runs", content="{}", headers={"Origin": origin, "Content-Type": "text/plain"}
    )
    assert response.status_code == 403
    assert "access-control-allow-origin" not in response.headers
    assert calls == []


def test_other_websites_get_no_permission_in_advance(client: TestClient) -> None:
    response = client.options(
        "/runs", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}
    )
    assert response.status_code == 403


def test_programs_send_no_origin_and_keep_working(client: TestClient, calls: list[str]) -> None:
    assert client.post("/runs").status_code == 200
    assert calls == ["run"]


def test_operator_can_allow_an_origin(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MIRAGE_ALLOWED_ORIGINS", "https://a.example, https://tool.example/")
    assert client.post("/runs", headers={"Origin": "https://tool.example"}).status_code == 200
    assert client.post("/runs", headers={"Origin": "https://evil.example"}).status_code == 403


def test_guard_is_installed_on_the_served_app() -> None:
    assert any(entry.cls is OriginGuardMiddleware for entry in plugins_app.user_middleware)
    client = TestClient(plugins_app)
    assert (
        client.get("/_mirage/bundles", headers={"Origin": "https://evil.example"}).status_code
        == 403
    )
