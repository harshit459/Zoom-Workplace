"""REST API routes for optional account authentication and profile management."""

from fastapi import APIRouter, Depends, Header, Request, Response, status
from sqlalchemy.orm import Session

from app.config import Settings, get_app_settings
from app.database import get_db
from app.schemas.auth import (
    AuthResponse,
    ChangePasswordRequest,
    ClaimWorkspaceRequest,
    ClaimWorkspaceResponse,
    LoginRequest,
    SignupRequest,
    StatusResponse,
    UpdateProfileRequest,
    UserPublic,
    UserResponse,
)
from app.services import auth_service, meeting_service
from app.services.errors import ApiError

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _get_rate_limiter(request: Request) -> auth_service.SlidingWindowRateLimiter:
    return request.app.state.auth_rate_limiter


@router.post("/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: SignupRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    limiter: auth_service.SlidingWindowRateLimiter = Depends(_get_rate_limiter),
) -> AuthResponse:
    auth_service.validate_origin(request, settings)
    client_ip = auth_service.get_trusted_client_ip(request, settings)
    limiter.check_and_record(f"signup:ip:{client_ip}")
    limiter.check_and_record(f"signup:email:{payload.email}")

    user, raw_session, raw_csrf = auth_service.signup_user(
        db=db,
        name=payload.name,
        email=payload.email,
        password=payload.password,
        settings=settings,
        user_agent=request.headers.get("user-agent"),
    )
    auth_service.set_session_cookie(response, raw_session, settings)
    return AuthResponse(user=UserPublic.model_validate(user), csrf_token=raw_csrf)


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    limiter: auth_service.SlidingWindowRateLimiter = Depends(_get_rate_limiter),
) -> AuthResponse:
    auth_service.validate_origin(request, settings)
    client_ip = auth_service.get_trusted_client_ip(request, settings)
    limiter.check_and_record(f"login:ip:{client_ip}")
    limiter.check_and_record(f"login:email:{payload.email}")

    user, raw_session, raw_csrf = auth_service.login_user(
        db=db,
        email=payload.email,
        password=payload.password,
        settings=settings,
        user_agent=request.headers.get("user-agent"),
    )
    auth_service.set_session_cookie(response, raw_session, settings)
    return AuthResponse(user=UserPublic.model_validate(user), csrf_token=raw_csrf)


@router.post("/logout", response_model=StatusResponse)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> StatusResponse:
    auth_service.validate_origin(request, settings)
    ctx = auth_service.require_auth_context(db, request, settings)
    auth_service.verify_csrf(request, ctx, settings)
    auth_service.logout_session(db, ctx)
    auth_service.clear_session_cookie(response, settings)
    return StatusResponse(status="ok")


@router.get("/me", response_model=AuthResponse)
def get_me(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> AuthResponse:
    ctx = auth_service.require_auth_context(db, request, settings)
    csrf_token = auth_service.rotate_csrf_for_me(db, ctx, settings)
    return AuthResponse(user=UserPublic.model_validate(ctx.user), csrf_token=csrf_token)


@router.patch("/me", response_model=UserResponse)
def update_me(
    payload: UpdateProfileRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserResponse:
    auth_service.validate_origin(request, settings)
    ctx = auth_service.require_auth_context(db, request, settings)
    auth_service.verify_csrf(request, ctx, settings)
    user = auth_service.update_user_profile(db, ctx.user, payload.name)
    return UserResponse(user=UserPublic.model_validate(user))


@router.post("/change-password", response_model=AuthResponse)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> AuthResponse:
    auth_service.validate_origin(request, settings)
    ctx = auth_service.require_auth_context(db, request, settings)
    auth_service.verify_csrf(request, ctx, settings)
    raw_session, raw_csrf = auth_service.change_user_password(
        db=db,
        ctx=ctx,
        current_password=payload.current_password,
        new_password=payload.new_password,
        settings=settings,
        user_agent=request.headers.get("user-agent"),
    )
    auth_service.set_session_cookie(response, raw_session, settings)
    return AuthResponse(user=UserPublic.model_validate(ctx.user), csrf_token=raw_csrf)


@router.post("/claim-workspace", response_model=ClaimWorkspaceResponse)
def claim_workspace(
    payload: ClaimWorkspaceRequest,
    request: Request,
    x_workspace_key: str | None = Header(default=None, alias="X-Workspace-Key"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ClaimWorkspaceResponse:
    """Transfer guest meetings from X-Workspace-Key into the signed-in account."""
    auth_service.validate_origin(request, settings)
    ctx = auth_service.require_auth_context(db, request, settings)
    auth_service.verify_csrf(request, ctx, settings)
    if not payload.confirm:
        raise ApiError(
            400,
            "CONFIRMATION_REQUIRED",
            "Explicit confirmation is required to claim workspace meetings.",
        )
    claimed_count = meeting_service.claim_workspace_meetings(
        db=db,
        user_id=ctx.user.id,
        workspace_key=x_workspace_key,
        settings=settings,
    )
    return ClaimWorkspaceResponse(claimed_count=claimed_count)
