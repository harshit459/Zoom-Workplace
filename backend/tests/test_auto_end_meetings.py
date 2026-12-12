"""Tests for automatic ending of active meetings after the default 30-minute limit."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.meeting import Meeting
from app.models.participant import Participant
from app.services.meeting_service import end_expired_active_meetings

WS_HEADERS = {"X-Workspace-Key": "ws-test-auto-end-0001"}


def _create_and_join(client: TestClient) -> tuple[str, str]:
    res = client.post(
        "/api/v1/meetings",
        headers=WS_HEADERS,
        json={"host_display_name": "Host", "title": "Timed Meeting"},
    )
    assert res.status_code == 201
    code = res.json()["meeting"]["meeting_code"]
    host_secret = res.json()["host_secret"]
    join_res = client.post(
        f"/api/v1/meetings/{code}/join",
        headers={**WS_HEADERS, "X-Host-Secret": host_secret},
        json={"display_name": "Host", "client_session_id": "sess-auto-end-host-1"},
    )
    assert join_res.status_code == 200
    return code, join_res.json()["participant"]["id"]


def test_active_meeting_stays_active_before_30_minutes(
    client: TestClient, db_session: Session
) -> None:
    code, pid = _create_and_join(client)
    meeting = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert meeting is not None
    check_time = datetime.now(timezone.utc) + timedelta(minutes=29)

    ended = end_expired_active_meetings(db_session, max_active_minutes=30, now=check_time)
    assert ended == []

    db_session.refresh(meeting)
    participant = db_session.get(Participant, pid)
    assert meeting.status == "active"
    assert participant is not None
    assert participant.status == "joined"


def test_active_meeting_auto_ends_after_30_minutes(
    client: TestClient, db_session: Session
) -> None:
    code, pid = _create_and_join(client)
    meeting = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert meeting is not None
    check_time = datetime.now(timezone.utc) + timedelta(minutes=31)

    ended = end_expired_active_meetings(db_session, max_active_minutes=30, now=check_time)
    assert ended == [code]

    db_session.refresh(meeting)
    participant = db_session.get(Participant, pid)
    assert meeting.status == "ended"
    assert meeting.ended_at is not None
    assert participant is not None
    assert participant.status == "left"
    assert participant.participant_token_hash is None


def test_auto_end_can_be_disabled_with_zero(
    client: TestClient, db_session: Session
) -> None:
    code, _ = _create_and_join(client)
    meeting = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert meeting is not None
    check_time = datetime.now(timezone.utc) + timedelta(hours=3)

    ended = end_expired_active_meetings(db_session, max_active_minutes=0, now=check_time)
    assert ended == []

    db_session.refresh(meeting)
    assert meeting.status == "active"
