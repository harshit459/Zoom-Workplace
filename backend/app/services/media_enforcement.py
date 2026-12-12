"""Decide whether a LiveKit room/participant event violates the meeting's server-side state.

LiveKit validates participant JWTs only by signature and expiry, so a token issued before a
participant was removed (or before the meeting ended) stays cryptographically valid until it
expires. The signed LiveKit webhook calls into this module so that the media layer follows the
same lifecycle as the REST/WebSocket layer:

- Rooms for meetings that do not exist or are not ``active`` are deleted.
- Participants that are unknown to the meeting or were ``removed`` by the host are evicted.

Participants with status ``left`` are intentionally *not* evicted here: ``left`` is reversible
(page refresh, reconnect) and evicting by identity could race with a legitimate rejoin.
Explicit leaves are already removed from LiveKit by the WebSocket ``leave_meeting`` handler.
"""

from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.meeting import Meeting
from app.models.participant import Participant
from app.services.meeting_service import evaluate_meeting_lifecycle

EnforcementAction = Literal["none", "delete_room", "remove_participant"]

ROOM_EVENTS = {"room_started"}
PARTICIPANT_EVENTS = {"participant_joined", "track_published"}


def _looks_like_meeting_code(room_name: str) -> bool:
    return len(room_name) == 10 and room_name.isdigit()


def decide_enforcement_action(
    db: Session,
    event_type: str,
    room_name: str,
    participant_identity: str | None,
) -> EnforcementAction:
    """Return the corrective action required for a LiveKit event (pure DB read + lifecycle eval)."""
    if event_type not in ROOM_EVENTS and event_type not in PARTICIPANT_EVENTS:
        return "none"
    if not room_name:
        return "none"

    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == room_name))
    if meeting is None:
        # Only police rooms that follow this app's naming scheme.
        return "delete_room" if _looks_like_meeting_code(room_name) else "none"

    if evaluate_meeting_lifecycle(db, meeting):
        db.commit()

    if meeting.status != "active":
        return "delete_room"

    if event_type in ROOM_EVENTS:
        return "none"

    if not participant_identity:
        return "none"

    participant = db.scalar(
        select(Participant).where(
            Participant.id == participant_identity,
            Participant.meeting_id == meeting.id,
        )
    )
    if participant is None or participant.status == "removed":
        return "remove_participant"
    return "none"
