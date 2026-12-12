"""Signed LiveKit webhook receiver that enforces meeting lifecycle on the media layer.

Configure this endpoint in the LiveKit Cloud project (Settings -> Webhooks) as
``https://<backend>/api/v1/livekit/webhook``. LiveKit signs each request with the project's
API key/secret; unsigned or tampered requests are rejected with 401.
"""

import logging

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.config import Settings, get_app_settings
from app.database import get_db
from app.services.errors import ApiError
from app.models.meeting import utc_now
from app.services.livekit_service import (
    LiveKitWebhookError,
    delete_livekit_room,
    parse_livekit_webhook,
    remove_livekit_identity,
)
from app.services.media_enforcement import decide_enforcement_action, find_owned_meeting
from app.services.media_reconciler import mark_room_closed, rearm_room, room_close_is_safe

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/livekit", tags=["livekit"])


@router.post("/webhook")
async def livekit_webhook(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> JSONResponse:
    """Verify a LiveKit webhook and evict media sessions the backend no longer authorizes.

    Idempotent: decisions are recomputed from the database, so duplicate deliveries are harmless.
    Webhooks are not relied on exclusively; the reconciliation sweep repairs missed or failed
    enforcement. A failed enforcement action returns 502 instead of claiming success.
    """
    if not settings.livekit_configured:
        raise ApiError(503, "LIVEKIT_NOT_CONFIGURED", "LiveKit is not configured on this server.")

    body = (await request.body()).decode("utf-8")
    try:
        event = parse_livekit_webhook(settings, body, authorization)
    except LiveKitWebhookError:
        raise ApiError(401, "WEBHOOK_SIGNATURE_INVALID", "Invalid LiveKit webhook signature.")

    room_name = event.room.name if event.HasField("room") else ""
    identity = event.participant.identity if event.HasField("participant") else None

    action = decide_enforcement_action(db, event.event, room_name, identity, settings)
    outcome = "none"
    if action == "delete_room":
        meeting = find_owned_meeting(db, room_name)
        session_factory = request.app.state.session_local
        if meeting is not None:
            # The room evidently exists: keep the meeting eligible for reconciliation.
            rearm_room(session_factory, meeting.id)
        logger.info("LiveKit webhook %s: deleting room=%s (event=%s)", event.id, room_name, event.event)
        outcome = await delete_livekit_room(settings, room_name)
        if meeting is not None and outcome in ("deleted", "not_found") and room_close_is_safe(
            meeting, utc_now(), settings
        ):
            mark_room_closed(session_factory, meeting.id, utc_now())
    elif action == "remove_participant" and identity:
        logger.info(
            "LiveKit webhook %s: removing identity=%s room=%s (event=%s)", event.id, identity, room_name, event.event
        )
        outcome = await remove_livekit_identity(settings, room_name, identity)

    status_code = 502 if outcome == "failed" else 200
    return JSONResponse(status_code=status_code, content={"action": action, "outcome": outcome})
