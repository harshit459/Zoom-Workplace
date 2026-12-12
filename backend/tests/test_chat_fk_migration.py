"""Regression test ensuring legacy SQLite FK rewrites on chat_messages are repaired."""

import sqlite3
from sqlalchemy import create_engine, text
from app.database import init_db


def test_init_db_repairs_chat_messages_legacy_foreign_key(tmp_path):
    db_file = tmp_path / "legacy_fk.db"
    raw = sqlite3.connect(db_file)
    raw.executescript(
        """
        PRAGMA foreign_keys=OFF;
        CREATE TABLE meetings (
            id VARCHAR(36) PRIMARY KEY,
            meeting_code VARCHAR(12) NOT NULL UNIQUE,
            invite_token VARCHAR(32) NOT NULL UNIQUE,
            title VARCHAR(120) NOT NULL,
            description TEXT,
            meeting_type VARCHAR(16) NOT NULL CHECK (meeting_type IN ('instant', 'scheduled')),
            status VARCHAR(16) NOT NULL CHECK (status IN ('scheduled', 'active', 'ended', 'expired', 'cancelled')),
            host_display_name VARCHAR(60) NOT NULL,
            host_secret_hash VARCHAR(64) NOT NULL,
            owner_workspace_hash VARCHAR(64),
            scheduled_start_at DATETIME,
            duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 480),
            started_at DATETIME,
            ended_at DATETIME,
            last_activity_at DATETIME NOT NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL
        );
        CREATE TABLE participants_legacy (
            id VARCHAR(36) PRIMARY KEY
        );
        CREATE TABLE participants (
            id VARCHAR(36) PRIMARY KEY,
            meeting_id VARCHAR(36) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
            display_name VARCHAR(60) NOT NULL,
            client_session_id VARCHAR(64) NOT NULL,
            participant_token_hash VARCHAR(64),
            rejoin_token_hash VARCHAR(64),
            device_key_hash VARCHAR(64),
            session_generation INTEGER NOT NULL DEFAULT 0,
            session_issued_at DATETIME,
            join_replay_hash VARCHAR(64),
            disconnected_at DATETIME,
            is_host BOOLEAN NOT NULL,
            status VARCHAR(16) NOT NULL CHECK (status IN ('waiting', 'joined', 'left', 'removed')),
            is_muted BOOLEAN NOT NULL,
            is_video_on BOOLEAN NOT NULL,
            hand_raised BOOLEAN NOT NULL DEFAULT 0,
            joined_at DATETIME NOT NULL,
            left_at DATETIME,
            last_seen_at DATETIME NOT NULL,
            UNIQUE (meeting_id, client_session_id)
        );
        CREATE TABLE chat_messages (
            id VARCHAR(36) PRIMARY KEY,
            meeting_id VARCHAR(36) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
            sender_participant_id VARCHAR(36) NOT NULL REFERENCES "participants_legacy"(id) ON DELETE CASCADE,
            recipient_participant_id VARCHAR(36) REFERENCES "participants_legacy"(id) ON DELETE CASCADE,
            content TEXT NOT NULL,
            created_at DATETIME NOT NULL
        );
        """
    )
    raw.commit()
    raw.close()

    engine = create_engine(f"sqlite:///{db_file}")
    init_db(engine)

    with engine.connect() as conn:
        chat_sql = conn.execute(
            text("SELECT sql FROM sqlite_master WHERE type='table' AND name='chat_messages';")
        ).scalar()
        legacy_table = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='participants_legacy';")
        ).scalar()
    engine.dispose()

    assert chat_sql is not None
    assert "participants_legacy" not in chat_sql
    assert "REFERENCES participants" in chat_sql
    assert legacy_table is None
