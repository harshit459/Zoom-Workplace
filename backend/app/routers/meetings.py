"""REST API routes for meeting creation, scheduling, lookup, joining, and cancellation."""

from typing import Literal

from fastapi import APIRouter, Depends, Header, Query, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_app_settings
from app.database import get_db
from app.realtime.room_manager import RoomManager
from app.schemas.meeting import (
    CancelMeetingResponse,
    ChatMessagePublic,
    CreateInstantMeetingRequest,
    CreateMeetingResponse,
    JoinMeetingRequest,
    JoinMeetingResponse,
    MeetingListResponse,
    MeetingLookupResponse,
    MeetingSettingsResponse,
    ParticipantPublic,
    ScheduleMeetingRequest,
    UpdateMeetingSettingsRequest,
)
from app.services import auth_service, chat_service, host_service, meeting_service
from app.services.errors import ApiError
from app.services.livekit_service import (
    build_livekit_join_info,
    delete_livekit_room,
    livekit_identity,
    mute_livekit_participant_audio,
    remove_livekit_participant,
    sync_meeting_media_permissions,
)
from app.services.meeting_service import normalize_meeting_code

router = APIRouter(prefix="/api/v1/meetings", tags=["meetings"])


def _resolve_cookie_user_id(
    db: Session,
    request: Request,
    settings: Settings,
    *,
    require_csrf: bool = False,
) -> str | None:
    """Resolve authenticated account user_id from HttpOnly session cookie, if present."""
    ctx = auth_service.get_optional_auth_context(db, request, settings)
    if ctx is None:
        return None
    if require_csrf:
        auth_service.validate_origin(request, settings)
        auth_service.verify_csrf(request, ctx, settings)
    return ctx.user.id


@router.post("", response_model=CreateMeetingResponse, status_code=status.HTTP_201_CREATED)
def create_instant_meeting(
    payload: CreateInstantMeetingRequest,
    request: Request,
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> CreateMeetingResponse:
    """Create an instant meeting scoped to account or X-Workspace-Key and return host_secret."""
    owner_user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=True)
    workspace_hash = (
        None if owner_user_id else meeting_service.require_workspace_hash(x_workspace_key, settings)
    )
    summary, host_secret = meeting_service.create_instant_meeting(
        db, payload, settings, workspace_hash, owner_user_id=owner_user_id
    )
    return CreateMeetingResponse(meeting=summary, host_secret=host_secret)


@router.post("/schedule", response_model=CreateMeetingResponse, status_code=status.HTTP_201_CREATED)
def schedule_meeting(
    payload: ScheduleMeetingRequest,
    request: Request,
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> CreateMeetingResponse:
    """Schedule a future meeting scoped to account or X-Workspace-Key and return host_secret."""
    owner_user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=True)
    workspace_hash = (
        None if owner_user_id else meeting_service.require_workspace_hash(x_workspace_key, settings)
    )
    summary, host_secret = meeting_service.schedule_meeting(
        db, payload, settings, workspace_hash, owner_user_id=owner_user_id
    )
    return CreateMeetingResponse(meeting=summary, host_secret=host_secret)


@router.get("", response_model=MeetingListResponse)
def list_meetings(
    request: Request,
    filter: Literal["all", "upcoming", "recent"] = Query(default="all"),
    limit: int = Query(default=20, ge=1, le=50),
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MeetingListResponse:
    """List upcoming and recent meetings belonging to the signed-in account or X-Workspace-Key."""
    owner_user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=False)
    workspace_hash = (
        None if owner_user_id else meeting_service.require_workspace_hash(x_workspace_key, settings)
    )
    upcoming, recent = meeting_service.list_meetings(
        db, filter, limit, settings, workspace_hash, owner_user_id=owner_user_id
    )
    return MeetingListResponse(upcoming=upcoming, recent=recent)


