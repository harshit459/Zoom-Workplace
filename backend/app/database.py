"""SQLAlchemy engine, SQLite PRAGMA setup, and session management."""

from collections.abc import Generator
from typing import Any

from fastapi import Request
from sqlalchemy import Engine, create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


def _is_sqlite(url: str) -> bool:
    return url.startswith("sqlite")


def create_db_engine(database_url: str | None = None) -> Engine:
    """Create a SQLAlchemy engine configured for SQLite WAL & concurrency."""
    url = database_url or get_settings().database_url
    connect_args: dict[str, Any] = {}
    if _is_sqlite(url):
        connect_args["check_same_thread"] = False

    engine = create_engine(url, connect_args=connect_args, future=True)

    if _is_sqlite(url):
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA busy_timeout=5000;")
            cursor.close()

    return engine


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    """Create a scoped sessionmaker bound to the provided engine."""
    return sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)


def _ensure_meetings_workspace_column(target_engine: Engine) -> None:
    """Idempotently add owner_workspace_hash to existing SQLite meetings tables."""
    inspector = inspect(target_engine)
    if "meetings" not in inspector.get_table_names():
        return
    columns = {col["name"] for col in inspector.get_columns("meetings")}
    if "owner_workspace_hash" not in columns:
        with target_engine.begin() as conn:
            conn.execute(text("ALTER TABLE meetings ADD COLUMN owner_workspace_hash VARCHAR(64);"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_meetings_owner_workspace "
                    "ON meetings (owner_workspace_hash);"
                )
            )


_PARTICIPANT_ADDITIVE_COLUMNS: tuple[tuple[str, str], ...] = (
    ("rejoin_token_hash", "VARCHAR(64)"),
    ("device_key_hash", "VARCHAR(64)"),
    ("session_generation", "INTEGER NOT NULL DEFAULT 0"),
    ("session_issued_at", "DATETIME"),
    ("join_replay_hash", "VARCHAR(64)"),
    ("disconnected_at", "DATETIME"),
)


def _ensure_participant_security_columns(target_engine: Engine) -> None:
    """Idempotently add session/media security columns to existing participants tables.

    Every column is nullable or has a constant default, so SQLite can add it in place without a
    table rebuild and existing rows are preserved (existing rows start at generation 0).
    """
    inspector = inspect(target_engine)
    tables = inspector.get_table_names()
    if "meetings" in tables:
        meeting_columns = {col["name"] for col in inspector.get_columns("meetings")}
        if "media_room_closed_at" not in meeting_columns:
            with target_engine.begin() as conn:
                conn.execute(text("ALTER TABLE meetings ADD COLUMN media_room_closed_at DATETIME;"))
    if "participants" not in tables:
        return
    columns = {col["name"] for col in inspector.get_columns("participants")}
    with target_engine.begin() as conn:
        for name, ddl in _PARTICIPANT_ADDITIVE_COLUMNS:
            if name not in columns:
                conn.execute(text(f"ALTER TABLE participants ADD COLUMN {name} {ddl};"))
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_participants_meeting_device "
                "ON participants (meeting_id, device_key_hash);"
            )
        )


def init_db(target_engine: Engine) -> None:
    """Create all database tables on the provided engine and apply additive migrations."""
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=target_engine)
    _ensure_meetings_workspace_column(target_engine)
    _ensure_participant_security_columns(target_engine)


def check_db_connection(db: Session) -> bool:
    """Verify database connectivity for health checks."""
    db.execute(text("SELECT 1"))
    return True


def get_db(request: Request) -> Generator[Session, None, None]:
    """FastAPI dependency yielding a session from the app instance's configured engine."""
    session_factory: sessionmaker[Session] = request.app.state.session_local
    db = session_factory()
    try:
        yield db
    finally:
        db.close()
