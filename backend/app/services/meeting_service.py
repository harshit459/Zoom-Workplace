"""Business logic for meeting creation, scheduling, lifecycle, lookup, joining, and cancellation."""

from collections.abc import Callable
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.chat_message import ChatMessage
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
from app.services.livekit_service import build_livekit_join_info, livekit_identity
from app.services.session_tokens import ProofKind, derive_join_credentials, replay_material

SCHEDULED_GRACE_MINUTES = 60
IDLE_EXPIRATION_HOURS = 24
SCHEDULE_SKEW_TOLERANCE_MINUTES = 2
DEFAULT_ACTIVE_MEETING_MAX_MINUTES = 30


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


def evaluate_meeting_lifecycle(
    db: Session,
    meeting: Meeting,
    now: datetime | None = None,
    max_active_minutes: int = DEFAULT_ACTIVE_MEETING_MAX_MINUTES,
) -> bool:
    """Apply deterministic expiration and auto-end rules; returns True if status changed."""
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
        if max_active_minutes > 0:
            anchor = as_utc(meeting.started_at) or as_utc(meeting.created_at) or current
            if current >= anchor + timedelta(minutes=max_active_minutes):
                meeting.status = "ended"
                meeting.ended_at = current
                meeting.updated_at = current
                active_participants = db.scalars(
                    select(Participant).where(
                        Participant.meeting_id == meeting.id,
                        Participant.status.in_(["joined", "waiting"]),
                    )
                ).all()
                for p in active_participants:
                    p.status = "left"
                    p.left_at = current
                    p.participant_token_hash = None
                return True

        joined_count = _joined_participant_count(db, meeting.id)
        last_activity = as_utc(meeting.last_activity_at) or as_utc(meeting.created_at) or current
        if joined_count == 0 and current > last_activity + timedelta(hours=IDLE_EXPIRATION_HOURS):
            meeting.status = "expired"
            meeting.updated_at = current
            return True

    return False