@router.get("/lookup", response_model=MeetingLookupResponse)
def lookup_meeting(
    request: Request,
    identifier: str = Query(..., min_length=1, max_length=64),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MeetingLookupResponse:
    """Validate a meeting by meeting_code or invite_token before joining."""
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=False)
    return meeting_service.lookup_meeting(db, identifier, x_host_secret, settings, user_id=user_id)


@router.post("/{meeting_code}/join", response_model=JoinMeetingResponse)
def join_meeting(
    meeting_code: str,
    payload: JoinMeetingRequest,
    request: Request,
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> JoinMeetingResponse:
    """Join an active meeting (or start a scheduled meeting as verified host).

    X-Workspace-Key is required (401 without it). It identifies a browser profile so that a
    participant removed by the host cannot rejoin from the same profile with a new session ID.
    Authenticated users are additionally tracked by user_id for stronger removal enforcement.
    """
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=False)
    return meeting_service.join_meeting(
        db,
        meeting_code,
        payload,
        x_host_secret,
        settings,
        workspace_key=x_workspace_key,
        user_id=user_id,
    )


@router.delete("/{meeting_code}", response_model=CancelMeetingResponse)
def cancel_meeting(
    meeting_code: str,
    request: Request,
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> CancelMeetingResponse:
    """Cancel a scheduled meeting (host-only via account ownership or X-Host-Secret)."""
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not bool(x_host_secret))
    return meeting_service.cancel_scheduled_meeting(
        db, meeting_code, x_host_secret, settings, user_id=user_id
    )


