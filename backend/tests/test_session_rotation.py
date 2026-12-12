"""Issue 1: idempotent rejoin-token rotation, initial join secret, production secret validation."""

from datetime import timedelta
import threading
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from pydantic import ValidationError

from app.config import Settings
from app.models.participant import Participant
from app.schemas.meeting import JoinMeetingRequest
from app.services import meeting_service
from app.services.errors import ApiError

WS_KEY = "test-workspace-key-default-0001"
ATTEMPT_A = "attempt-aaaaaaaaaaaaaaaa"
ATTEMPT_B = "attempt-bbbbbbbbbbbbbbbb"
INITIAL_SECRET = "initial-secret-" + "s" * 40


def _meeting(client: TestClient) -> tuple[str, str]:
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    return created["meeting"]["meeting_code"], created["host_secret"]


def _join(client: TestClient, code: str, session_id: str, **extra: Any):
    body = {"display_name": "Guest", "client_session_id": session_id, **extra}
    headers = extra.pop("headers", None) if "headers" in extra else None
    body.pop("headers", None)
    return client.post(f"/api/v1/meetings/{code}/join", json=body, headers=headers)


def _row(db: Session, participant_id: str) -> Participant:
    db.expire_all()
    row = db.scalar(select(Participant).where(Participant.id == participant_id))
    assert row is not None
    return row


class _WriteCounter:
    """Counts INSERT/UPDATE statements issued on an engine while active."""

    def __init__(self, engine) -> None:
        self.engine = engine
        self.writes = 0

    def _listener(self, _conn, _cursor, statement, *_args) -> None:
        if statement.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")):
            self.writes += 1

    def __enter__(self) -> "_WriteCounter":
        event.listen(self.engine, "before_cursor_execute", self._listener)
        return self

    def __exit__(self, *_exc: Any) -> None:
        event.remove(self.engine, "before_cursor_execute", self._listener)


# ---------------------------------------------------------------------------
# Rotation and replay
# ---------------------------------------------------------------------------


def test_every_rejoin_rotates_and_the_previous_token_is_dead(client: TestClient, db_session: Session) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-rot-000001").json()
    x = first["rejoin_token"]

    second = _join(client, code, "sess-rot-000001", rejoin_token=x, join_attempt_id=ATTEMPT_A)
    assert second.status_code == 200
    y = second.json()["rejoin_token"]
    assert y != x
    assert _row(db_session, first["participant"]["id"]).session_generation == 2

    # Old token with a new attempt: rejected; the newest token still works.
    assert _join(client, code, "sess-rot-000001", rejoin_token=x, join_attempt_id=ATTEMPT_B).status_code == 409
    third = _join(client, code, "sess-rot-000001", rejoin_token=y)
    assert third.status_code == 200
    assert _row(db_session, first["participant"]["id"]).session_generation == 3


def test_identical_retry_returns_identical_result_without_writing(
    client: TestClient, test_app: FastAPI, db_session: Session
) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-rep-000001").json()
    x = first["rejoin_token"]
    rotated = _join(client, code, "sess-rep-000001", rejoin_token=x, join_attempt_id=ATTEMPT_A).json()
    before = _row(db_session, first["participant"]["id"])
    snapshot = (before.session_generation, before.rejoin_token_hash, before.participant_token_hash,
                before.session_issued_at)

    with _WriteCounter(test_app.state.engine) as counter:
        replay = _join(client, code, "sess-rep-000001", rejoin_token=x, join_attempt_id=ATTEMPT_A)
    assert replay.status_code == 200
    assert counter.writes == 0
    assert replay.json()["rejoin_token"] == rotated["rejoin_token"]
    assert replay.json()["participant_token"] == rotated["participant_token"]
    after = _row(db_session, first["participant"]["id"])
    assert (after.session_generation, after.rejoin_token_hash, after.participant_token_hash,
            after.session_issued_at) == snapshot


def test_retry_after_rotation_does_not_invalidate_the_first_result(client: TestClient) -> None:
    """Request A rotates X->Y; a retry B of the same attempt must return Y, not rotate to Z."""
    code, _ = _meeting(client)
    first = _join(client, code, "sess-ab-0000001").json()
    x = first["rejoin_token"]
    a = _join(client, code, "sess-ab-0000001", rejoin_token=x, join_attempt_id=ATTEMPT_A).json()
    b = _join(client, code, "sess-ab-0000001", rejoin_token=x, join_attempt_id=ATTEMPT_A).json()
    assert b["rejoin_token"] == a["rejoin_token"]
    # A's result is still the live credential.
    assert _join(client, code, "sess-ab-0000001", rejoin_token=a["rejoin_token"]).status_code == 200