def end_expired_active_meetings(
    db: Session,
    max_active_minutes: int = DEFAULT_ACTIVE_MEETING_MAX_MINUTES,
    now: datetime | None = None,
) -> list[str]:
    """End active meetings that exceeded max_active_minutes; return ended meeting codes."""
    if max_active_minutes <= 0:
        return []
    current = now or utc_now()
    active_meetings = db.scalars(
        select(Meeting).where(Meeting.status == "active")
    ).all()
    ended_codes: list[str] = []
    for meeting in active_meetings:
        if evaluate_meeting_lifecycle(db, meeting, now=current, max_active_minutes=max_active_minutes):
            if meeting.status == "ended":
                ended_codes.append(meeting.meeting_code)
    if ended_codes:
        db.commit()
    return ended_codes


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
        is_locked=bool(meeting.is_locked),
        waiting_room_enabled=bool(meeting.waiting_room_enabled),
        chat_permission=meeting.chat_permission,  # type: ignore[arg-type]
        allow_screen_share=bool(meeting.allow_screen_share),
        allow_reactions=bool(meeting.allow_reactions),
        allow_unmute=bool(meeting.allow_unmute),
        allow_video=bool(meeting.allow_video),
        allow_rename=bool(meeting.allow_rename),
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
        # A server restart is an outage for every client: existing media connections keep their
        # authorization for the reconnect grace period while clients re-authenticate via REST.
        participant.disconnected_at = now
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
    workspace_hash: str | None,
    owner_user_id: str | None = None,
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
            owner_workspace_hash=None if owner_user_id else workspace_hash,
            owner_user_id=owner_user_id,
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
    workspace_hash: str | None,
    owner_user_id: str | None = None,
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
            owner_workspace_hash=None if owner_user_id else workspace_hash,
            owner_user_id=owner_user_id,
            scheduled_start_at=start_utc,
            duration_minutes=payload.duration_minutes,
            waiting_room_enabled=payload.waiting_room_enabled,
            allow_unmute=payload.allow_unmute,
            allow_video=payload.allow_video,
            allow_screen_share=payload.allow_screen_share,
            allow_rename=payload.allow_rename,
            chat_permission=payload.chat_permission,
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
    workspace_hash: str | None,
    owner_user_id: str | None = None,
) -> tuple[list[MeetingSummary], list[MeetingSummary]]:
    """Evaluate pending lifecycle transitions and return scoped upcoming and recent meetings."""
    owner_filter = (
        Meeting.owner_user_id == owner_user_id
        if owner_user_id
        else Meeting.owner_workspace_hash == workspace_hash
    )
    non_terminal = db.scalars(
        select(Meeting).where(
            owner_filter,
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
                owner_filter,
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
                owner_filter,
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
    user_id: str | None = None,
) -> MeetingLookupResponse:
    """Validate a meeting by code or invite_token prior to joining."""
    meeting = _find_meeting_by_identifier(db, identifier)
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID or invitation link.")

    if evaluate_meeting_lifecycle(db, meeting):
        db.commit()

    _raise_if_terminal(meeting)

    is_account_owner = bool(user_id and meeting.owner_user_id and meeting.owner_user_id == user_id)
    is_host = is_account_owner or verify_secret(
        host_secret, meeting.host_secret_hash, pepper=settings.host_auth_pepper
    )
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


def require_device_key_hash(workspace_key: str | None, settings: Settings) -> str:
    """Hash the required X-Workspace-Key of a joining browser (raises 401 when missing/short).

    This identifies a browser *profile*, not a person: private windows, other browsers, cleared
    site data or a script sending a random key all produce a different hash. It is a best-effort
    deterrent for removal, not identity authentication.
    """
    device_hash = device_key_hash(workspace_key, settings)
    if device_hash is None:
        raise ApiError(401, "WORKSPACE_KEY_REQUIRED", "A valid X-Workspace-Key header is required.")
    return device_hash


def _session_conflict() -> ApiError:
    return ApiError(
        409,
        "PARTICIPANT_SESSION_CONFLICT",
        "This session identifier is already in use. Start a new session to join.",
    )


def _service_busy() -> ApiError:
    return ApiError(503, "SERVICE_BUSY", "The server is busy. Retry the same request.")


def _match_replay(
    participant: Participant,
    candidates: list[tuple[ProofKind, str]],
    attempt_id: str,
    settings: Settings,
    now: datetime,
) -> tuple[str, str] | None:
    """Return the exact (rejoin_token, participant_token) of the join that produced the current
    generation, if this request is an identical retry within the replay window. Read-only."""
    if participant.status not in ("joined", "waiting") or not participant.join_replay_hash:
        return None
    issued = as_utc(participant.session_issued_at)
    if issued is None or now - issued > timedelta(seconds=max(0, settings.join_replay_window_seconds)):
        return None
    pepper = settings.host_auth_pepper
    for kind, proof in candidates:
        if not verify_secret(replay_material(kind, proof, attempt_id), participant.join_replay_hash, pepper):
            continue
        rejoin, part = derive_join_credentials(
            settings.session_token_secret,
            participant.id,
            participant.session_generation,
            kind,
            proof,
            attempt_id,
        )
        # Matches only while nothing has changed since that join (no rotation, leave or removal).
        if verify_secret(rejoin, participant.rejoin_token_hash, pepper) and verify_secret(
            part, participant.participant_token_hash, pepper
        ):
            return rejoin, part
    return None


def _replay_candidates(
    payload: JoinMeetingRequest,
    participant: Participant,
    host_secret: str | None,
    host_secret_valid: bool,
) -> list[tuple[ProofKind, str]]:
    candidates: list[tuple[ProofKind, str]] = []
    if payload.rejoin_token:
        candidates.append(("rejoin", payload.rejoin_token))
    if participant.is_host and host_secret_valid and host_secret:
        candidates.append(("host", host_secret))
    if payload.initial_join_secret:
        candidates.append(("initial", payload.initial_join_secret))
    return candidates


def _activate_if_scheduled(meeting: Meeting, now: datetime) -> None:
    if meeting.status == "scheduled":
        meeting.status = "active"
        meeting.started_at = now
        meeting.last_activity_at = now
        meeting.updated_at = now


def _build_join_response(
    db: Session,
    meeting: Meeting,
    participant: Participant,
    rejoin_token: str,
    participant_token: str,
    settings: Settings,
) -> JoinMeetingResponse:
    if participant.status == "waiting":
        return JoinMeetingResponse(
            meeting=_to_meeting_summary(db, meeting, settings),
            participant=ParticipantPublic.model_validate(participant),
            participant_status="waiting",
            participant_token=participant_token,
            rejoin_token=rejoin_token,
            livekit=LiveKitJoinInfo(enabled=False, url=None, token=None),
            participants=[ParticipantPublic.model_validate(participant)],
        )

    active_participants = db.scalars(
        select(Participant)
        .where(Participant.meeting_id == meeting.id, Participant.status == "joined")
        .order_by(Participant.joined_at.asc())
    ).all()
    livekit_info = build_livekit_join_info(
        settings=settings,
        meeting_code=meeting.meeting_code,
        identity=livekit_identity(participant.id, participant.session_generation),
        display_name=participant.display_name,
        is_host=participant.is_host,
        allow_unmute=meeting.allow_unmute,
        allow_video=meeting.allow_video,
        allow_screen_share=meeting.allow_screen_share,
    )
    return JoinMeetingResponse(
        meeting=_to_meeting_summary(db, meeting, settings),
        participant=ParticipantPublic.model_validate(participant),
        participant_status="joined",
        participant_token=participant_token,
        rejoin_token=rejoin_token,
        livekit=livekit_info,
        participants=[ParticipantPublic.model_validate(p) for p in active_participants],
    )


def _find_participant(db: Session, meeting_id: str, client_session_id: str) -> Participant | None:
    return db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting_id,
            Participant.client_session_id == client_session_id,
        )
    )


