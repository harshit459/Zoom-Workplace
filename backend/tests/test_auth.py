"""Comprehensive tests for Phase 1 hybrid authentication backend."""

from pathlib import Path
import sqlite3

from fastapi.testclient import TestClient
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from app.database import create_db_engine, init_db
from app.models.user import User
from app.models.user_session import UserSession
from app.services.auth_service import (
    RATE_LIMIT_MAX_ATTEMPTS,
    SESSION_COOKIE_NAME,
    deactivate_user_account,
)


def _signup(
    client: TestClient,
    name: str = "Alice",
    email: str = "alice@example.com",
    password: str = "StrongPass123!",
):
    return client.post(
        "/api/v1/auth/signup",
        json={"name": name, "email": email, "password": password},
    )


def test_signup_hashes_password_sets_httponly_cookie_and_normalizes_email(
    client: TestClient, db_session: Session
) -> None:
    res = _signup(client, name="  Alice  ", email="  ALICE@Example.COM ", password="StrongPass123!")
    assert res.status_code == 201
    body = res.json()
    assert body["user"]["name"] == "Alice"
    assert body["user"]["email"] == "alice@example.com"
    assert "password_hash" not in body["user"]
    assert body["csrf_token"]

    set_cookie = res.headers.get("set-cookie", "")
    assert f"{SESSION_COOKIE_NAME}=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "samesite=lax" in set_cookie.lower()
    assert "domain=" not in set_cookie.lower()

    user = db_session.scalar(select(User).where(User.email == "alice@example.com"))
    assert user is not None
    assert user.password_hash.startswith("$argon2id$")
    assert "StrongPass123!" not in user.password_hash

    sess = db_session.scalar(select(UserSession).where(UserSession.user_id == user.id))
    assert sess is not None
    raw_cookie = res.cookies.get(SESSION_COOKIE_NAME)
    assert raw_cookie is not None
    assert sess.session_token_hash != raw_cookie
    assert sess.csrf_token_hash != body["csrf_token"]


def test_duplicate_signup_returns_409_conflict(client: TestClient) -> None:
    first = _signup(client, email="dup@example.com")
    assert first.status_code == 201

    second = _signup(client, email="DUP@example.com")
    assert second.status_code == 409
    assert second.json()["detail"]["code"] == "EMAIL_ALREADY_EXISTS"


def test_login_generic_401_for_unknown_email_wrong_password_and_deactivated_user(
    client: TestClient, db_session: Session
) -> None:
    _signup(client, email="bob@example.com", password="CorrectPassword1!")

    unknown = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "CorrectPassword1!"},
    )
    wrong = client.post(
        "/api/v1/auth/login",
        json={"email": "bob@example.com", "password": "WrongPassword!"},
    )
    assert unknown.status_code == 401
    assert wrong.status_code == 401
    assert unknown.json()["detail"]["message"] == wrong.json()["detail"]["message"] == "Invalid email or password."

    user = db_session.scalar(select(User).where(User.email == "bob@example.com"))
    assert user is not None
    deactivate_user_account(db_session, user)

    inactive = client.post(
        "/api/v1/auth/login",
        json={"email": "bob@example.com", "password": "CorrectPassword1!"},
    )
    assert inactive.status_code == 401
    assert inactive.json()["detail"]["message"] == "Invalid email or password."
    # User row is preserved (never hard-deleted in v1).
    assert db_session.get(User, user.id) is not None


