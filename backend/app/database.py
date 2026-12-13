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


_MEETING_POLICY_COLUMNS: tuple[tuple[str, str], ...] = (
    ("is_locked", "BOOLEAN NOT NULL DEFAULT 0"),
    ("waiting_room_enabled", "BOOLEAN NOT NULL DEFAULT 0"),
    ("chat_permission", "VARCHAR(32) NOT NULL DEFAULT 'everyone_and_direct'"),
    ("allow_screen_share", "BOOLEAN NOT NULL DEFAULT 1"),
    ("allow_reactions", "BOOLEAN NOT NULL DEFAULT 1"),
    ("allow_unmute", "BOOLEAN NOT NULL DEFAULT 1"),
    ("allow_video", "BOOLEAN NOT NULL DEFAULT 1"),
    ("allow_rename", "BOOLEAN NOT NULL DEFAULT 1"),
)

_PARTICIPANT_ADDITIVE_COLUMNS: tuple[tuple[str, str], ...] = (
    ("rejoin_token_hash", "VARCHAR(64)"),
    ("device_key_hash", "VARCHAR(64)"),
    ("session_generation", "INTEGER NOT NULL DEFAULT 0"),
    ("session_issued_at", "DATETIME"),
    ("join_replay_hash", "VARCHAR(64)"),
    ("disconnected_at", "DATETIME"),
    ("hand_raised", "BOOLEAN NOT NULL DEFAULT 0"),
)


def _ensure_participant_security_columns(target_engine: Engine) -> None:
    """Idempotently add session/media security & policy columns to existing tables.

    Every column is nullable or has a constant default, so SQLite can add it in place without a
    table rebuild and existing rows are preserved (existing rows start at generation 0).
    """
    inspector = inspect(target_engine)
    tables = inspector.get_table_names()
    if "meetings" in tables:
        meeting_columns = {col["name"] for col in inspector.get_columns("meetings")}
        with target_engine.begin() as conn:
            if "media_room_closed_at" not in meeting_columns:
                conn.execute(text("ALTER TABLE meetings ADD COLUMN media_room_closed_at DATETIME;"))
            for name, ddl in _MEETING_POLICY_COLUMNS:
                if name not in meeting_columns:
                    conn.execute(text(f"ALTER TABLE meetings ADD COLUMN {name} {ddl};"))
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


def _ensure_participant_waiting_status_constraint(target_engine: Engine) -> None:
    """Upgrade legacy SQLite participants CHECK constraint to allow 'waiting' status safely."""
    if not _is_sqlite(str(target_engine.url)):
        return
    with target_engine.connect() as conn:
        row = conn.execute(
            text("SELECT sql FROM sqlite_master WHERE type='table' AND name='participants';")
        ).fetchone()
    if not row or not row[0]:
        return
    table_sql = row[0]
    if "ck_participants_status" not in table_sql or "'waiting'" in table_sql:
        return

    with target_engine.connect() as conn:
        conn.execute(text("PRAGMA foreign_keys=OFF;"))
        conn.execute(text("PRAGMA legacy_alter_table=ON;"))
        conn.commit()
        try:
            with conn.begin():
                conn.execute(text("DROP INDEX IF EXISTS ix_participants_meeting_status;"))
                conn.execute(text("DROP INDEX IF EXISTS ix_participants_meeting_device;"))
                conn.execute(text("ALTER TABLE participants RENAME TO participants_legacy;"))
                from app.models.participant import Participant

                Participant.__table__.create(bind=conn)
                cols = [c.name for c in Participant.__table__.columns]
                col_list = ", ".join(cols)
                conn.execute(
                    text(f"INSERT INTO participants ({col_list}) SELECT {col_list} FROM participants_legacy;")
                )
                conn.execute(text("DROP TABLE participants_legacy;"))
        finally:
            conn.execute(text("PRAGMA legacy_alter_table=OFF;"))
            conn.execute(text("PRAGMA foreign_keys=ON;"))
            conn.commit()


