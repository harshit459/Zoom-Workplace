"""Comprehensive tests for Phase 2 hybrid meeting ownership and atomic claim-workspace."""

from datetime import datetime, timedelta, timezone
import secrets

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.meeting import Meeting
from app.models.participant import Participant
from app.services.auth_service import SESSION_COOKIE_NAME

CSRF_HEADER_NAME = "X-CSRF-Token"


def _ws_key() -> str:
    return f"ws-{secrets.token_urlsafe(24)}"


def _join_payload(display_name: str, client_session_id: str | None = None) -> dict[str, object]:
    return {
        "display_name": display_name,
        "client_session_id": client_session_id or f"sess-{secrets.token_urlsafe(16)}",
        "initial_join_secret": secrets.token_urlsafe(24),
        "join_attempt_id": secrets.token_urlsafe(16),
        "initial_muted": False,
        "initial_video_on": True,
    }


def _signup_user(
    client: TestClient,
    name: str,
    email: str,
    password: str = "StrongPass123!",
) -> tuple[dict[str, str], str]:
    res = client.post(
        "/api/v1/auth/signup",
        json={"name": name, "email": email, "password": password},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    cookie_val = res.cookies.get(SESSION_COOKIE_NAME)
    assert cookie_val
    return {SESSION_COOKIE_NAME: cookie_val}, body["csrf_token"]


def _login_user(
    client: TestClient,
    email: str,
    password: str = "StrongPass123!",
) -> tuple[dict[str, str], str]:
    res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    cookie_val = res.cookies.get(SESSION_COOKIE_NAME)
    assert cookie_val
    return {SESSION_COOKIE_NAME: cookie_val}, body["csrf_token"]


def _set_cookies(client: TestClient, cookies: dict[str, str]) -> None:
    client.cookies.clear()
    for key, val in cookies.items():
        client.cookies.set(key, val)


def test_account_creates_schedules_and_lists_meetings_without_workspace_key(
    client: TestClient,
) -> None:
    alice_cookies, alice_csrf = _signup_user(client, "Alice", "alice-owner@example.com")
    _set_cookies(client, alice_cookies)

    # Creating an instant meeting without CSRF header must be rejected when cookie-authenticated.
    no_csrf = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Alice", "title": "Should Fail"},
    )
    assert no_csrf.status_code == 403

    # Instant meeting with account cookie + CSRF, NO X-Workspace-Key.
    inst = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Alice", "title": "Alice Instant"},
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert inst.status_code == 201, inst.text
    inst_code = inst.json()["meeting"]["meeting_code"]

    # Scheduled meeting with account cookie + CSRF, NO X-Workspace-Key.
    future_iso = (datetime.now(timezone.utc) + timedelta(minutes=25)).isoformat().replace("+00:00", "Z")
    sched = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Alice Scheduled",
            "host_display_name": "Alice",
            "scheduled_start_at": future_iso,
            "duration_minutes": 30,
        },
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert sched.status_code == 201, sched.text
    sched_code = sched.json()["meeting"]["meeting_code"]

    # Simulate a second device logging in as Alice (fresh session cookie, no workspace key).
    alice_device2_cookies, _ = _login_user(client, "alice-owner@example.com")
    _set_cookies(client, alice_device2_cookies)

    listed = client.get("/api/v1/meetings")
    assert listed.status_code == 200, listed.text
    upcoming_codes = {m["meeting_code"] for m in listed.json()["upcoming"]}
    recent_codes = {m["meeting_code"] for m in listed.json()["recent"]}
    assert sched_code in upcoming_codes
    assert inst_code in recent_codes