def test_replay_rejected_outside_window_or_after_state_change(client: TestClient, db_session: Session) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-win-000001").json()
    x = first["rejoin_token"]
    a = _join(client, code, "sess-win-000001", rejoin_token=x, join_attempt_id=ATTEMPT_A).json()

    row = _row(db_session, first["participant"]["id"])
    row.session_issued_at = row.session_issued_at - timedelta(seconds=61)
    db_session.commit()
    assert _join(client, code, "sess-win-000001", rejoin_token=x, join_attempt_id=ATTEMPT_A).status_code == 409

    # Within the window but after another rotation: the earlier attempt can no longer be replayed.
    y = a["rejoin_token"]
    _join(client, code, "sess-win-000001", rejoin_token=y, join_attempt_id=ATTEMPT_B)
    assert _join(client, code, "sess-win-000001", rejoin_token=y, join_attempt_id=ATTEMPT_A).status_code == 409


def test_replay_rejected_after_intentional_leave(client: TestClient, db_session: Session) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-lv-0000001", join_attempt_id=ATTEMPT_A, initial_join_secret=INITIAL_SECRET).json()
    row = _row(db_session, first["participant"]["id"])
    row.status = "left"
    row.participant_token_hash = None
    db_session.commit()
    retry = _join(client, code, "sess-lv-0000001", join_attempt_id=ATTEMPT_A, initial_join_secret=INITIAL_SECRET)
    assert retry.status_code == 409


def test_lost_first_join_response_is_recoverable_with_initial_secret(client: TestClient) -> None:
    code, _ = _meeting(client)
    a = _join(client, code, "sess-first-0001", join_attempt_id=ATTEMPT_A, initial_join_secret=INITIAL_SECRET)
    b = _join(client, code, "sess-first-0001", join_attempt_id=ATTEMPT_A, initial_join_secret=INITIAL_SECRET)
    assert a.status_code == b.status_code == 200
    assert a.json()["rejoin_token"] == b.json()["rejoin_token"]
    assert a.json()["participant"]["id"] == b.json()["participant"]["id"]
    assert len(b.json()["participants"]) == 1

    # Same initial secret, different attempt (e.g. a cloned tab): conflict, not a takeover.
    c = _join(client, code, "sess-first-0001", join_attempt_id=ATTEMPT_B, initial_join_secret=INITIAL_SECRET)
    assert c.status_code == 409
    # The client_session_id alone is never proof.
    d = _join(client, code, "sess-first-0001", join_attempt_id=ATTEMPT_A, initial_join_secret="o" * 40)
    assert d.status_code == 409


def test_first_join_requires_initial_secret_and_attempt_id(client: TestClient) -> None:
    code, _ = _meeting(client)
    no_secret = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "G", "client_session_id": "sess-nosec-001", "join_attempt_id": ATTEMPT_A,
              "initial_join_secret": None},
    )
    assert no_secret.status_code == 400
    assert no_secret.json()["detail"]["code"] == "INITIAL_JOIN_SECRET_REQUIRED"
    bad_attempt = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "G", "client_session_id": "sess-nosec-002", "join_attempt_id": "short"},
    )
    assert bad_attempt.status_code == 400


def test_host_secret_reclaim_is_idempotent_for_the_same_attempt(client: TestClient) -> None:
    code, host_secret = _meeting(client)
    headers = {"X-Host-Secret": host_secret}
    _join(client, code, "sess-host-r0001", headers=headers)
    a = _join(client, code, "sess-host-r0001", headers=headers, join_attempt_id=ATTEMPT_A)
    b = _join(client, code, "sess-host-r0001", headers=headers, join_attempt_id=ATTEMPT_A)
    assert a.status_code == b.status_code == 200
    assert a.json()["rejoin_token"] == b.json()["rejoin_token"]
    assert b.json()["participant"]["is_host"] is True


def test_only_hashes_are_stored(client: TestClient, db_session: Session) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-hash-00001", join_attempt_id=ATTEMPT_A, initial_join_secret=INITIAL_SECRET).json()
    row = _row(db_session, first["participant"]["id"])
    stored = " ".join(str(v) for v in row.__dict__.values())
    for plaintext in (first["rejoin_token"], first["participant_token"], INITIAL_SECRET, ATTEMPT_A):
        assert plaintext not in stored


def test_database_busy_maps_to_retryable_503(client: TestClient, monkeypatch) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-busy-00001").json()
    real_execute = Session.execute

    def _busy(self, statement, *args, **kwargs):
        if getattr(statement, "is_update", False):
            raise OperationalError("UPDATE participants", {}, Exception("database is locked"))
        return real_execute(self, statement, *args, **kwargs)

    monkeypatch.setattr(Session, "execute", _busy)
    res = _join(client, code, "sess-busy-00001", rejoin_token=first["rejoin_token"])
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "SERVICE_BUSY"


# ---------------------------------------------------------------------------
# Real concurrency against SQLite: two threads, two sessions, same generation
# ---------------------------------------------------------------------------


