"""LiveKit Cloud JWT minting and optional server-side room/track controls."""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import timedelta
import logging
from typing import Any, Literal, Protocol, TypeVar

import aiohttp
from livekit import api

from app.config import Settings
from app.schemas.meeting import LiveKitJoinInfo

logger = logging.getLogger(__name__)

T = TypeVar("T")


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


def livekit_identity(participant_id: str, generation: int) -> str:
    """LiveKit identity for one media authorization generation of a participant.

    Generation-specific identities let the server remove a stale connection ("<id>:<old>") without
    ever touching the replacement connection ("<id>:<new>"), because LiveKit removes by identity.
    """
    return f"{participant_id}:{generation}"


def parse_livekit_identity(identity: str) -> tuple[str, int | None]:
    """Return (participant_id, generation). Legacy identities without a suffix are generation 0;
    a malformed suffix yields generation None (never authorized)."""
    base, sep, suffix = identity.rpartition(":")
    if not sep:
        return identity, 0
    if not suffix.isdigit() or not base:
        return identity, None
    return base, int(suffix)


def _allowed_grant_sources(
    allow_unmute: bool,
    allow_video: bool,
    allow_screen_share: bool,
) -> list[str]:
    sources: list[str] = []
    if allow_unmute:
        sources.append("microphone")
    if allow_video:
        sources.append("camera")
    if allow_screen_share:
        sources.extend(["screen_share", "screen_share_audio"])
    return sources


def _allowed_proto_sources(
    allow_unmute: bool,
    allow_video: bool,
    allow_screen_share: bool,
) -> list[api.TrackSource]:
    sources: list[api.TrackSource] = []
    if allow_unmute:
        sources.append(api.TrackSource.MICROPHONE)
    if allow_video:
        sources.append(api.TrackSource.CAMERA)
    if allow_screen_share:
        sources.extend([api.TrackSource.SCREEN_SHARE, api.TrackSource.SCREEN_SHARE_AUDIO])
    return sources


def build_livekit_join_info(
    settings: Settings,
    meeting_code: str,
    identity: str,
    display_name: str,
    is_host: bool,  # Kept in signature for audit/logging; never grants room_admin to browser JWTs
    *,
    allow_unmute: bool = True,
    allow_video: bool = True,
    allow_screen_share: bool = True,
) -> LiveKitJoinInfo:
    """Mint a short-lived LiveKit participant JWT when LiveKit credentials are configured.

    Browser-issued participant tokens never receive room_admin privileges; host authority is
    enforced strictly by FastAPI using server-side LiveKit API credentials.
    Non-host tokens reflect current meeting publish-source policies.
    """
    if not settings.livekit_configured:
        return LiveKitJoinInfo(enabled=False, url=None, token=None)

    if is_host:
        can_publish = True
        can_publish_sources: list[str] | None = None
    else:
        allowed_sources = _allowed_grant_sources(allow_unmute, allow_video, allow_screen_share)
        can_publish = len(allowed_sources) > 0
        can_publish_sources = allowed_sources if can_publish else []

    grants = api.VideoGrants(
        room_join=True,
        room=meeting_code,
        can_publish=can_publish,
        can_subscribe=True,
        can_publish_data=True,
        can_publish_sources=can_publish_sources,
        can_update_own_metadata=False,
        room_admin=False,
        room_create=False,
    )

    ttl_minutes = max(1, settings.livekit_token_ttl_minutes)
    jwt_token = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(identity)
        .with_name(display_name)
        .with_ttl(timedelta(minutes=ttl_minutes))
        .with_grants(grants)
        .to_jwt()
    )

    logger.debug(
        "Issued LiveKit token for meeting=%s identity=%s is_host=%s",
        meeting_code,
        identity,
        is_host,
    )

    return LiveKitJoinInfo(
        enabled=True,
        url=settings.livekit_url.strip(),
        token=jwt_token,
    )


# ---------------------------------------------------------------------------
# Server-side LiveKit operations with honest results and bounded retries
# ---------------------------------------------------------------------------

# "removed": at least one connection was removed; "not_connected": LiveKit confirmed there was
# nothing to remove (NOT_FOUND); "failed": the operation could not be confirmed and must be
# retried later (the reconciliation sweep does this); "not_configured": LiveKit is disabled.
MediaResult = Literal["removed", "not_connected", "failed", "not_configured"]
RoomResult = Literal["deleted", "not_found", "failed", "not_configured"]

TRANSIENT_TWIRP_CODES = {
    "unavailable",
    "internal",
    "deadline_exceeded",
    "resource_exhausted",
    "unknown",
    "aborted",
}
RETRY_DELAYS_SECONDS: tuple[float, ...] = (0.25, 0.5, 1.0)


