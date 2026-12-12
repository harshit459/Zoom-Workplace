"""Business logic for meeting creation, scheduling, lifecycle, lookup, joining, and cancellation."""

from collections.abc import Callable
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.meeting import Meeting, utc_now
from app.models.participant import Participant
from app.schemas.meeting import (
    CancelMeetingResponse,
    CreateInstantMeetingRequest,
    JoinMeetingRequest,
    JoinMeetingResponse,
    LiveKitJoinInfo,
    MeetingLookupResponse,
    MeetingSummary,
    ParticipantPublic,
    ScheduleMeetingRequest,
)
from app.services.errors import ApiError
from app.services.livekit_service import build_livekit_join_info

SCHEDULED_GRACE_MINUTES = 60
IDLE_EXPIRATION_HOURS = 24
SCHEDULE_SKEW_TOLERANCE_MINUTES = 2


def as_utc(dt: datetime | None) -> datetime | None:
    """Normalize naive SQLite datetimes to timezone-aware UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def hash_secret(secret: str, pepper: str = "") -> str:
    """Compute SHA-256 hex digest of a secret with optional server pepper."""
    material = f"{pepper}{secret}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()


def verify_secret(secret: str | None, expected_hash: str | None, pepper: str = "") -> bool:
    """Constant-time verification of a secret against its stored SHA-256 hash."""
    if not secret or not expected_hash:
        return False
    candidate = hash_secret(secret, pepper=pepper)
    return hmac.compare_digest(candidate, expected_hash)


def normalize_meeting_code(raw: str) -> str:
    """Strip spaces and hyphens from a user-supplied meeting code."""
    return raw.strip().replace("-", "").replace(" ", "")


def generate_unique_meeting_code(db: Session) -> str:
    """Generate a unique 10-digit numeric meeting code."""
    for _ in range(10):
        code = str(secrets.randbelow(9_000_000_000) + 1_000_000_000)
        exists = db.scalar(select(Meeting.id).where(Meeting.meeting_code == code))
        if not exists:
            return code
    raise ApiError(500, "INTERNAL_ERROR", "Unable to generate a unique meeting code.")


def generate_invite_token() -> str:
    """Generate a URL-safe cryptographic invitation token."""
    return secrets.token_urlsafe(16)


def _joined_participant_count(db: Session, meeting_id: str) -> int:
    count = db.scalar(
        select(func.count(Participant.id)).where(
            Participant.meeting_id == meeting_id,
            Participant.status == "joined",
        )
    )
    return int(count or 0)


def evaluate_meeting_lifecycle(db: Session, meeting: Meeting, now: datetime | None = None) -> bool:
    """Apply deterministic expiration rules; returns True if status changed."""
    current = now or utc_now()
    if meeting.status == "scheduled" and meeting.scheduled_start_at is not None:
        start_utc = as_utc(meeting.scheduled_start_at)
        assert start_utc is not None
        deadline = start_utc + timedelta(minutes=meeting.duration_minutes + SCHEDULED_GRACE_MINUTES)
        if current > deadline:
            meeting.status = "expired"
            meeting.updated_at = current
            return True

    if meeting.status == "active":
        joined_count = _joined_participant_count(db, meeting.id)
        last_activity = as_utc(meeting.last_activity_at) or as_utc(meeting.created_at) or current
        if joined_count == 0 and current > last_activity + timedelta(hours=IDLE_EXPIRATION_HOURS):
            meeting.status = "expired"
            meeting.updated_at = current
            return True

    return False


def _to_meeting_summary(db: Session, meeting: Meeting, settings: Settings) -> MeetingSummary:
    base = settings.app_base_url.rstrip("/")
    return MeetingSummary(
        id=meeting.id,
        meeting_code=meeting.meeting_code,
        invite_token=meeting.invite_token,
        invite_url=f"{base}/join/{meeting.invite_token}",
        title=meeting.title,
        description=meeting.description,
        meeting_type=meeting.meeting_type,  # type: ignore[arg-type]
        status=meeting.status,  # type: ignore[arg-type]
        host_display_name=meeting.host_display_name,
        scheduled_start_at=meeting.scheduled_start_at,
        duration_minutes=meeting.duration_minutes,
        started_at=meeting.started_at,
        ended_at=meeting.ended_at,
        last_activity_at=meeting.last_activity_at,
        created_at=meeting.created_at,
        participant_count=_joined_participant_count(db, meeting.id),
    )


def _raise_if_terminal(meeting: Meeting) -> None:
    if meeting.status == "ended":
        raise ApiError(410, "MEETING_ENDED", "This meeting has been ended by the host.")
    if meeting.status == "expired":
        raise ApiError(410, "MEETING_EXPIRED", "This meeting has expired.")
    if meeting.status == "cancelled":
        raise ApiError(410, "MEETING_CANCELLED", "This scheduled meeting was cancelled by the host.")


MAX_CODE_GENERATION_ATTEMPTS = 5


def _persist_meeting_with_retry(
    db: Session,
    build_meeting: Callable[[str, str], Meeting],
) -> Meeting:
    """Insert a new Meeting, retrying on unique meeting_code/invite_token collisions."""
    for _ in range(MAX_CODE_GENERATION_ATTEMPTS):
        meeting = build_meeting(generate_unique_meeting_code(db), generate_invite_token())
        db.add(meeting)
        try:
            db.commit()
            db.refresh(meeting)
            return meeting
        except IntegrityError as exc:
            db.rollback()
            err_msg = str(exc.orig).lower() if exc.orig else str(exc).lower()
            if "meeting_code" in err_msg or "invite_token" in err_msg or "unique" in err_msg:
                continue
            raise
    raise ApiError(500, "INTERNAL_ERROR", "Unable to generate a unique meeting code.")


def require_workspace_hash(workspace_key: str | None, settings: Settings) -> str:
    """Validate X-Workspace-Key header and return its SHA-256 hash."""
    cleaned = (workspace_key or "").strip()
    if len(cleaned) < 16:
        raise ApiError(
            401,
            "WORKSPACE_KEY_REQUIRED",
            "A valid X-Workspace-Key header is required.",
        )
    return hash_secret(cleaned, pepper=settings.host_auth_pepper)


def device_key_hash(workspace_key: str | None, settings: Settings) -> str | None:
    """Hash the browser's persistent workspace key for removal enforcement (domain-separated).

    The "device:" prefix keeps this hash distinct from owner_workspace_hash so participant rows
    never reveal which workspace owns a meeting.
    """
    cleaned = (workspace_key or "").strip()
    if len(cleaned) < 16:
        return None
    return hash_secret(f"device:{cleaned}", pepper=settings.host_auth_pepper)


def reconcile_stale_participants(db: Session) -> int:
    """Mark stale 'joined' participants as 'left' and invalidate old tokens on server startup."""
    now = utc_now()
    stale = db.scalars(select(Participant).where(Participant.status == "joined")).all()
    if not stale:
        return 0

    affected_meeting_ids: set[str] = set()
    for participant in stale:
        participant.status = "left"
        participant.left_at = now
        participant.last_seen_at = now
        participant.participant_token_hash = None
        affected_meeting_ids.add(participant.meeting_id)

    if affected_meeting_ids:
        active_meetings = db.scalars(
            select(Meeting).where(
                Meeting.id.in_(affected_meeting_ids),
                Meeting.status == "active",
            )
        ).all()
        for meeting in active_meetings:
            meeting.last_activity_at = now
            meeting.updated_at = now

    db.commit()
    return len(stale)


def create_instant_meeting(
    db: Session,
    payload: CreateInstantMeetingRequest,
    settings: Settings,
    workspace_hash: str,
) -> tuple[MeetingSummary, str]:
    """Create an immediately active instant meeting and return (summary, plaintext host_secret)."""
    now = utc_now()
    host_secret = secrets.token_urlsafe(32)
    title = (payload.title or f"{payload.host_display_name}'s Meeting")[:120]
    secret_hash = hash_secret(host_secret, pepper=settings.host_auth_pepper)

    meeting = _persist_meeting_with_retry(
        db,
        lambda code, token: Meeting(
            meeting_code=code,
            invite_token=token,
            title=title,
            description=None,
            meeting_type="instant",
            status="active",
            host_display_name=payload.host_display_name,
            host_secret_hash=secret_hash,
            owner_workspace_hash=workspace_hash,
            scheduled_start_at=None,
            duration_minutes=60,
            started_at=now,
            ended_at=None,
            last_activity_at=now,
            created_at=now,
            updated_at=now,
        ),
    )
    return _to_meeting_summary(db, meeting, settings), host_secret


def schedule_meeting(
    db: Session,
    payload: ScheduleMeetingRequest,
    settings: Settings,
    workspace_hash: str,
) -> tuple[MeetingSummary, str]:
    """Create a scheduled meeting in UTC and return (summary, plaintext host_secret)."""
    now = utc_now()
    start_utc = as_utc(payload.scheduled_start_at)
    assert start_utc is not None

    if start_utc < now - timedelta(minutes=SCHEDULE_SKEW_TOLERANCE_MINUTES):
        raise ApiError(400, "VALIDATION_ERROR", "scheduled_start_at must be in the future.")

    host_secret = secrets.token_urlsafe(32)
    secret_hash = hash_secret(host_secret, pepper=settings.host_auth_pepper)

    meeting = _persist_meeting_with_retry(
        db,
        lambda code, token: Meeting(
            meeting_code=code,
            invite_token=token,
            title=payload.title,
            description=payload.description,
            meeting_type="scheduled",
            status="scheduled",
            host_display_name=payload.host_display_name,
            host_secret_hash=secret_hash,
            owner_workspace_hash=workspace_hash,
            scheduled_start_at=start_utc,
            duration_minutes=payload.duration_minutes,
            started_at=None,
            ended_at=None,
            last_activity_at=now,
            created_at=now,
            updated_at=now,
        ),
    )
    return _to_meeting_summary(db, meeting, settings), host_secret


def list_meetings(
    db: Session,
    filter_type: str,
    limit: int,
    settings: Settings,
    workspace_hash: str,
) -> tuple[list[MeetingSummary], list[MeetingSummary]]:
    """Evaluate pending lifecycle transitions and return workspace-scoped upcoming and recent meetings."""
    non_terminal = db.scalars(
        select(Meeting).where(
            Meeting.owner_workspace_hash == workspace_hash,
            Meeting.status.in_(["scheduled", "active"]),
        )
    ).all()
    dirty = False
    now = utc_now()
    for meeting in non_terminal:
        if evaluate_meeting_lifecycle(db, meeting, now=now):
            dirty = True
    if dirty:
        db.commit()

    upcoming_summaries: list[MeetingSummary] = []
    recent_summaries: list[MeetingSummary] = []

    if filter_type in ("all", "upcoming"):
        upcoming_rows = db.scalars(
            select(Meeting)
            .where(
                Meeting.owner_workspace_hash == workspace_hash,
                Meeting.status == "scheduled",
            )
            .order_by(Meeting.scheduled_start_at.asc())
            .limit(limit)
        ).all()
        upcoming_summaries = [_to_meeting_summary(db, m, settings) for m in upcoming_rows]

    if filter_type in ("all", "recent"):
        recent_rows = db.scalars(
            select(Meeting)
            .where(
                Meeting.owner_workspace_hash == workspace_hash,
                Meeting.status.in_(["active", "ended", "expired", "cancelled"]),
            )
            .order_by(Meeting.updated_at.desc())
            .limit(limit)
        ).all()
        recent_summaries = [_to_meeting_summary(db, m, settings) for m in recent_rows]

    return upcoming_summaries, recent_summaries


def _find_meeting_by_identifier(db: Session, identifier: str) -> Meeting | None:
    cleaned = identifier.strip()
    if not cleaned:
        return None
    normalized_code = normalize_meeting_code(cleaned)
    return db.scalar(
        select(Meeting).where(
            (Meeting.invite_token == cleaned) | (Meeting.meeting_code == normalized_code)
        )
    )


def lookup_meeting(
    db: Session,
    identifier: str,
    host_secret: str | None,
    settings: Settings,
) -> MeetingLookupResponse:
    """Validate a meeting by code or invite_token prior to joining."""
    meeting = _find_meeting_by_identifier(db, identifier)
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID or invitation link.")

    if evaluate_meeting_lifecycle(db, meeting):
        db.commit()

    _raise_if_terminal(meeting)

    is_host = verify_secret(host_secret, meeting.host_secret_hash, pepper=settings.host_auth_pepper)
    can_join = meeting.status == "active" or (meeting.status == "scheduled" and is_host)
    blocked_reason = None if can_join else "MEETING_NOT_STARTED"

    return MeetingLookupResponse(
        id=meeting.id,
        meeting_code=meeting.meeting_code,
        invite_token=meeting.invite_token,
        title=meeting.title,
        description=meeting.description,
        meeting_type=meeting.meeting_type,  # type: ignore[arg-type]
        status=meeting.status,  # type: ignore[arg-type]
        host_display_name=meeting.host_display_name,
        scheduled_start_at=as_utc(meeting.scheduled_start_at),
        duration_minutes=meeting.duration_minutes,
        participant_count=_joined_participant_count(db, meeting.id),
        can_join=can_join,
        join_blocked_reason=blocked_reason,
    )


def join_meeting(
    db: Session,
    meeting_code: str,
    payload: JoinMeetingRequest,
    host_secret: str | None,
    settings: Settings,
    workspace_key: str | None = None,
) -> JoinMeetingResponse:
    """Join an active meeting (or start a scheduled meeting if verified host).

    Identity rules:
    - A new client_session_id creates a new participant and receives a fresh rejoin_token.
    - Reclaiming an existing client_session_id requires proof of possession: its rejoin_token,
      or (for a host row only) a valid host_secret. Otherwise 409 PARTICIPANT_SESSION_CONFLICT.
    - An authenticated host is never demoted on rejoin.
    - Removed participants are blocked by client_session_id and by browser device key.
    """
    normalized_code = normalize_meeting_code(meeting_code)
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID.")

    now = utc_now()
    if evaluate_meeting_lifecycle(db, meeting, now=now):
        db.commit()

    _raise_if_terminal(meeting)

    pepper = settings.host_auth_pepper
    host_secret_valid = verify_secret(host_secret, meeting.host_secret_hash, pepper=pepper)

    if meeting.status == "scheduled" and not host_secret_valid:
        raise ApiError(409, "MEETING_NOT_STARTED", "Waiting for the host to start this meeting.")

    existing_participant = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.client_session_id == payload.client_session_id,
        )
    )
    if existing_participant and existing_participant.status == "removed":
        raise ApiError(403, "PARTICIPANT_REMOVED", "You have been removed from this meeting by the host.")

    device_hash = device_key_hash(workspace_key, settings)
    if device_hash and not host_secret_valid:
        removed_on_device = db.scalar(
            select(Participant.id)
            .where(
                Participant.meeting_id == meeting.id,
                Participant.device_key_hash == device_hash,
                Participant.status == "removed",
            )
            .limit(1)
        )
        if removed_on_device:
            raise ApiError(
                403, "PARTICIPANT_REMOVED", "You have been removed from this meeting by the host."
            )

    issued_rejoin_token: str | None = None
    if existing_participant:
        proof_by_rejoin = verify_secret(
            payload.rejoin_token, existing_participant.rejoin_token_hash, pepper=pepper
        )
        proof_by_host = existing_participant.is_host and host_secret_valid
        if not (proof_by_rejoin or proof_by_host):
            raise ApiError(
                409,
                "PARTICIPANT_SESSION_CONFLICT",
                "This session identifier is already in use. Start a new session to join.",
            )
        is_host = existing_participant.is_host or host_secret_valid
        if not proof_by_rejoin:
            issued_rejoin_token = secrets.token_urlsafe(32)
    else:
        is_host = host_secret_valid
        issued_rejoin_token = secrets.token_urlsafe(32)

    if meeting.status == "scheduled":
        meeting.status = "active"
        meeting.started_at = now
        meeting.last_activity_at = now
        meeting.updated_at = now

    participant_token = secrets.token_urlsafe(32)
    token_hash = hash_secret(participant_token, pepper=pepper)
    rejoin_hash = hash_secret(issued_rejoin_token, pepper=pepper) if issued_rejoin_token else None

    if existing_participant:
        participant = existing_participant
        participant.display_name = payload.display_name
        participant.is_host = is_host
        participant.status = "joined"
        participant.is_muted = payload.initial_muted
        participant.is_video_on = payload.initial_video_on
        participant.left_at = None
        participant.last_seen_at = now
        participant.participant_token_hash = token_hash
        if rejoin_hash:
            participant.rejoin_token_hash = rejoin_hash
        if device_hash:
            participant.device_key_hash = device_hash
    else:
        participant = Participant(
            meeting_id=meeting.id,
            display_name=payload.display_name,
            client_session_id=payload.client_session_id,
            participant_token_hash=token_hash,
            rejoin_token_hash=rejoin_hash,
            device_key_hash=device_hash,
            is_host=is_host,
            status="joined",
            is_muted=payload.initial_muted,
            is_video_on=payload.initial_video_on,
            joined_at=now,
            left_at=None,
            last_seen_at=now,
        )
        db.add(participant)

    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(meeting)
    db.refresh(participant)

    active_participants = db.scalars(
        select(Participant)
        .where(Participant.meeting_id == meeting.id, Participant.status == "joined")
        .order_by(Participant.joined_at.asc())
    ).all()

    livekit_info = build_livekit_join_info(
        settings=settings,
        meeting_code=meeting.meeting_code,
        participant_id=participant.id,
        display_name=participant.display_name,
        is_host=participant.is_host,
    )

    return JoinMeetingResponse(
        meeting=_to_meeting_summary(db, meeting, settings),
        participant=ParticipantPublic.model_validate(participant),
        participant_token=participant_token,
        rejoin_token=issued_rejoin_token,
        livekit=livekit_info,
        participants=[ParticipantPublic.model_validate(p) for p in active_participants],
    )


def cancel_scheduled_meeting(
    db: Session,
    meeting_code: str,
    host_secret: str | None,
    settings: Settings,
) -> CancelMeetingResponse:
    """Cancel a scheduled meeting after verifying host_secret."""
    normalized_code = normalize_meeting_code(meeting_code)
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID.")

    if not verify_secret(host_secret, meeting.host_secret_hash, pepper=settings.host_auth_pepper):
        raise ApiError(403, "FORBIDDEN_HOST_ACTION", "Valid host credentials are required to cancel this meeting.")

    if evaluate_meeting_lifecycle(db, meeting):
        db.commit()

    if meeting.status != "scheduled":
        raise ApiError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Cannot cancel a meeting with status '{meeting.status}'.",
        )

    now = utc_now()
    meeting.status = "cancelled"
    meeting.updated_at = now
    db.commit()
    return CancelMeetingResponse(status="cancelled")