def _repair_chat_messages_and_legacy_tables(target_engine: Engine) -> None:
    """Repair chat_messages foreign keys if an earlier SQLite table rename rewrote them to participants_legacy."""
    with target_engine.connect() as conn:
        chat_sql = conn.execute(
            text("SELECT sql FROM sqlite_master WHERE type='table' AND name='chat_messages';")
        ).scalar()
        has_legacy = (
            conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name='participants_legacy';")
            ).scalar()
            is not None
        )
        chat_needs_rebuild = bool(chat_sql and "participants_legacy" in chat_sql)

        if not chat_needs_rebuild and not has_legacy:
            return

        conn.execute(text("PRAGMA foreign_keys=OFF;"))
        conn.execute(text("PRAGMA legacy_alter_table=ON;"))
        conn.commit()
        try:
            with conn.begin():
                if chat_needs_rebuild:
                    conn.execute(text("DROP INDEX IF EXISTS ix_chat_messages_meeting_created;"))
                    conn.execute(text("DROP INDEX IF EXISTS ix_chat_messages_meeting_pair;"))
                    conn.execute(text("ALTER TABLE chat_messages RENAME TO chat_messages_legacy;"))
                    from app.models.chat_message import ChatMessage

                    ChatMessage.__table__.create(bind=conn)
                    cols = [c.name for c in ChatMessage.__table__.columns]
                    col_list = ", ".join(cols)
                    conn.execute(
                        text(
                            f"INSERT INTO chat_messages ({col_list}) "
                            f"SELECT {col_list} FROM chat_messages_legacy "
                            "WHERE sender_participant_id IN (SELECT id FROM participants) "
                            "AND meeting_id IN (SELECT id FROM meetings) "
                            "AND (recipient_participant_id IS NULL OR recipient_participant_id IN (SELECT id FROM participants));"
                        )
                    )
                    conn.execute(text("DROP TABLE chat_messages_legacy;"))

                if has_legacy:
                    conn.execute(text("DROP INDEX IF EXISTS ix_participants_meeting_status;"))
                    conn.execute(text("DROP INDEX IF EXISTS ix_participants_meeting_device;"))
                    conn.execute(text("DROP TABLE IF EXISTS participants_legacy;"))
                    conn.execute(
                        text(
                            "CREATE INDEX IF NOT EXISTS ix_participants_meeting_status "
                            "ON participants (meeting_id, status);"
                        )
                    )
                    conn.execute(
                        text(
                            "CREATE INDEX IF NOT EXISTS ix_participants_meeting_device "
                            "ON participants (meeting_id, device_key_hash);"
                        )
                    )
        finally:
            conn.execute(text("PRAGMA legacy_alter_table=OFF;"))
            conn.execute(text("PRAGMA foreign_keys=ON;"))
            conn.commit()


def _ensure_auth_columns(target_engine: Engine) -> None:
    """Idempotently add nullable owner_user_id / user_id columns in place (no table rebuilds)."""
    inspector = inspect(target_engine)
    tables = inspector.get_table_names()
    with target_engine.begin() as conn:
        if "meetings" in tables:
            meeting_cols = {col["name"] for col in inspector.get_columns("meetings")}
            if "owner_user_id" not in meeting_cols:
                conn.execute(
                    text(
                        "ALTER TABLE meetings ADD COLUMN owner_user_id "
                        "VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL;"
                    )
                )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_meetings_owner_user "
                    "ON meetings (owner_user_id);"
                )
            )
        if "participants" in tables:
            participant_cols = {col["name"] for col in inspector.get_columns("participants")}
            if "user_id" not in participant_cols:
                conn.execute(
                    text(
                        "ALTER TABLE participants ADD COLUMN user_id "
                        "VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL;"
                    )
                )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_participants_user_id "
                    "ON participants (user_id);"
                )
            )


def init_db(target_engine: Engine) -> None:
    """Create all database tables on the provided engine and apply additive migrations."""
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=target_engine)
    _ensure_meetings_workspace_column(target_engine)
    _ensure_participant_security_columns(target_engine)
    _ensure_participant_waiting_status_constraint(target_engine)
    _repair_chat_messages_and_legacy_tables(target_engine)
    _ensure_auth_columns(target_engine)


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