class LiveKitClient(Protocol):
    """The subset of livekit.api.LiveKitAPI used here (lets tests inject a fake)."""

    room: Any

    async def aclose(self) -> None: ...


def _default_client_factory(settings: Settings) -> LiveKitClient:
    return api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )


# Replaced in tests; production always uses the real SDK client.
client_factory: Callable[[Settings], LiveKitClient] = _default_client_factory


def is_not_found(exc: BaseException) -> bool:
    return isinstance(exc, api.TwirpError) and exc.code == "not_found"


def is_transient(exc: BaseException) -> bool:
    if isinstance(exc, api.TwirpError):
        return exc.code in TRANSIENT_TWIRP_CODES or exc.status >= 500
    return isinstance(exc, (aiohttp.ClientError, asyncio.TimeoutError, ConnectionError))


async def call_with_retries(operation: Callable[[], Awaitable[T]]) -> T:
    """Run a LiveKit call, retrying only transient failures. NOT_FOUND and permanent errors
    (PERMISSION_DENIED, UNAUTHENTICATED, INVALID_ARGUMENT, ...) are raised immediately."""
    attempts = len(RETRY_DELAYS_SECONDS) + 1
    for attempt in range(attempts):
        try:
            return await operation()
        except Exception as exc:
            if is_not_found(exc) or not is_transient(exc) or attempt == attempts - 1:
                raise
            await asyncio.sleep(RETRY_DELAYS_SECONDS[attempt])
    raise AssertionError("unreachable")


@asynccontextmanager
async def _client_scope(settings: Settings, client: LiveKitClient | None) -> AsyncIterator[LiveKitClient]:
    if client is not None:
        yield client
        return
    owned = client_factory(settings)
    try:
        yield owned
    finally:
        await owned.aclose()


def _describe(exc: BaseException) -> str:
    code = getattr(exc, "code", None)
    return f"{type(exc).__name__}({code})" if code else type(exc).__name__


async def remove_livekit_identity(
    settings: Settings,
    meeting_code: str,
    identity: str,
    client: LiveKitClient | None = None,
) -> MediaResult:
    """Remove exactly one LiveKit identity (one generation) from a room. Idempotent."""
    if not settings.livekit_configured:
        return "not_configured"
    async with _client_scope(settings, client) as lk:
        try:
            await call_with_retries(
                lambda: lk.room.remove_participant(
                    api.RoomParticipantIdentity(room=meeting_code, identity=identity)
                )
            )
            return "removed"
        except Exception as exc:
            if is_not_found(exc):
                return "not_connected"
            logger.warning(
                "LiveKit removal failed room=%s identity=%s error=%s", meeting_code, identity, _describe(exc)
            )
            return "failed"


async def list_participant_identities(
    settings: Settings, meeting_code: str, participant_id: str, client: LiveKitClient
) -> list[Any]:
    """Return ParticipantInfo for every generation of a participant in a room.

    Raises on API errors (never treated as "nobody connected"); a missing room returns [].
    """
    try:
        listing = await call_with_retries(
            lambda: client.room.list_participants(api.ListParticipantsRequest(room=meeting_code))
        )
    except Exception as exc:
        if is_not_found(exc):
            return []
        raise
    return [p for p in listing.participants if parse_livekit_identity(p.identity)[0] == participant_id]


async def remove_livekit_participant(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
    client: LiveKitClient | None = None,
) -> MediaResult:
    """Remove every connection (all generations) of a participant from a room.

    Returns "failed" whenever any step cannot be confirmed; the reconciliation sweep retries.
    """
    if not settings.livekit_configured:
        return "not_configured"
    async with _client_scope(settings, client) as lk:
        try:
            infos = await list_participant_identities(settings, meeting_code, participant_id, lk)
        except Exception as exc:
            logger.warning(
                "LiveKit participant listing failed room=%s participant=%s error=%s",
                meeting_code,
                participant_id,
                _describe(exc),
            )
            return "failed"
        if not infos:
            return "not_connected"
        results = [await remove_livekit_identity(settings, meeting_code, p.identity, client=lk) for p in infos]
        if "failed" in results:
            return "failed"
        return "removed" if "removed" in results else "not_connected"


