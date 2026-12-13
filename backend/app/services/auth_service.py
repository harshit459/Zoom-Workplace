"""Account authentication, Argon2id hashing, HttpOnly cookie sessions, CSRF, Origin, and rate limiting."""

from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
import threading
import time

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.meeting import utc_now
from app.models.user import User
from app.models.user_session import UserSession
from app.services.errors import ApiError

SESSION_COOKIE_NAME = "zw_session"
SESSION_TTL_DAYS = 14
LAST_USED_THROTTLE_SECONDS = 300
RATE_LIMIT_WINDOW_SECONDS = 300
RATE_LIMIT_MAX_ATTEMPTS = 10

_hasher = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=1)
# Precomputed dummy Argon2id hash so unknown-email login attempts perform comparable work.
_DUMMY_PASSWORD_HASH = _hasher.hash("dummy-timing-equalization-password-do-not-use")


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _hash_token(token: str, pepper: str) -> str:
    return hashlib.sha256(f"{pepper}{token}".encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


class SlidingWindowRateLimiter:
    """Simple in-memory sliding-window rate limiter safe for single-worker Railway deployments."""

    def __init__(self, max_attempts: int = RATE_LIMIT_MAX_ATTEMPTS, window_seconds: int = RATE_LIMIT_WINDOW_SECONDS) -> None:
        self._max_attempts = max_attempts
        self._window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def check_and_record(self, key: str) -> None:
        now = time.monotonic()
        cutoff = now - self._window_seconds
        with self._lock:
            dq = self._buckets.setdefault(key, deque())
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= self._max_attempts:
                retry_after = max(1, int(self._window_seconds - (now - dq[0])))
                raise ApiError(
                    429,
                    "RATE_LIMITED",
                    f"Too many attempts. Please wait {retry_after} seconds and try again.",
                )
            dq.append(now)

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


def get_trusted_client_ip(request: Request, settings: Settings) -> str:
    """Extract client IP safely behind Railway's reverse proxy.

    When running in production, take the rightmost hop from X-Forwarded-For rather than the
    spoofable leftmost client-supplied address.
    """
    if settings.is_production:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            if parts:
                return parts[-1]
    return request.client.host if request.client else "unknown"


def validate_origin(request: Request, settings: Settings) -> None:
    """Strictly validate the Origin header on auth and cookie-authenticated mutations."""
    origin = request.headers.get("origin")
    if origin is None:
        return
    normalized = origin.strip().rstrip("/")
    allowed = {o.strip().rstrip("/") for o in settings.cors_origins}
    if normalized not in allowed:
        raise ApiError(403, "ORIGIN_NOT_ALLOWED", "Request origin is not allowed.")


def set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    """Attach host-only HttpOnly session cookie (Domain intentionally omitted)."""
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_TTL_DAYS * 86400,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response, settings: Settings) -> None:
    """Clear the host-only HttpOnly session cookie."""
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        path="/",
    )


@dataclass
class AuthenticatedContext:
    user: User
    session: UserSession


