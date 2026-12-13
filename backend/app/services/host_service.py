"""Host authorization and privileged meeting control services."""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.meeting import Meeting, utc_now
from app.models.participant import Participant
from app.schemas.meeting import (
    MeetingSettingsResponse,
    ParticipantPublic,
    UpdateMeetingSettingsRequest,
)
from app.services.errors import ApiError
from app.services.meeting_service import (
    evaluate_meeting_lifecycle,
    hash_secret,
    normalize_meeting_code,
    verify_secret,
)


@dataclass
class HostAuthContext:
    """Verified host identity for a privileged meeting operation."""

    meeting: Meeting
    host_display_name: str


def _extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
        return parts[1].strip()
    return None


def authorize_host(
    db: Session,
    meeting_code: str,
    authorization: str | None,
    host_secret: str | None,
    settings: Settings,
    user_id: str | None = None,
) -> HostAuthContext:
    """Verify host authority via account ownership, X-Host-Secret, or Bearer participant_token."""
    normalized_code = normalize_meeting_code(meeting_code)
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID.")

    if evaluate_meeting_lifecycle(db, meeting):
        db.commit()

    if meeting.status in ("ended", "expired", "cancelled"):
        raise ApiError(
            410,
            f"MEETING_{meeting.status.upper()}",
            f"This meeting is {meeting.status}.",
        )

    if meeting.status != "active":
        raise ApiError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Room host controls require an active meeting (current status: '{meeting.status}').",
        )

    # 1. Try authenticated account ownership
    if user_id and meeting.owner_user_id and meeting.owner_user_id == user_id:
        return HostAuthContext(meeting=meeting, host_display_name=meeting.host_display_name)

    # 2. Try X-Host-Secret
    if verify_secret(host_secret, meeting.host_secret_hash, pepper=settings.host_auth_pepper):
        return HostAuthContext(meeting=meeting, host_display_name=meeting.host_display_name)

    # 3. Try Bearer participant_token verified against DB state
    bearer_token = _extract_bearer_token(authorization)
    if bearer_token:
        token_hash = hash_secret(bearer_token, pepper=settings.host_auth_pepper)
        participant = db.scalar(
            select(Participant).where(
                Participant.meeting_id == meeting.id,
                Participant.participant_token_hash == token_hash,
                Participant.status == "joined",
            )
        )
        if participant and participant.is_host:
            return HostAuthContext(meeting=meeting, host_display_name=participant.display_name)

    raise ApiError(
        403,
        "FORBIDDEN_HOST_ACTION",
        "Valid host credentials are required for this action.",
    )


def mute_all_participants(
    db: Session,
    meeting: Meeting,
) -> tuple[int, list[ParticipantPublic]]:
    """Mute all non-host joined participants in the meeting."""
    now = utc_now()
    targets = db.scalars(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.status == "joined",
            Participant.is_host.is_(False),
        )
    ).all()

    for participant in targets:
        participant.is_muted = True
        participant.last_seen_at = now

    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    for p in targets:
        db.refresh(p)

    return len(targets), [ParticipantPublic.model_validate(p) for p in targets]


def mute_single_participant(
    db: Session,
    meeting: Meeting,
    participant_id: str,
) -> ParticipantPublic:
    """Mute a specific joined participant in the meeting."""
    target = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.id == participant_id,
            Participant.status == "joined",
        )
    )
    if not target:
        raise ApiError(404, "PARTICIPANT_NOT_FOUND", "Active participant not found in this meeting.")

    now = utc_now()
    target.is_muted = True
    target.last_seen_at = now
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(target)
    return ParticipantPublic.model_validate(target)


def remove_single_participant(
    db: Session,
    meeting: Meeting,
    participant_id: str,
) -> Participant:
    """Remove a participant, invalidate their token hash, and block same-session rejoin."""
    target = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.id == participant_id,
        )
    )
    if not target or target.status == "removed":
        raise ApiError(404, "PARTICIPANT_NOT_FOUND", "Participant not found in this meeting.")

    if target.is_host:
        raise ApiError(409, "INVALID_STATE_TRANSITION", "Host cannot remove themselves.")

    now = utc_now()
    target.status = "removed"
    target.left_at = now
    target.participant_token_hash = None
    target.disconnected_at = None
    target.last_seen_at = now
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(target)
    return target


def end_active_meeting(
    db: Session,
    meeting: Meeting,
) -> datetime:
    """End a meeting for all participants and mark joined participants as left."""
    now = utc_now()
    remaining = db.scalars(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.status != "removed",
        )
    ).all()

    for participant in remaining:
        if participant.status == "joined":
            participant.status = "left"
            participant.left_at = now
            participant.last_seen_at = now
        # The meeting is over: no session credential or reconnect grace survives it.
        participant.participant_token_hash = None
        participant.disconnected_at = None

    meeting.status = "ended"
    meeting.ended_at = now
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    return now


def update_meeting_settings(
    db: Session,
    meeting: Meeting,
    payload: UpdateMeetingSettingsRequest,
) -> MeetingSettingsResponse:
    """Update host-configured security and participant permission policies."""
    now = utc_now()
    for field in (
        "is_locked",
        "waiting_room_enabled",
        "chat_permission",
        "allow_screen_share",
        "allow_reactions",
        "allow_unmute",
        "allow_video",
        "allow_rename",
    ):
        value = getattr(payload, field)
        if value is not None:
            setattr(meeting, field, value)

    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(meeting)
    return MeetingSettingsResponse.model_validate(meeting)


def admit_waiting_participant(
    db: Session,
    meeting: Meeting,
    participant_id: str,
) -> ParticipantPublic:
    """Admit a participant from the waiting room into the active meeting."""
    target = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.id == participant_id,
            Participant.status == "waiting",
        )
    )
    if not target:
        raise ApiError(
            404,
            "PARTICIPANT_NOT_FOUND",
            "Waiting participant not found in this meeting.",
        )

    now = utc_now()
    target.status = "joined"
    target.joined_at = now
    target.last_seen_at = now
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(target)
    return ParticipantPublic.model_validate(target)


def lower_participant_hand(
    db: Session,
    meeting: Meeting,
    participant_id: str,
) -> ParticipantPublic:
    """Lower a joined participant's raised hand (host-only)."""
    target = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.id == participant_id,
            Participant.status == "joined",
        )
    )
    if not target:
        raise ApiError(404, "PARTICIPANT_NOT_FOUND", "Active participant not found in this meeting.")

    now = utc_now()
    target.hand_raised = False
    target.last_seen_at = now
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(target)
    return ParticipantPublic.model_validate(target)


def lower_all_hands(
    db: Session,
    meeting: Meeting,
) -> list[ParticipantPublic]:
    """Lower all raised hands in the meeting (host-only)."""
    now = utc_now()
    targets = db.scalars(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.status == "joined",
            Participant.hand_raised.is_(True),
        )
    ).all()
    for p in targets:
        p.hand_raised = False
        p.last_seen_at = now
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    for p in targets:
        db.refresh(p)
    return [ParticipantPublic.model_validate(p) for p in targets]
