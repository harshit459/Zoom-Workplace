"""Pytest fixtures for isolated SQLite test database and FastAPI TestClient."""

from collections.abc import Generator
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import Session

from app.config import Settings
from app.main import create_app
from tests.client_helpers import JoinDefaultsTestClient


@pytest.fixture()
def test_settings(tmp_path: Path) -> Settings:
    """Provide isolated test settings backed by a temporary SQLite file."""
    db_file = tmp_path / "test_app.db"
    return Settings(
        database_url=f"sqlite:///{db_file.as_posix()}",
        allowed_origins="http://localhost:3000",
        app_base_url="http://localhost:3000",
        host_auth_pepper="test-pepper",
        session_token_secret="test-session-token-secret-0123456789-abcdefgh",
        livekit_url="",
        livekit_api_key="",
        livekit_api_secret="",
    )


@pytest.fixture()
def test_app(test_settings: Settings) -> FastAPI:
    """Create an isolated FastAPI app instance bound to the temporary test DB."""
    return create_app(test_settings)


@pytest.fixture()
def client(test_app: FastAPI) -> Generator[TestClient, None, None]:
    """FastAPI TestClient whose lifespan initializes only the isolated test DB."""
    with JoinDefaultsTestClient(test_app) as test_client:
        test_client.headers.update({"X-Workspace-Key": "test-workspace-key-default-0001"})
        yield test_client


@pytest.fixture()
def db_session(client: TestClient, test_app: FastAPI) -> Generator[Session, None, None]:
    """Direct database session bound to the initialized test app's session factory."""
    session_factory = test_app.state.session_local
    session = session_factory()
    try:
        yield session
    finally:
        session.close()