def _race(test_app: FastAPI, settings: Settings, code: str, payloads: list[JoinMeetingRequest], monkeypatch):
    barrier = threading.Barrier(len(payloads), timeout=10)
    calls = {"n": 0}
    lock = threading.Lock()
    real_derive = meeting_service.derive_join_credentials

    def _synchronized_derive(*args: Any, **kwargs: Any):
        with lock:
            calls["n"] += 1
            first_round = calls["n"] <= len(payloads)
        if first_round:
            barrier.wait()  # both requests have read the same generation before either writes
        return real_derive(*args, **kwargs)

    monkeypatch.setattr(meeting_service, "derive_join_credentials", _synchronized_derive)
    results: list[Any] = [None] * len(payloads)

    def _worker(i: int) -> None:
        with test_app.state.session_local() as db:
            try:
                results[i] = meeting_service.join_meeting(db, code, payloads[i], None, settings, WS_KEY)
            except ApiError as exc:
                results[i] = exc

    threads = [threading.Thread(target=_worker, args=(i,)) for i in range(len(payloads))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)
    return results


def test_concurrent_takeover_with_different_attempts_has_exactly_one_winner(
    client: TestClient, test_app: FastAPI, test_settings: Settings, db_session: Session, monkeypatch
) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-race-00001").json()
    x = first["rejoin_token"]
    payloads = [
        JoinMeetingRequest(display_name="G", client_session_id="sess-race-00001", rejoin_token=x,
                           join_attempt_id=attempt)
        for attempt in (ATTEMPT_A, ATTEMPT_B)
    ]
    results = _race(test_app, test_settings, code, payloads, monkeypatch)
    winners = [r for r in results if not isinstance(r, ApiError)]
    losers = [r for r in results if isinstance(r, ApiError)]
    assert len(winners) == 1 and len(losers) == 1
    assert losers[0].status_code == 409
    assert _row(db_session, first["participant"]["id"]).session_generation == 2


def test_concurrent_identical_retries_both_get_the_same_result(
    client: TestClient, test_app: FastAPI, test_settings: Settings, db_session: Session, monkeypatch
) -> None:
    code, _ = _meeting(client)
    first = _join(client, code, "sess-race-00002").json()
    x = first["rejoin_token"]
    payload = JoinMeetingRequest(display_name="G", client_session_id="sess-race-00002", rejoin_token=x,
                                 join_attempt_id=ATTEMPT_A)
    results = _race(test_app, test_settings, code, [payload, payload], monkeypatch)
    assert all(not isinstance(r, ApiError) for r in results), results
    assert results[0].rejoin_token == results[1].rejoin_token
    assert results[0].participant_token == results[1].participant_token
    assert _row(db_session, first["participant"]["id"]).session_generation == 2


def test_concurrent_first_joins_same_attempt_converge_different_attempt_conflicts(
    client: TestClient, test_app: FastAPI, test_settings: Settings, monkeypatch
) -> None:
    code, _ = _meeting(client)
    same = JoinMeetingRequest(display_name="G", client_session_id="sess-race-first", join_attempt_id=ATTEMPT_A,
                              initial_join_secret=INITIAL_SECRET)
    results = _race(test_app, test_settings, code, [same, same], monkeypatch)
    assert all(not isinstance(r, ApiError) for r in results), results
    assert results[0].participant.id == results[1].participant.id
    assert results[0].rejoin_token == results[1].rejoin_token

    other = [
        JoinMeetingRequest(display_name="G", client_session_id="sess-race-first2", join_attempt_id=attempt,
                           initial_join_secret=INITIAL_SECRET)
        for attempt in (ATTEMPT_A, ATTEMPT_B)
    ]
    results = _race(test_app, test_settings, code, other, monkeypatch)
    assert sum(isinstance(r, ApiError) for r in results) == 1


# ---------------------------------------------------------------------------
# Production secret validation
# ---------------------------------------------------------------------------

STRONG = "Zq8!vR2#mK9$wL4%tN7^pX1&cB6*hJ3@"


@pytest.mark.parametrize(
    "secret",
    ["", "short-secret", "a" * 40, "this-is-my-changeme-secret-value-123456", "abababababababababababababababab12"],
)
def test_production_rejects_missing_or_weak_session_secret(secret: str) -> None:
    # Pydantic surfaces InsecureConfigurationError as a ValidationError: startup fails either way.
    with pytest.raises(ValidationError, match="SESSION_TOKEN_SECRET"):
        Settings(app_env="production", session_token_secret=secret)


def test_production_rejects_secret_reused_from_another_setting() -> None:
    with pytest.raises(ValidationError, match="must not reuse"):
        Settings(app_env="production", session_token_secret=STRONG, livekit_api_secret=STRONG)


def test_production_accepts_strong_secret_and_fingerprint_is_stable() -> None:
    a = Settings(app_env="production", session_token_secret=STRONG)
    b = Settings(app_env="production", session_token_secret=STRONG)
    assert a.session_secret_fingerprint == b.session_secret_fingerprint
    assert STRONG not in a.session_secret_fingerprint


def test_development_uses_a_temporary_random_secret() -> None:
    a = Settings(app_env="development", session_token_secret="")
    b = Settings(app_env="development", session_token_secret="")
    assert len(a.session_token_secret) >= 32
    assert a.session_token_secret != b.session_token_secret
