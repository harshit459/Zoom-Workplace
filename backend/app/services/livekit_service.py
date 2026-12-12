"""LiveKit Cloud JWT minting and optional server-side room/track controls."""

import asyncio
from datetime import timedelta
import logging

from livekit import api

from app.config import Settings
from app.schemas.meeting import LiveKitJoinInfo

logger = logging.getLogger(__name__)


class LiveKitWebhookError(Exception):
    """Raised when a LiveKit webhook request fails signature or body-hash verification."""


def parse_livekit_webhook(settings: Settings, body: str, authorization: str | None) -> api.WebhookEvent:
    """Verify a LiveKit webhook (JWT signed with our API secret + body sha256) and parse it."""
    token = (authorization or "").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not token:
        raise LiveKitWebhookError("missing authorization")
    receiver = api.WebhookReceiver(
        api.TokenVerifier(settings.livekit_api_key.strip(), settings.livekit_api_secret.strip())
    )
    try:
        return receiver.receive(body, token)
    except Exception as exc:  # signature, expiry, hash mismatch or malformed body
        raise LiveKitWebhookError(str(exc)) from exc


def build_livekit_join_info(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
    display_name: str,
    is_host: bool,  # Kept in signature for audit/logging; never grants room_admin to browser JWTs
) -> LiveKitJoinInfo:
    """Mint a short-lived LiveKit participant JWT when LiveKit credentials are configured.

    Browser-issued participant tokens never receive room_admin privileges; host authority is
    enforced strictly by FastAPI using server-side LiveKit API credentials.
    """
    if not settings.livekit_configured:
        return LiveKitJoinInfo(enabled=False, url=None, token=None)

    grants = api.VideoGrants(
        room_join=True,
        room=meeting_code,
        can_publish=True,
        can_subscribe=True,
        can_publish_data=True,
        can_update_own_metadata=False,
        room_admin=False,
        room_create=False,
    )

    ttl_minutes = max(1, settings.livekit_token_ttl_minutes)
    jwt_token = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(participant_id)
        .with_name(display_name)
        .with_ttl(timedelta(minutes=ttl_minutes))
        .with_grants(grants)
        .to_jwt()
    )

    logger.debug(
        "Issued LiveKit token for meeting=%s participant=%s is_host=%s",
        meeting_code,
        participant_id,
        is_host,
    )

    return LiveKitJoinInfo(
        enabled=True,
        url=settings.livekit_url.strip(),
        token=jwt_token,
    )


async def mute_livekit_participant_audio(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
) -> None:
    """Best-effort server-side mute of published audio tracks when LiveKit Cloud is configured."""
    if not settings.livekit_configured:
        return

    lk_api = api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )
    try:
        info = await lk_api.room.get_participant(
            api.RoomParticipantIdentity(room=meeting_code, identity=participant_id)
        )
        for track in getattr(info, "tracks", []):
            # TrackType.AUDIO == 0 in LiveKit protobuf
            if getattr(track, "type", None) == 0 and getattr(track, "sid", None):
                await lk_api.room.mute_published_track(
                    api.MuteRoomTrackRequest(
                        room=meeting_code,
                        identity=participant_id,
                        track_sid=track.sid,
                        muted=True,
                    )
                )
    except Exception:
        logger.warning(
            "Failed to mute LiveKit audio tracks for participant=%s room=%s",
            participant_id,
            meeting_code,
        )
    finally:
        await lk_api.aclose()


async def remove_livekit_participant(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
) -> None:
    """Server-side LiveKit participant removal when configured (one retry on failure).

    A participant that is not currently connected yields an error from LiveKit, which is expected
    and logged at debug level after the retry. Reconnection attempts with a retained token are
    rejected separately by the LiveKit webhook handler.
    """
    if not settings.livekit_configured:
        return

    lk_api = api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )
    try:
        for attempt in range(2):
            try:
                await lk_api.room.remove_participant(
                    api.RoomParticipantIdentity(room=meeting_code, identity=participant_id)
                )
                return
            except Exception:
                if attempt == 0:
                    await asyncio.sleep(0.25)
                    continue
                logger.warning(
                    "Failed to remove participant=%s from LiveKit room=%s",
                    participant_id,
                    meeting_code,
                )
    finally:
        await lk_api.aclose()


async def delete_livekit_room(settings: Settings, meeting_code: str) -> None:
    """Best-effort server-side LiveKit room closure when configured."""
    if not settings.livekit_configured:
        return

    lk_api = api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )
    try:
        await lk_api.room.delete_room(api.DeleteRoomRequest(room=meeting_code))
    except Exception:
        logger.warning("Failed to delete LiveKit room=%s", meeting_code)
    finally:
        await lk_api.aclose()