def _create_session(
    db: Session,
    user: User,
    settings: Settings,
    user_agent: str | None = None,
) -> tuple[UserSession, str, str]:
    now = utc_now()
    raw_session_token = secrets.token_urlsafe(32)
    raw_csrf_token = secrets.token_urlsafe(32)
    session = UserSession(
        user_id=user.id,
        session_token_hash=_hash_token(raw_session_token, settings.host_auth_pepper),
        csrf_token_hash=_hash_token(raw_csrf_token, settings.host_auth_pepper),
        user_agent=(user_agent or "")[:255] or None,
        created_at=now,
        last_used_at=now,
        expires_at=now + timedelta(days=SESSION_TTL_DAYS),
        revoked_at=None,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session, raw_session_token, raw_csrf_token


def signup_user(
    db: Session,
    name: str,
    email: str,
    password: str,
    settings: Settings,
    user_agent: str | None = None,
) -> tuple[User, str, str]:
    """Create a new account and session. Raises 409 Conflict on duplicate email."""
    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise ApiError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists.")

    user = User(
        name=name,
        email=email,
        password_hash=hash_password(password),
        is_active=True,
        email_verified=False,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ApiError(
            409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists."
        ) from exc
    db.refresh(user)
    _session, raw_session_token, raw_csrf_token = _create_session(db, user, settings, user_agent)
    return user, raw_session_token, raw_csrf_token


def login_user(
    db: Session,
    email: str,
    password: str,
    settings: Settings,
    user_agent: str | None = None,
) -> tuple[User, str, str]:
    """Authenticate an account with generic anti-enumeration error messages."""
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        verify_password(password, _DUMMY_PASSWORD_HASH)
        raise ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.")

    if not verify_password(password, user.password_hash) or not user.is_active:
        raise ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.")

    _session, raw_session_token, raw_csrf_token = _create_session(db, user, settings, user_agent)
    return user, raw_session_token, raw_csrf_token


def get_optional_auth_context(
    db: Session,
    request: Request,
    settings: Settings,
) -> AuthenticatedContext | None:
    """Resolve the current account session from the HttpOnly cookie, or None in Guest Mode."""
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw_token:
        return None
    token_hash = _hash_token(raw_token, settings.host_auth_pepper)
    session = db.scalar(select(UserSession).where(UserSession.session_token_hash == token_hash))
    if session is None or session.revoked_at is not None:
        return None

    now = utc_now()
    expires_at = _as_utc(session.expires_at)
    if expires_at is None or expires_at <= now:
        return None

    user = db.get(User, session.user_id)
    if user is None or not user.is_active:
        return None

    last_used = _as_utc(session.last_used_at)
    if last_used is None or (now - last_used).total_seconds() >= LAST_USED_THROTTLE_SECONDS:
        session.last_used_at = now
        db.commit()

    return AuthenticatedContext(user=user, session=session)


def require_auth_context(
    db: Session,
    request: Request,
    settings: Settings,
) -> AuthenticatedContext:
    """Require a valid account session cookie; raises 401 otherwise."""
    ctx = get_optional_auth_context(db, request, settings)
    if ctx is None:
        raise ApiError(401, "UNAUTHENTICATED", "Authentication required.")
    return ctx


def verify_csrf(request: Request, ctx: AuthenticatedContext, settings: Settings) -> None:
    """Verify the X-CSRF-Token header against the session's hashed CSRF token."""
    provided = request.headers.get("x-csrf-token", "").strip()
    if not provided:
        raise ApiError(403, "CSRF_INVALID", "Missing CSRF token.")
    provided_hash = _hash_token(provided, settings.host_auth_pepper)
    if not hmac.compare_digest(provided_hash, ctx.session.csrf_token_hash):
        raise ApiError(403, "CSRF_INVALID", "Invalid CSRF token.")


def rotate_csrf_for_me(db: Session, ctx: AuthenticatedContext, settings: Settings) -> str:
    """Issue a fresh CSRF token bound to the current session (e.g. on page reload GET /auth/me)."""
    raw_csrf = secrets.token_urlsafe(32)
    ctx.session.csrf_token_hash = _hash_token(raw_csrf, settings.host_auth_pepper)
    db.commit()
    return raw_csrf


def logout_session(db: Session, ctx: AuthenticatedContext) -> None:
    """Revoke the current server-side session."""
    ctx.session.revoked_at = utc_now()
    db.commit()


def update_user_profile(db: Session, user: User, name: str) -> User:
    """Update the authenticated user's display name."""
    user.name = name
    user.updated_at = utc_now()
    db.commit()
    db.refresh(user)
    return user


def change_user_password(
    db: Session,
    ctx: AuthenticatedContext,
    current_password: str,
    new_password: str,
    settings: Settings,
    user_agent: str | None = None,
) -> tuple[str, str]:
    """Verify current password, update hash, revoke all prior sessions, and issue a fresh one."""
    user = ctx.user
    if not verify_password(current_password, user.password_hash):
        raise ApiError(401, "INVALID_CREDENTIALS", "Current password is incorrect.")
    if current_password == new_password:
        raise ApiError(400, "SAME_PASSWORD", "New password must be different from the current password.")

    now = utc_now()
    user.password_hash = hash_password(new_password)
    user.updated_at = now

    active_sessions = db.scalars(
        select(UserSession).where(
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
        )
    ).all()
    for sess in active_sessions:
        sess.revoked_at = now
    db.commit()

    _new_session, raw_session_token, raw_csrf_token = _create_session(db, user, settings, user_agent)
    return raw_session_token, raw_csrf_token


def deactivate_user_account(db: Session, user: User) -> None:
    """Deactivate an account without hard-deleting rows so owned meetings are never orphaned."""
    now = utc_now()
    user.is_active = False
    user.updated_at = now
    active_sessions = db.scalars(
        select(UserSession).where(
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
        )
    ).all()
    for sess in active_sessions:
        sess.revoked_at = now
    db.commit()