def test_me_csrf_origin_validation_and_logout_revocation(client: TestClient) -> None:
    res = _signup(client, email="carol@example.com")
    assert res.status_code == 201
    csrf = res.json()["csrf_token"]

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "carol@example.com"
    csrf = me.json()["csrf_token"]

    # Missing CSRF rejected with 403
    no_csrf = client.patch("/api/v1/auth/me", json={"name": "Carol Updated"})
    assert no_csrf.status_code == 403
    assert no_csrf.json()["detail"]["code"] == "CSRF_INVALID"

    # Disallowed Origin rejected with 403
    bad_origin = client.patch(
        "/api/v1/auth/me",
        headers={"Origin": "https://evil.example.com", "X-CSRF-Token": csrf},
        json={"name": "Carol Updated"},
    )
    assert bad_origin.status_code == 403
    assert bad_origin.json()["detail"]["code"] == "ORIGIN_NOT_ALLOWED"

    # Valid CSRF + allowed Origin succeeds
    ok_patch = client.patch(
        "/api/v1/auth/me",
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
        json={"name": "Carol Updated"},
    )
    assert ok_patch.status_code == 200
    assert ok_patch.json()["user"]["name"] == "Carol Updated"

    # Logout revokes DB session
    out = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf})
    assert out.status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401


def test_change_password_revokes_previous_sessions(
    client: TestClient, db_session: Session
) -> None:
    res = _signup(client, email="dave@example.com", password="OldPassword123!")
    assert res.status_code == 201
    csrf = res.json()["csrf_token"]
    old_cookie = res.cookies.get(SESSION_COOKIE_NAME)

    changed = client.post(
        "/api/v1/auth/change-password",
        headers={"X-CSRF-Token": csrf},
        json={"current_password": "OldPassword123!", "new_password": "NewPassword456!"},
    )
    assert changed.status_code == 200
    new_cookie = changed.cookies.get(SESSION_COOKIE_NAME)
    assert new_cookie and new_cookie != old_cookie

    # New session works
    assert client.get("/api/v1/auth/me").status_code == 200

    # All prior sessions for user have revoked_at set except the fresh one
    user = db_session.scalar(select(User).where(User.email == "dave@example.com"))
    assert user is not None
    sessions = db_session.scalars(select(UserSession).where(UserSession.user_id == user.id)).all()
    assert sum(1 for s in sessions if s.revoked_at is None) == 1
    assert sum(1 for s in sessions if s.revoked_at is not None) == 1


def test_login_rate_limiter_returns_429(client: TestClient) -> None:
    for _ in range(RATE_LIMIT_MAX_ATTEMPTS):
        res = client.post(
            "/api/v1/auth/login",
            json={"email": "brute@example.com", "password": "wrong"},
        )
        assert res.status_code == 401

    blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "brute@example.com", "password": "wrong"},
    )
    assert blocked.status_code == 429
    assert blocked.json()["detail"]["code"] == "RATE_LIMITED"


