"""Media (LiveKit) authorization policy shared by the signed webhook and the reconciliation sweep.

LiveKit validates participant JWTs only by signature and expiry, and refreshes tokens for
connected participants, so the backend must decide on its own whether a media connection is still
authorized. Every LiveKit token is issued for identity ``"<participant_id>:<generation>"`` where
``generation`` is the participant's ``session_generation`` at issue time (see meeting_service).

A connection is authorized only if ALL of these hold:

1. The room is a VeloMeet meeting (room name == a meeting_code in our DB) and it is ``active``.
2. The participant exists in that meeting and is not ``removed``.
3. The identity's generation equals the participant's current ``session_generation``. Any REST
   (re)join increments the generation, so tokens issued earlier are never valid again.
4. Either the realtime WebSocket is connected (``status == 'joined'`` and ``disconnected_at`` is
   NULL), or the connection is inside the reconnect grace period
   (``disconnected_at`` set and ``now - disconnected_at <= media_reconnect_grace_seconds``).

``left`` with ``disconnected_at`` NULL means an intentional departure: media is revoked at once.
Authorization is only ever *granted* by REST join; this module and its callers never write
authorization state, so an old LiveKit token cannot restore access on its own.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.meeting import Meeting, utc_now
from app.models.participant import Participant
from app.services.livekit_service import parse_livekit_identity
from app.services.meeting_service import as_utc, evaluate_meeting_lifecycle

EnforcementAction = Literal["none", "delete_room", "remove_participant"]

ROOM_EVENTS = {"room_started"}
PARTICIPANT_EVENTS = {"participant_joined", "track_published"}


@dataclass(frozen=True)
class ParticipantMediaState:
    """Snapshot of the fields the media policy needs (safe to use outside a DB session)."""

    status: str
    session_generation: int
    disconnected_at: datetime | None

    @classmethod
    def of(cls, participant: Participant) -> "ParticipantMediaState":
        return cls(participant.status, participant.session_generation, participant.disconnected_at)


def is_media_authorized(
    state: ParticipantMediaState | None,
    identity_generation: int | None,
    now: datetime,
    grace_seconds: int,
) -> bool:
    """Apply rules 2-4 above to one LiveKit identity (rule 1 is checked per room by callers)."""
    if state is None or state.status == "removed":
        return False
    if identity_generation is None or identity_generation != state.session_generation:
        return False
    disconnected = as_utc(state.disconnected_at)
    if disconnected is None:
        return state.status == "joined"
    return now - disconnected <= timedelta(seconds=max(0, grace_seconds))


def find_owned_meeting(db: Session, room_name: str) -> Meeting | None:
    """Return the meeting owning a LiveKit room, or None for rooms VeloMeet does not own."""
    if not room_name:
        return None
    return db.scalar(select(Meeting).where(Meeting.meeting_code == room_name))


def decide_enforcement_action(
    db: Session,
    event_type: str,
    room_name: str,
    participant_identity: str | None,
    settings: Settings,
    now: datetime | None = None,
) -> EnforcementAction:
    """Return the corrective action required for a LiveKit webhook event (read-only policy)."""
    if event_type not in ROOM_EVENTS and event_type not in PARTICIPANT_EVENTS:
        return "none"

    meeting = find_owned_meeting(db, room_name)
    if meeting is None:
        # Never touch rooms that do not belong to a VeloMeet meeting.
        return "none"

    current = now or utc_now()
    if evaluate_meeting_lifecycle(db, meeting, now=current):
        db.commit()

    if meeting.status != "active":
        return "delete_room"

    if event_type in ROOM_EVENTS or not participant_identity:
        return "none"

    participant_id, generation = parse_livekit_identity(participant_identity)
    participant = db.scalar(
        select(Participant).where(
            Participant.id == participant_id,
            Participant.meeting_id == meeting.id,
        )
    )
    state = ParticipantMediaState.of(participant) if participant else None
    if is_media_authorized(state, generation, current, settings.media_reconnect_grace_seconds):
        return "none"
    return "remove_participant"