def _replay_or_conflict(
    db: Session,
    meeting: Meeting,
    payload: JoinMeetingRequest,
    host_secret: str | None,
    host_secret_valid: bool,
    settings: Settings,
    now: datetime,
) -> JoinMeetingResponse:
    """After losing a race: return the winner's result for an identical retry, else 409."""
    db.expire_all()
    current = _find_participant(db, meeting.id, payload.client_session_id)
    if current is None:
        raise _session_conflict()
    if current.status == "removed":
        raise ApiError(403, "PARTICIPANT_REMOVED", "You have been removed from this meeting by the host.")
    candidates = _replay_candidates(payload, current, host_secret, host_secret_valid)
    replay = _match_replay(current, candidates, payload.join_attempt_id, settings, now)
    if replay is None:
        raise _session_conflict()
    return _build_join_response(db, meeting, current, replay[0], replay[1], settings)


def join_meeting(
    db: Session,
    meeting_code: str,
    payload: JoinMeetingRequest,
    host_secret: str | None,
    settings: Settings,
    workspace_key: str | None = None,
    user_id: str | None = None,
) -> JoinMeetingResponse:
    """Join an active meeting (or start a scheduled meeting if verified host).

    Identity rules:
    - A first join requires the client's tab-scoped initial_join_secret.
    - Reclaiming an existing participant requires proof: its current rejoin_token, or (host rows
      only) a valid host_secret. Every successful reclaim rotates credentials and increments the
      media generation with a single conditional UPDATE, so concurrent requests cannot both win.
    - An identical retry (same proof + join_attempt_id) within the replay window returns the
      identical result without writing anything; anything else gets 409.
    - An authenticated host is never demoted on rejoin.
    - Removed participants are blocked by client_session_id and by browser profile key.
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
    is_account_owner = bool(user_id and meeting.owner_user_id and meeting.owner_user_id == user_id)
    is_host_authorized = host_secret_valid or is_account_owner

    if meeting.status == "scheduled" and not is_host_authorized:
        raise ApiError(409, "MEETING_NOT_STARTED", "Waiting for the host to start this meeting.")

    device_hash = require_device_key_hash(workspace_key, settings)

    existing = _find_participant(db, meeting.id, payload.client_session_id)
    if existing and existing.status == "removed":
        raise ApiError(403, "PARTICIPANT_REMOVED", "You have been removed from this meeting by the host.")

    if not is_host_authorized:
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
        if user_id:
            removed_user = db.scalar(
                select(Participant.id)
                .where(
                    Participant.meeting_id == meeting.id,
                    Participant.user_id == user_id,
                    Participant.status == "removed",
                )
                .limit(1)
            )
            if removed_user:
                raise ApiError(
                    403, "PARTICIPANT_REMOVED", "You have been removed from this meeting by the host."
                )

    attempt_id = payload.join_attempt_id
    secret = settings.session_token_secret

    if existing is not None:
        candidates = _replay_candidates(payload, existing, host_secret, host_secret_valid)
        replay = _match_replay(existing, candidates, attempt_id, settings, now)
        if replay is not None:
            return _build_join_response(db, meeting, existing, replay[0], replay[1], settings)

        kind: ProofKind
        if payload.rejoin_token and verify_secret(payload.rejoin_token, existing.rejoin_token_hash, pepper):
            kind, proof = "rejoin", payload.rejoin_token
        elif existing.is_host and host_secret_valid and host_secret:
            kind, proof = "host", host_secret
        else:
            raise _session_conflict()

        new_generation = existing.session_generation + 1
        rejoin_token, participant_token = derive_join_credentials(
            secret, existing.id, new_generation, kind, proof, attempt_id
        )
        conditions = [
            Participant.id == existing.id,
            Participant.status != "removed",
            Participant.session_generation == existing.session_generation,
        ]
        if kind == "rejoin":
            conditions.append(Participant.rejoin_token_hash == existing.rejoin_token_hash)
        try:
            # Compare-and-swap: SQLite evaluates WHERE and applies SET atomically under its single
            # write lock, so of two requests that read the same generation exactly one matches.
            result = db.execute(
                update(Participant)
                .where(*conditions)
                .values(
                    session_generation=new_generation,
                    session_issued_at=now,
                    join_replay_hash=hash_secret(replay_material(kind, proof, attempt_id), pepper),
                    rejoin_token_hash=hash_secret(rejoin_token, pepper),
                    participant_token_hash=hash_secret(participant_token, pepper),
                    display_name=payload.display_name,
                    is_host=existing.is_host or is_host_authorized,
                    user_id=existing.user_id or user_id,
                    status="joined",
                    is_muted=(
                        True
                        if (not meeting.allow_unmute and not (existing.is_host or is_host_authorized))
                        else payload.initial_muted
                    ),
                    is_video_on=(
                        False
                        if (not meeting.allow_video and not (existing.is_host or is_host_authorized))
                        else payload.initial_video_on
                    ),
                    left_at=None,
                    disconnected_at=now,
                    last_seen_at=now,
                    device_key_hash=device_hash,
                )
                .execution_options(synchronize_session=False)
            )
            if result.rowcount != 1:
                db.rollback()
                return _replay_or_conflict(db, meeting, payload, host_secret, host_secret_valid, settings, now)
            _activate_if_scheduled(meeting, now)
            meeting.last_activity_at = now
            meeting.updated_at = now
            db.commit()
        except OperationalError as exc:
            db.rollback()
            raise _service_busy() from exc
        db.refresh(meeting)
        db.refresh(existing)
        return _build_join_response(db, meeting, existing, rejoin_token, participant_token, settings)

    if not payload.initial_join_secret:
        raise ApiError(
            400,
            "INITIAL_JOIN_SECRET_REQUIRED",
            "initial_join_secret is required to create a new participant session.",
        )

    if meeting.is_locked and not is_host_authorized:
        raise ApiError(
            403,
            "MEETING_LOCKED",
            "This meeting has been locked by the host.",
        )

    initial_status = "waiting" if (meeting.waiting_room_enabled and not is_host_authorized) else "joined"
    effective_muted = True if (not meeting.allow_unmute and not is_host_authorized) else payload.initial_muted
    effective_video = False if (not meeting.allow_video and not is_host_authorized) else payload.initial_video_on

    participant_id = str(uuid.uuid4())
    rejoin_token, participant_token = derive_join_credentials(
        secret, participant_id, 1, "initial", payload.initial_join_secret, attempt_id
    )
    participant = Participant(
        id=participant_id,
        meeting_id=meeting.id,
        user_id=user_id,
        display_name=payload.display_name,
        client_session_id=payload.client_session_id,
        participant_token_hash=hash_secret(participant_token, pepper),
        rejoin_token_hash=hash_secret(rejoin_token, pepper),
        join_replay_hash=hash_secret(
            replay_material("initial", payload.initial_join_secret, attempt_id), pepper
        ),
        session_generation=1,
        session_issued_at=now,
        disconnected_at=now,
        device_key_hash=device_hash,
        is_host=is_host_authorized,
        status=initial_status,
        is_muted=effective_muted,
        is_video_on=effective_video,
        joined_at=now,
        left_at=None,
        last_seen_at=now,
    )
    db.add(participant)
    _activate_if_scheduled(meeting, now)
    meeting.last_activity_at = now
    meeting.updated_at = now
    try:
        db.commit()
    except IntegrityError:
        # A concurrent first join for the same client_session_id won (unique constraint).
        db.rollback()
        return _replay_or_conflict(db, meeting, payload, host_secret, host_secret_valid, settings, now)
    except OperationalError as exc:
        db.rollback()
        raise _service_busy() from exc
    db.refresh(meeting)
    db.refresh(participant)
    return _build_join_response(db, meeting, participant, rejoin_token, participant_token, settings)


def cancel_scheduled_meeting(
    db: Session,
    meeting_code: str,
    host_secret: str | None,
    settings: Settings,
    user_id: str | None = None,
) -> CancelMeetingResponse:
    """Cancel a scheduled meeting after verifying host_secret or account ownership."""
    normalized_code = normalize_meeting_code(meeting_code)
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID.")

    is_account_owner = bool(user_id and meeting.owner_user_id and meeting.owner_user_id == user_id)
    if not is_account_owner and not verify_secret(
        host_secret, meeting.host_secret_hash, pepper=settings.host_auth_pepper
    ):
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


def delete_terminal_meeting(
    db: Session,
    meeting_code: str,
    host_secret: str | None,
    workspace_key: str | None,
    settings: Settings,
    user_id: str | None = None,
) -> dict[str, str]:
    """Permanently delete an ended, expired, or cancelled meeting from history.

    Authorized when X-Host-Secret matches meeting.host_secret_hash, X-Workspace-Key matches
    meeting.owner_workspace_hash, OR the authenticated user owns meeting.owner_user_id.
    """
    normalized_code = normalize_meeting_code(meeting_code)
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID.")

    has_host_auth = verify_secret(
        host_secret, meeting.host_secret_hash, pepper=settings.host_auth_pepper
    )
    has_workspace_auth = False
    if meeting.owner_workspace_hash and workspace_key:
        ws_hash = hash_secret(workspace_key.strip(), pepper=settings.host_auth_pepper)
        has_workspace_auth = ws_hash == meeting.owner_workspace_hash
    has_account_auth = bool(user_id and meeting.owner_user_id and meeting.owner_user_id == user_id)

    if not has_host_auth and not has_workspace_auth and not has_account_auth:
        raise ApiError(
            403,
            "FORBIDDEN_HOST_ACTION",
            "Valid workspace or host credentials are required to delete this meeting.",
        )

    if evaluate_meeting_lifecycle(db, meeting):
        db.commit()

    if meeting.status not in ("ended", "expired", "cancelled"):
        raise ApiError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Only ended, expired, or cancelled meetings can be deleted (current status: '{meeting.status}').",
        )

    # Explicitly remove dependent rows before deleting the meeting
    for msg in db.scalars(select(ChatMessage).where(ChatMessage.meeting_id == meeting.id)).all():
        db.delete(msg)
    for participant in db.scalars(select(Participant).where(Participant.meeting_id == meeting.id)).all():
        db.delete(participant)
    db.delete(meeting)
    db.commit()
    return {"status": "deleted"}


def claim_workspace_meetings(
    db: Session,
    user_id: str,
    workspace_key: str | None,
    settings: Settings,
) -> int:
    """Atomically transfer guest workspace-owned meetings into an authenticated account.

    - Requires a valid X-Workspace-Key.
    - Transfers only meetings currently owned by that workspace (owner_user_id IS NULL).
    - Never transfers meetings already owned by another account.
    - Rotates host_secret_hash to a fresh unexposed random secret hash so old guest
      host_secrets no longer grant host privileges after transfer.
    - Preserves active participants; REST/WS host checks continue to honor the account
      owner and already-joined host participants.
    - Safe and idempotent on repeated calls (returns 0 once claimed).
    """
    ws_hash = require_workspace_hash(workspace_key, settings)
    now = utc_now()
    meetings_to_claim = db.scalars(
        select(Meeting).where(
            Meeting.owner_workspace_hash == ws_hash,
            Meeting.owner_user_id.is_(None),
        )
    ).all()
    if not meetings_to_claim:
        return 0

    for meeting in meetings_to_claim:
        rotated_secret = secrets.token_urlsafe(32)
        meeting.owner_user_id = user_id
        meeting.owner_workspace_hash = None
        meeting.host_secret_hash = hash_secret(rotated_secret, pepper=settings.host_auth_pepper)
        meeting.updated_at = now

    db.commit()
    return len(meetings_to_claim)