def test_additive_sqlite_migration_preserves_legacy_3_table_data(tmp_path: Path) -> None:
    db_file = tmp_path / "legacy_prod.db"
    conn = sqlite3.connect(db_file)
    conn.executescript(
        """
        PRAGMA foreign_keys = ON;
        CREATE TABLE meetings (
            id VARCHAR(36) PRIMARY KEY,
            meeting_code VARCHAR(12) NOT NULL UNIQUE,
            invite_token VARCHAR(32) NOT NULL UNIQUE,
            title VARCHAR(120) NOT NULL,
            description TEXT,
            meeting_type VARCHAR(16) NOT NULL,
            status VARCHAR(16) NOT NULL,
            host_display_name VARCHAR(60) NOT NULL,
            host_secret_hash VARCHAR(64) NOT NULL,
            owner_workspace_hash VARCHAR(64),
            scheduled_start_at DATETIME,
            duration_minutes INTEGER NOT NULL DEFAULT 60,
            started_at DATETIME,
            ended_at DATETIME,
            media_room_closed_at DATETIME,
            is_locked BOOLEAN NOT NULL DEFAULT 0,
            waiting_room_enabled BOOLEAN NOT NULL DEFAULT 0,
            chat_permission VARCHAR(32) NOT NULL DEFAULT 'everyone_and_direct',
            allow_screen_share BOOLEAN NOT NULL DEFAULT 1,
            allow_reactions BOOLEAN NOT NULL DEFAULT 1,
            allow_unmute BOOLEAN NOT NULL DEFAULT 1,
            allow_video BOOLEAN NOT NULL DEFAULT 1,
            allow_rename BOOLEAN NOT NULL DEFAULT 1,
            last_activity_at DATETIME NOT NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL
        );
        CREATE TABLE participants (
            id VARCHAR(36) PRIMARY KEY,
            meeting_id VARCHAR(36) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
            display_name VARCHAR(60) NOT NULL,
            client_session_id VARCHAR(64) NOT NULL,
            participant_token_hash VARCHAR(64),
            rejoin_token_hash VARCHAR(64),
            device_key_hash VARCHAR(64),
            session_generation INTEGER NOT NULL DEFAULT 0,
            session_issued_at DATETIME,
            join_replay_hash VARCHAR(64),
            disconnected_at DATETIME,
            is_host BOOLEAN NOT NULL DEFAULT 0,
            status VARCHAR(16) NOT NULL DEFAULT 'joined',
            is_muted BOOLEAN NOT NULL DEFAULT 0,
            is_video_on BOOLEAN NOT NULL DEFAULT 1,
            hand_raised BOOLEAN NOT NULL DEFAULT 0,
            joined_at DATETIME NOT NULL,
            left_at DATETIME,
            last_seen_at DATETIME NOT NULL
        );
        CREATE TABLE chat_messages (
            id VARCHAR(36) PRIMARY KEY,
            meeting_id VARCHAR(36) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
            sender_participant_id VARCHAR(36) NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
            recipient_participant_id VARCHAR(36) REFERENCES participants(id) ON DELETE CASCADE,
            content TEXT NOT NULL,
            created_at DATETIME NOT NULL
        );
        INSERT INTO meetings (
            id, meeting_code, invite_token, title, meeting_type, status,
            host_display_name, host_secret_hash, owner_workspace_hash,
            last_activity_at, created_at, updated_at
        ) VALUES (
            'm-1', '1234567890', 'inv-1', 'Legacy Meeting', 'instant', 'active',
            'Guest Host', 'secret-hash-1', 'ws-hash-1',
            '2026-12-13 00:00:00', '2026-12-13 00:00:00', '2026-12-13 00:00:00'
        );
        INSERT INTO participants (
            id, meeting_id, display_name, client_session_id, is_host, status,
            joined_at, last_seen_at
        ) VALUES (
            'p-1', 'm-1', 'Guest Host', 'sess-legacy-1', 1, 'joined',
            '2026-12-13 00:00:00', '2026-12-13 00:00:00'
        );
        INSERT INTO chat_messages (
            id, meeting_id, sender_participant_id, recipient_participant_id, content, created_at
        ) VALUES (
            'c-1', 'm-1', 'p-1', NULL, 'Hello legacy chat', '2026-12-13 00:01:00'
        );
        """
    )
    conn.commit()
    conn.close()

    engine = create_db_engine(f"sqlite:///{db_file.as_posix()}")
    init_db(engine)
    # Re-run to confirm idempotency
    init_db(engine)

    insp = inspect(engine)
    assert {"users", "user_sessions", "meetings", "participants", "chat_messages"}.issubset(
        set(insp.get_table_names())
    )
    assert "owner_user_id" in {c["name"] for c in insp.get_columns("meetings")}
    assert "user_id" in {c["name"] for c in insp.get_columns("participants")}

    with engine.connect() as check:
        assert check.execute(text("SELECT owner_user_id FROM meetings WHERE id='m-1'")).scalar() is None
        assert check.execute(text("SELECT user_id FROM participants WHERE id='p-1'")).scalar() is None
        assert check.execute(text("SELECT content FROM chat_messages WHERE id='c-1'")).scalar() == "Hello legacy chat"
        assert check.execute(text("PRAGMA foreign_key_check")).fetchall() == []
    engine.dispose()
