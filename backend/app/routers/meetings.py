"""REST API routes for meeting creation, scheduling, lookup, joining, and cancellation."""

from typing import Literal

from fastapi import APIRouter, Depends, Header, Query, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_app_settings
from app.database import get_db
from app.realtime.room_manager import RoomManager
from app.schemas.meeting import (
    CancelMeetingResponse,
    CreateInstantMeetingRequest,
    CreateMeetingResponse,
    JoinMeetingRequest,
    JoinMeetingResponse,
    MeetingListResponse,
    MeetingLookupResponse,
    ParticipantPublic,
    ScheduleMeetingRequest,
)
from app.services import host_service, meeting_service
from app.services.livekit_service import (
    delete_livekit_room,
    mute_livekit_participant_audio,
    remove_livekit_participant,
)
from app.services.meeting_service import normalize_meeting_code

router = APIRouter(prefix="/api/v1/meetings", tags=["meetings"])


@router.post("", response_model=CreateMeetingResponse, status_code=status.HTTP_201_CREATED)
def create_instant_meeting(
    payload: CreateInstantMeetingRequest,
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> CreateMeetingResponse:
    """Create an instant meeting scoped to X-Workspace-Key and return a one-time host_secret."""
    workspace_hash = meeting_service.require_workspace_hash(x_workspace_key, settings)
    summary, host_secret = meeting_service.create_instant_meeting(
        db, payload, settings, workspace_hash
    )
    return CreateMeetingResponse(meeting=summary, host_secret=host_secret)


@router.post("/schedule", response_model=CreateMeetingResponse, status_code=status.HTTP_201_CREATED)
def schedule_meeting(
    payload: ScheduleMeetingRequest,
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> CreateMeetingResponse:
    """Schedule a future meeting scoped to X-Workspace-Key and return a one-time host_secret."""
    workspace_hash = meeting_service.require_workspace_hash(x_workspace_key, settings)
    summary, host_secret = meeting_service.schedule_meeting(
        db, payload, settings, workspace_hash
    )
    return CreateMeetingResponse(meeting=summary, host_secret=host_secret)


@router.get("", response_model=MeetingListResponse)
def list_meetings(
    filter: Literal["all", "upcoming", "recent"] = Query(default="all"),
    limit: int = Query(default=20, ge=1, le=50),
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MeetingListResponse:
    """List upcoming and recent meetings belonging to the caller's X-Workspace-Key."""
    workspace_hash = meeting_service.require_workspace_hash(x_workspace_key, settings)
    upcoming, recent = meeting_service.list_meetings(
        db, filter, limit, settings, workspace_hash
    )
    return MeetingListResponse(upcoming=upcoming, recent=recent)


@router.get("/lookup", response_model=MeetingLookupResponse)
def lookup_meeting(
    identifier: str = Query(..., min_length=1, max_length=64),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MeetingLookupResponse:
    """Validate a meeting by meeting_code or invite_token before joining."""
    return meeting_service.lookup_meeting(db, identifier, x_host_secret, settings)


@router.post("/{meeting_code}/join", response_model=JoinMeetingResponse)
def join_meeting(
    meeting_code: str,
    payload: JoinMeetingRequest,
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> JoinMeetingResponse:
    """Join an active meeting (or start a scheduled meeting as verified host).

    X-Workspace-Key is required (401 without it). It identifies a browser profile so that a
    participant removed by the host cannot rejoin from the same profile with a new session ID.
    It is NOT identity authentication: private windows, other browsers or a regenerated key
    bypass it. Stronger removal needs user accounts (Milestone B).
    """
    return meeting_service.join_meeting(
        db, meeting_code, payload, x_host_secret, settings, workspace_key=x_workspace_key
    )


@router.delete("/{meeting_code}", response_model=CancelMeetingResponse)
def cancel_meeting(
    meeting_code: str,
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> CancelMeetingResponse:
    """Cancel a scheduled meeting (host-only via X-Host-Secret)."""
    return meeting_service.cancel_scheduled_meeting(db, meeting_code, x_host_secret, settings)


def _get_room_manager(request: Request) -> RoomManager:
    return request.app.state.room_manager


@router.post("/{meeting_code}/mute-all")
async def mute_all_participants(
    meeting_code: str,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, int]:
    """Mute all non-host participants (host-only)."""
    ctx = host_service.authorize_host(db, meeting_code, authorization, x_host_secret, settings)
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
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> ParticipantPublic:
    """Mute a specific participant (host-only)."""
    ctx = host_service.authorize_host(db, meeting_code, authorization, x_host_secret, settings)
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
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, str]:
    """Remove a participant, invalidate their token, and close their WebSocket (host-only)."""
    ctx = host_service.authorize_host(db, meeting_code, authorization, x_host_secret, settings)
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
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_host_secret: str | None = Header(default=None, alias="X-Host-Secret"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    room_manager: RoomManager = Depends(_get_room_manager),
) -> dict[str, str]:
    """End a meeting for all participants and close all room WebSockets (host-only)."""
    ctx = host_service.authorize_host(db, meeting_code, authorization, x_host_secret, settings)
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