def test_account_owner_resumes_as_host_from_second_browser_and_guest_is_blocked(
    client: TestClient,
) -> None:
    alice_cookies, alice_csrf = _signup_user(client, "Alice", "alice-host@example.com")
    bob_cookies, bob_csrf = _signup_user(client, "Bob", "bob-other@example.com")

    # Alice schedules a meeting using her account (no workspace key).
    _set_cookies(client, alice_cookies)
    future_iso = (datetime.now(timezone.utc) + timedelta(minutes=20)).isoformat().replace("+00:00", "Z")
    sched = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Owner Resume Test",
            "host_display_name": "Alice",
            "scheduled_start_at": future_iso,
            "duration_minutes": 30,
        },
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert sched.status_code == 201, sched.text
    code = sched.json()["meeting"]["meeting_code"]

    # Guest lookup before start is blocked; owner lookup without X-Host-Secret is allowed.
    client.cookies.clear()
    guest_lookup = client.get(f"/api/v1/meetings/lookup?identifier={code}")
    assert guest_lookup.status_code == 200
    assert guest_lookup.json()["can_join"] is False
    assert guest_lookup.json()["join_blocked_reason"] == "MEETING_NOT_STARTED"

    _set_cookies(client, alice_cookies)
    owner_lookup = client.get(f"/api/v1/meetings/lookup?identifier={code}")
    assert owner_lookup.status_code == 200
    assert owner_lookup.json()["can_join"] is True

    # Alice joins from a second device WITHOUT X-Host-Secret and gets is_host=True.
    alice_ws = _ws_key()
    owner_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json=_join_payload("Alice Device 2"),
        headers={"X-Workspace-Key": alice_ws},
    )
    assert owner_join.status_code == 200, owner_join.text
    assert owner_join.json()["participant"]["is_host"] is True
    assert owner_join.json()["meeting"]["status"] == "active"

    # Guest joins the now-active meeting via invitation code.
    client.cookies.clear()
    guest_ws = _ws_key()
    guest_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json=_join_payload("Guest Charlie"),
        headers={"X-Workspace-Key": guest_ws},
    )
    assert guest_join.status_code == 200, guest_join.text
    assert guest_join.json()["participant"]["is_host"] is False
    guest_token = guest_join.json()["participant_token"]
    guest_id = guest_join.json()["participant"]["id"]

    # Guest cannot perform host actions.
    guest_mute_all = client.post(
        f"/api/v1/meetings/{code}/mute-all",
        headers={"Authorization": f"Bearer {guest_token}"},
    )
    assert guest_mute_all.status_code == 403

    # Bob (another signed-in account) cannot perform host actions on Alice's meeting.
    _set_cookies(client, bob_cookies)
    bob_mute_all = client.post(
        f"/api/v1/meetings/{code}/mute-all",
        headers={CSRF_HEADER_NAME: bob_csrf},
    )
    assert bob_mute_all.status_code == 403

    bob_end = client.post(
        f"/api/v1/meetings/{code}/end",
        headers={CSRF_HEADER_NAME: bob_csrf},
    )
    assert bob_end.status_code == 403

    # Alice (owner) can mute all via account cookie + CSRF (no X-Host-Secret, no participant Bearer).
    _set_cookies(client, alice_cookies)
    alice_mute_all = client.post(
        f"/api/v1/meetings/{code}/mute-all",
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert alice_mute_all.status_code == 200, alice_mute_all.text
    assert alice_mute_all.json()["muted_count"] == 1

    # Alice ends the meeting.
    alice_end = client.post(
        f"/api/v1/meetings/{code}/end",
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert alice_end.status_code == 200, alice_end.text
    assert alice_end.json()["status"] == "ended"
    assert guest_id

    # Bob cannot delete Alice's ended meeting.
    _set_cookies(client, bob_cookies)
    bob_del = client.delete(
        f"/api/v1/meetings/{code}/history",
        headers={CSRF_HEADER_NAME: bob_csrf},
    )
    assert bob_del.status_code == 403

    # Alice can delete her ended meeting.
    _set_cookies(client, alice_cookies)
    alice_del = client.delete(
        f"/api/v1/meetings/{code}/history",
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert alice_del.status_code == 200, alice_del.text
    assert alice_del.json()["status"] == "deleted"


def test_account_owner_cancel_and_other_account_forbidden(client: TestClient) -> None:
    alice_cookies, alice_csrf = _signup_user(client, "Alice", "alice-cancel@example.com")
    bob_cookies, bob_csrf = _signup_user(client, "Bob", "bob-cancel@example.com")

    _set_cookies(client, alice_cookies)
    future_iso = (datetime.now(timezone.utc) + timedelta(minutes=25)).isoformat().replace("+00:00", "Z")
    sched = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Cancel Test",
            "host_display_name": "Alice",
            "scheduled_start_at": future_iso,
            "duration_minutes": 30,
        },
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert sched.status_code == 201
    code = sched.json()["meeting"]["meeting_code"]

    _set_cookies(client, bob_cookies)
    bob_cancel = client.delete(
        f"/api/v1/meetings/{code}",
        headers={CSRF_HEADER_NAME: bob_csrf},
    )
    assert bob_cancel.status_code == 403

    _set_cookies(client, alice_cookies)
    alice_cancel = client.delete(
        f"/api/v1/meetings/{code}",
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert alice_cancel.status_code == 200
    assert alice_cancel.json()["status"] == "cancelled"


def test_removed_account_user_cannot_rejoin_with_new_session_and_workspace_key(
    client: TestClient,
) -> None:
    alice_cookies, alice_csrf = _signup_user(client, "Alice", "alice-rem@example.com")
    bob_cookies, _ = _signup_user(client, "Bob", "bob-rem@example.com")

    _set_cookies(client, alice_cookies)
    created = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Alice", "title": "Removal Enforcement"},
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert created.status_code == 201
    code = created.json()["meeting"]["meeting_code"]

    # Bob joins as a signed-in participant.
    _set_cookies(client, bob_cookies)
    bob_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json=_join_payload("Bob"),
        headers={"X-Workspace-Key": _ws_key()},
    )
    assert bob_join.status_code == 200
    bob_id = bob_join.json()["participant"]["id"]

    # Alice removes Bob.
    _set_cookies(client, alice_cookies)
    removed = client.post(
        f"/api/v1/meetings/{code}/participants/{bob_id}/remove",
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert removed.status_code == 200

    # Bob tries to rejoin with a brand-new client_session_id AND brand-new X-Workspace-Key.
    _set_cookies(client, bob_cookies)
    rejoin = client.post(
        f"/api/v1/meetings/{code}/join",
        json=_join_payload("Bob Again"),
        headers={"X-Workspace-Key": _ws_key()},
    )
    assert rejoin.status_code == 403
    assert rejoin.json()["detail"]["code"] == "PARTICIPANT_REMOVED"


def test_claim_workspace_transfers_atomically_rotates_secret_and_is_idempotent(
    client: TestClient, db_session: Session
) -> None:
    guest_ws = _ws_key()
    other_ws = _ws_key()

    # Guest creates an active meeting with a host participant inside.
    client.cookies.clear()
    g_meeting = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Guest Host", "title": "Guest Active Meeting"},
        headers={"X-Workspace-Key": guest_ws},
    )
    assert g_meeting.status_code == 201
    g_code = g_meeting.json()["meeting"]["meeting_code"]
    old_host_secret = g_meeting.json()["host_secret"]

    # Guest host joins the meeting so there is an active participant.
    g_host_join = client.post(
        f"/api/v1/meetings/{g_code}/join",
        json=_join_payload("Guest Host"),
        headers={"X-Workspace-Key": guest_ws, "X-Host-Secret": old_host_secret},
    )
    assert g_host_join.status_code == 200
    assert g_host_join.json()["participant"]["is_host"] is True
    active_host_participant_id = g_host_join.json()["participant"]["id"]

    # Another workspace creates a meeting that must NOT be claimed.
    other_meeting = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Other", "title": "Other WS Meeting"},
        headers={"X-Workspace-Key": other_ws},
    )
    assert other_meeting.status_code == 201
    other_code = other_meeting.json()["meeting"]["meeting_code"]

    # Unauthenticated claim fails.
    unauth = client.post(
        "/api/v1/auth/claim-workspace",
        json={"confirm": True},
        headers={"X-Workspace-Key": guest_ws},
    )
    assert unauth.status_code == 401

    # Sign up Alice and test missing CSRF / confirm=false / missing workspace key.
    alice_cookies, alice_csrf = _signup_user(client, "Alice", "alice-claim@example.com")
    _set_cookies(client, alice_cookies)

    no_csrf = client.post(
        "/api/v1/auth/claim-workspace",
        json={"confirm": True},
        headers={"X-Workspace-Key": guest_ws},
    )
    assert no_csrf.status_code == 403

    not_confirmed = client.post(
        "/api/v1/auth/claim-workspace",
        json={"confirm": False},
        headers={CSRF_HEADER_NAME: alice_csrf, "X-Workspace-Key": guest_ws},
    )
    assert not_confirmed.status_code == 400
    assert not_confirmed.json()["detail"]["code"] == "CONFIRMATION_REQUIRED"

    no_ws = client.post(
        "/api/v1/auth/claim-workspace",
        json={"confirm": True},
        headers={CSRF_HEADER_NAME: alice_csrf, "X-Workspace-Key": ""},
    )
    assert no_ws.status_code == 401

    # Valid claim transfers only guest_ws meetings.
    claimed = client.post(
        "/api/v1/auth/claim-workspace",
        json={"confirm": True},
        headers={CSRF_HEADER_NAME: alice_csrf, "X-Workspace-Key": guest_ws},
    )
    assert claimed.status_code == 200, claimed.text
    assert claimed.json()["claimed_count"] == 1

    # Repeated claim is idempotent and returns 0.
    claimed_again = client.post(
        "/api/v1/auth/claim-workspace",
        json={"confirm": True},
        headers={CSRF_HEADER_NAME: alice_csrf, "X-Workspace-Key": guest_ws},
    )
    assert claimed_again.status_code == 200
    assert claimed_again.json()["claimed_count"] == 0

    # Verify DB state: owner_user_id set, owner_workspace_hash cleared, active participant intact.
    db_session.expire_all()
    m_row = db_session.scalar(select(Meeting).where(Meeting.meeting_code == g_code))
    assert m_row is not None
    assert m_row.owner_user_id is not None
    assert m_row.owner_workspace_hash is None

    p_row = db_session.get(Participant, active_host_participant_id)
    assert p_row is not None
    assert p_row.status == "joined"

    other_row = db_session.scalar(select(Meeting).where(Meeting.meeting_code == other_code))
    assert other_row is not None
    assert other_row.owner_user_id is None

    # Old guest host_secret must no longer grant host privileges.
    client.cookies.clear()
    old_secret_try = client.post(
        f"/api/v1/meetings/{g_code}/mute-all",
        headers={"X-Host-Secret": old_host_secret},
    )
    assert old_secret_try.status_code == 403

    # Alice (new account owner) CAN perform host actions and sees the meeting in her list.
    _set_cookies(client, alice_cookies)
    owner_list = client.get("/api/v1/meetings")
    assert owner_list.status_code == 200
    recent_codes = {m["meeting_code"] for m in owner_list.json()["recent"]}
    assert g_code in recent_codes
    assert other_code not in recent_codes

    owner_mute = client.post(
        f"/api/v1/meetings/{g_code}/mute-all",
        headers={CSRF_HEADER_NAME: alice_csrf},
    )
    assert owner_mute.status_code == 200