@router.delete("/{meeting_code}/history")
def delete_ended_meeting(
    meeting_code: str,
    request: Request,
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> dict[str, str]:
    """Permanently delete an ended, expired, or cancelled meeting from history."""
    has_header_auth = bool(x_host_secret) or bool(x_workspace_key)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    return meeting_service.delete_terminal_meeting(
        db, meeting_code, x_host_secret, x_workspace_key, settings, user_id=user_id
    )


def _get_room_manager(request: Request) -> RoomManager:
    return request.app.state.room_manager


@router.post("/{meeting_code}/mute-all")
async def mute_all_participants(
    meeting_code: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, int]:
    """Mute all non-host participants (host-only)."""
    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    muted_count, muted_list = host_service.mute_all_participants(db, ctx.meeting)
    normalized_code = normalize_meeting_code(meeting_code)

    await room_manager.broadcast(
        normalized_code,
        "host_muted_all",
        {"by_host_name": ctx.host_display_name},
    )
    for mp in muted_list:
        await room_manager.broadcast(
            normalized_code,
            "participant_updated",
            {"participant": mp.model_dump(mode="json")},
        )
        await mute_livekit_participant_audio(settings, normalized_code, mp.id)
    return {"muted_count": muted_count}


@router.post("/{meeting_code}/participants/{participant_id}/mute", response_model=ParticipantPublic)
async def mute_participant(
    meeting_code: str,
    participant_id: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> ParticipantPublic:
    """Mute a specific participant (host-only)."""
    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    muted = host_service.mute_single_participant(db, ctx.meeting, participant_id)
    normalized_code = normalize_meeting_code(meeting_code)

    await room_manager.send_to_participant(
        normalized_code,
        participant_id,
        "force_mute",
        {"by_host_name": ctx.host_display_name},
    )
    await room_manager.broadcast(
        normalized_code,
        "participant_updated",
        {"participant": muted.model_dump(mode="json")},
    )
    await mute_livekit_participant_audio(settings, normalized_code, participant_id)
    return muted


@router.post("/{meeting_code}/participants/{participant_id}/remove")
async def remove_participant(
    meeting_code: str,
    participant_id: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, str]:
    """Remove a participant, invalidate their token, and close their WebSocket (host-only)."""
    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    removed = host_service.remove_single_participant(db, ctx.meeting, participant_id)
    normalized_code = normalize_meeting_code(meeting_code)

    await room_manager.send_to_participant(
        normalized_code,
        removed.id,
        "kicked",
        {"reason": "You have been removed by the host."},
    )
    await room_manager.close_participant(
        normalized_code,
        removed.id,
        code=4003,
        reason="Participant removed",
    )
    await room_manager.broadcast(
        normalized_code,
        "participant_left",
        {"participant_id": removed.id, "reason": "removed"},
    )
    # The DB removal above is authoritative and already committed. media_removal reports what
    # actually happened on LiveKit; "failed" is retried by the reconciliation sweep.
    media_removal = await remove_livekit_participant(settings, normalized_code, removed.id)
    return {"removed_participant_id": removed.id, "media_removal": media_removal}


@router.post("/{meeting_code}/end")
async def end_meeting(
    meeting_code: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, str]:
    """End a meeting for all participants and close all room WebSockets (host-only)."""
    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    ended_at = host_service.end_active_meeting(db, ctx.meeting)
    ended_at_iso = ended_at.isoformat().replace("+00:00", "Z")
    normalized_code = normalize_meeting_code(meeting_code)

    await room_manager.broadcast(
        normalized_code,
        "meeting_ended",
        {"ended_at": ended_at_iso},
    )
    await room_manager.close_room(normalized_code, code=4010, reason="Meeting ended")
    await delete_livekit_room(settings, normalized_code)
    return {"status": "ended", "ended_at": ended_at_iso}


@router.patch("/{meeting_code}/settings", response_model=MeetingSettingsResponse)
async def update_meeting_settings(
    meeting_code: str,
    payload: UpdateMeetingSettingsRequest,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> MeetingSettingsResponse:
    """Update room security and participant permission policies (host-only)."""
    from sqlalchemy import select
    from app.models.participant import Participant

    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    updated = host_service.update_meeting_settings(db, ctx.meeting, payload)
    normalized_code = normalize_meeting_code(meeting_code)
    await room_manager.broadcast(
        normalized_code,
        "meeting_settings_updated",
        {"settings": updated.model_dump(mode="json")},
    )

    media_policy_changed = (
        payload.allow_unmute is not None
        or payload.allow_video is not None
        or payload.allow_screen_share is not None
    )
    if media_policy_changed:
        joined = db.scalars(
            select(Participant).where(
                Participant.meeting_id == ctx.meeting.id,
                Participant.status == "joined",
            )
        ).all()
        host_ids = {p.id for p in joined if p.is_host}
        db_changed = False
        updated_guests: list[ParticipantPublic] = []
        for p in joined:
            if p.is_host:
                continue
            changed = False
            if payload.allow_unmute is False and not p.is_muted:
                p.is_muted = True
                changed = True
            if payload.allow_video is False and p.is_video_on:
                p.is_video_on = False
                changed = True
            if changed:
                db_changed = True
                updated_guests.append(ParticipantPublic.model_validate(p))
        if db_changed:
            db.commit()
            for gp in updated_guests:
                await room_manager.broadcast(
                    normalized_code,
                    "participant_updated",
                    {"participant": gp.model_dump(mode="json")},
                )

        await sync_meeting_media_permissions(
            settings,
            normalized_code,
            host_ids,
            allow_unmute=updated.allow_unmute,
            allow_video=updated.allow_video,
            allow_screen_share=updated.allow_screen_share,
        )
    return updated


@router.post(
    "/{meeting_code}/participants/{participant_id}/admit",
    response_model=ParticipantPublic,
)
async def admit_participant(
    meeting_code: str,
    participant_id: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> ParticipantPublic:
    """Admit a participant from the waiting room into the active meeting (host-only)."""
    from sqlalchemy import select
    from app.models.participant import Participant

    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    admitted = host_service.admit_waiting_participant(db, ctx.meeting, participant_id)
    normalized_code = normalize_meeting_code(meeting_code)

    p_row = db.scalar(select(Participant).where(Participant.id == admitted.id))
    generation = p_row.session_generation if p_row else 1
    lk_info = build_livekit_join_info(
        settings=settings,
        meeting_code=normalized_code,
        identity=livekit_identity(admitted.id, generation),
        display_name=admitted.display_name,
        is_host=admitted.is_host,
        allow_unmute=ctx.meeting.allow_unmute,
        allow_video=ctx.meeting.allow_video,
        allow_screen_share=ctx.meeting.allow_screen_share,
    )

    active_participants = db.scalars(
        select(Participant)
        .where(Participant.meeting_id == ctx.meeting.id, Participant.status == "joined")
        .order_by(Participant.joined_at.asc())
    ).all()

    await room_manager.send_to_participant(
        normalized_code,
        admitted.id,
        "admitted",
        {
            "participant": admitted.model_dump(mode="json"),
            "livekit": lk_info.model_dump(mode="json"),
            "participants": [
                ParticipantPublic.model_validate(p).model_dump(mode="json")
                for p in active_participants
            ],
        },
    )
    await room_manager.broadcast(
        normalized_code,
        "participant_joined",
        {"participant": admitted.model_dump(mode="json")},
        exclude_participant_id=admitted.id,
    )
    return admitted


@router.post(
    "/{meeting_code}/participants/{participant_id}/lower-hand",
    response_model=ParticipantPublic,
)
async def lower_participant_hand(
    meeting_code: str,
    participant_id: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> ParticipantPublic:
    """Lower a participant's raised hand (host-only)."""
    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    updated = host_service.lower_participant_hand(db, ctx.meeting, participant_id)
    normalized_code = normalize_meeting_code(meeting_code)
    await room_manager.broadcast(
        normalized_code,
        "hand_state_updated",
        {"participant_id": updated.id, "hand_raised": False},
    )
    return updated


@router.post("/{meeting_code}/lower-all-hands")
async def lower_all_hands(
    meeting_code: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, int]:
    """Lower all raised hands in the meeting (host-only)."""
    has_header_auth = bool(authorization) or bool(x_host_secret)
    user_id = _resolve_cookie_user_id(db, request, settings, require_csrf=not has_header_auth)
    ctx = host_service.authorize_host(
        db, meeting_code, authorization, x_host_secret, settings, user_id=user_id
    )
    updated_list = host_service.lower_all_hands(db, ctx.meeting)
    normalized_code = normalize_meeting_code(meeting_code)
    for item in updated_list:
        await room_manager.broadcast(
            normalized_code,
            "hand_state_updated",
            {"participant_id": item.id, "hand_raised": False},
        )
    return {"lowered_count": len(updated_list)}


@router.get("/{meeting_code}/chat", response_model=list[ChatMessagePublic])
def get_chat_history(
    meeting_code: str,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> list[ChatMessagePublic]:
    """Retrieve authorized public and private chat history for the authenticated participant."""
    from sqlalchemy import select
    from app.models.meeting import Meeting
    from app.models.participant import Participant

    token = None
    if authorization:
        parts = authorization.strip().split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            token = parts[1].strip()
    if not token:
        raise ApiError(401, "UNAUTHORIZED", "Participant Bearer token is required.")

    normalized_code = normalize_meeting_code(meeting_code)
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
    if not meeting:
        raise ApiError(404, "MEETING_NOT_FOUND", "No meeting exists with the provided ID.")
    if meeting_service.evaluate_meeting_lifecycle(db, meeting):
        db.commit()
    if meeting.status in ("ended", "expired", "cancelled"):
        raise ApiError(410, f"MEETING_{meeting.status.upper()}", f"This meeting is {meeting.status}.")

    token_hash = meeting_service.hash_secret(token, pepper=settings.host_auth_pepper)
    participant = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.participant_token_hash == token_hash,
            Participant.status == "joined",
        )
    )
    if not participant:
        raise ApiError(403, "FORBIDDEN_CHAT", "Active participant session required.")

    return chat_service.list_authorized_chat_history(db, meeting.id, participant.id)
