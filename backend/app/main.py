"""FastAPI application entrypoint, lifespan, CORS, and health endpoint."""

import asyncio
from contextlib import asynccontextmanager, suppress
import logging

from fastapi import Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.config import Settings, get_app_settings, get_settings
from app.database import (
    check_db_connection,
    create_db_engine,
    create_session_factory,
    get_db,
    init_db,
)
from app.realtime.room_manager import RoomManager
from app.routers.auth import router as auth_router
from app.routers.livekit_webhook import router as livekit_webhook_router
from app.routers.meetings import router as meetings_router
from app.routers.ws import router as ws_router
from app.services import media_reconciler
from app.services.auth_service import SlidingWindowRateLimiter
from app.services.meeting_service import (
    end_expired_active_meetings,
    reconcile_stale_participants,
)

logger = logging.getLogger(__name__)


async def _run_meeting_expiry_sweep(
    settings: Settings,
    session_local,
    room_manager: RoomManager,
) -> None:
    """Periodically auto-end active meetings that exceeded default_meeting_max_duration_minutes."""
    interval = settings.meeting_expiry_sweep_interval_seconds
    max_minutes = settings.default_meeting_max_duration_minutes
    while True:
        await asyncio.sleep(interval)
        try:
            with session_local() as db:
                ended_codes = end_expired_active_meetings(db, max_active_minutes=max_minutes)
            for code in ended_codes:
                logger.info("Auto-ended meeting %s after %s minutes", code, max_minutes)
                await room_manager.broadcast(
                    code,
                    {
                        "type": "meeting_ended",
                        "meeting_code": code,
                        "ended_by": f"System ({max_minutes}-minute limit reached)",
                    },
                )
                await room_manager.close_room(
                    code,
                    code=4010,
                    reason="Meeting ended: maximum duration reached",
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Meeting expiry sweep failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize DB, reconcile stale participants, and dispose resources on shutdown."""
    settings: Settings = app.state.settings
    init_db(app.state.engine)
    with app.state.session_local() as db:
        reconcile_stale_participants(db)
        if settings.default_meeting_max_duration_minutes > 0:
            end_expired_active_meetings(
                db, max_active_minutes=settings.default_meeting_max_duration_minutes
            )
    # Compare this fingerprint across instances: all must share one SESSION_TOKEN_SECRET.
    logger.info("Session token secret fingerprint: %s", settings.session_secret_fingerprint)

    reconciler: asyncio.Task[None] | None = None
    if settings.livekit_configured and settings.livekit_reconcile_interval_seconds > 0:
        reconciler = asyncio.create_task(
            media_reconciler.run_reconciler(settings, app.state.session_local),
            name="livekit-reconciler",
        )
    app.state.reconciler_task = reconciler

    expiry_sweep: asyncio.Task[None] | None = None
    if (
        settings.default_meeting_max_duration_minutes > 0
        and settings.meeting_expiry_sweep_interval_seconds > 0
    ):
        expiry_sweep = asyncio.create_task(
            _run_meeting_expiry_sweep(settings, app.state.session_local, app.state.room_manager),
            name="meeting-expiry-sweep",
        )
    app.state.expiry_sweep_task = expiry_sweep
    try:
        yield
    finally:
        if expiry_sweep is not None:
            expiry_sweep.cancel()
            with suppress(asyncio.CancelledError):
                await expiry_sweep
        if reconciler is not None:
            reconciler.cancel()
            with suppress(asyncio.CancelledError):
                await reconciler
        await app.state.room_manager.close_all()
        app.state.engine.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    """Construct and configure a FastAPI application instance with isolated state."""
    resolved_settings = settings or get_settings()
    app_engine = create_db_engine(resolved_settings.database_url)
    session_factory = create_session_factory(app_engine)

    app = FastAPI(
        title="Zoom-Clone API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.engine = app_engine
    app.state.session_local = session_factory
    app.state.room_manager = RoomManager()
    app.state.auth_rate_limiter = SlidingWindowRateLimiter()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(RequestValidationError)
    async def _validation_exception_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=400,
            content={
                "detail": {
                    "code": "VALIDATION_ERROR",
                    "message": "Invalid request payload.",
                    "errors": jsonable_encoder(exc.errors()),
                }
            },
        )

    @app.get("/health")
    def health(
        db: Session = Depends(get_db),
        app_settings: Settings = Depends(get_app_settings),
    ) -> dict[str, object]:
        check_db_connection(db)
        return {
            "status": "ok",
            "database": "connected",
            "livekit_configured": app_settings.livekit_configured,
        }

    app.include_router(auth_router)
    app.include_router(meetings_router)
    app.include_router(ws_router)
    app.include_router(livekit_webhook_router)
    return app


app = create_app()