async def mute_livekit_participant_audio(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
) -> MediaResult:
    """Server-side mute of a participant's published audio tracks (all generations)."""
    if not settings.livekit_configured:
        return "not_configured"
    async with _client_scope(settings, None) as lk:
        try:
            infos = await list_participant_identities(settings, meeting_code, participant_id, lk)
            muted_any = False
            for info in infos:
                for track in getattr(info, "tracks", []):
                    # TrackType.AUDIO == 0 in LiveKit protobuf
                    if getattr(track, "type", None) == 0 and getattr(track, "sid", None):
                        await call_with_retries(
                            lambda identity=info.identity, sid=track.sid: lk.room.mute_published_track(
                                api.MuteRoomTrackRequest(
                                    room=meeting_code, identity=identity, track_sid=sid, muted=True
                                )
                            )
                        )
                        muted_any = True
            return "removed" if muted_any else "not_connected"
        except Exception as exc:
            logger.warning(
                "LiveKit mute failed room=%s participant=%s error=%s", meeting_code, participant_id, _describe(exc)
            )
            return "failed"


async def sync_meeting_media_permissions(
    settings: Settings,
    meeting_code: str,
    host_participant_ids: set[str],
    *,
    allow_unmute: bool,
    allow_video: bool,
    allow_screen_share: bool,
    client: LiveKitClient | None = None,
) -> MediaResult:
    """Enforce allow_unmute, allow_video, and allow_screen_share at the LiveKit SFU layer.

    Updates non-host participants' can_publish_sources via RoomServiceClient.update_participant
    and mutes any active published tracks whose source is now disallowed.
    """
    if not settings.livekit_configured:
        return "not_configured"

    proto_sources = _allowed_proto_sources(allow_unmute, allow_video, allow_screen_share)
    permission = api.ParticipantPermission(
        can_subscribe=True,
        can_publish=len(proto_sources) > 0,
        can_publish_data=True,
        can_publish_sources=proto_sources,
    )

    async with _client_scope(settings, client) as lk:
        try:
            listing = await call_with_retries(
                lambda: lk.room.list_participants(api.ListParticipantsRequest(room=meeting_code))
            )
        except Exception as exc:
            if is_not_found(exc):
                return "not_connected"
            logger.warning(
                "LiveKit list_participants failed during policy sync room=%s error=%s",
                meeting_code,
                _describe(exc),
            )
            return "failed"

        updated_any = False
        failed_any = False
        for info in listing.participants:
            participant_id, _gen = parse_livekit_identity(info.identity)
            if participant_id in host_participant_ids:
                continue
            try:
                await call_with_retries(
                    lambda identity=info.identity: lk.room.update_participant(
                        api.UpdateParticipantRequest(
                            room=meeting_code,
                            identity=identity,
                            permission=permission,
                        )
                    )
                )
                updated_any = True
            except Exception as exc:
                if not is_not_found(exc):
                    failed_any = True
                    logger.warning(
                        "LiveKit update_participant failed room=%s identity=%s error=%s",
                        meeting_code,
                        info.identity,
                        _describe(exc),
                    )
                    continue

            for track in getattr(info, "tracks", []):
                sid = getattr(track, "sid", None)
                source = getattr(track, "source", None)
                track_type = getattr(track, "type", None)
                if not sid:
                    continue
                should_mute = (
                    (not allow_unmute and (source == api.TrackSource.MICROPHONE or track_type == 0))
                    or (not allow_video and source == api.TrackSource.CAMERA)
                    or (
                        not allow_screen_share
                        and source in (api.TrackSource.SCREEN_SHARE, api.TrackSource.SCREEN_SHARE_AUDIO)
                    )
                )
                if should_mute:
                    try:
                        await call_with_retries(
                            lambda identity=info.identity, track_sid=sid: lk.room.mute_published_track(
                                api.MuteRoomTrackRequest(
                                    room=meeting_code,
                                    identity=identity,
                                    track_sid=track_sid,
                                    muted=True,
                                )
                            )
                        )
                    except Exception as exc:
                        if not is_not_found(exc):
                            failed_any = True
                            logger.warning(
                                "LiveKit policy track mute failed room=%s identity=%s sid=%s error=%s",
                                meeting_code,
                                info.identity,
                                sid,
                                _describe(exc),
                            )

        if failed_any:
            return "failed"
        return "removed" if updated_any else "not_connected"


async def delete_livekit_room(
    settings: Settings,
    meeting_code: str,
    client: LiveKitClient | None = None,
) -> RoomResult:
    """Delete a LiveKit room. Idempotent: an already-missing room is reported as "not_found"."""
    if not settings.livekit_configured:
        return "not_configured"
    async with _client_scope(settings, client) as lk:
        try:
            await call_with_retries(lambda: lk.room.delete_room(api.DeleteRoomRequest(room=meeting_code)))
            return "deleted"
        except Exception as exc:
            if is_not_found(exc):
                return "not_found"
            logger.warning("LiveKit room deletion failed room=%s error=%s", meeting_code, _describe(exc))
            return "failed"
