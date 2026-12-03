package store

// schemaV1 is the DDL for schema version 1.
const schemaV1 = `
CREATE TABLE IF NOT EXISTS schema_version (
    version    INTEGER NOT NULL,
    applied_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    first_seen TEXT NOT NULL,
    cwd        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id      TEXT    NOT NULL REFERENCES sessions(session_id),
    seq             INTEGER NOT NULL,
    arrived_at      TEXT    NOT NULL,
    hook_event_name TEXT    NOT NULL,
    tool_name       TEXT,
    tool_input_json TEXT,
    tool_response   TEXT,
    raw_payload     BLOB    NOT NULL,
    UNIQUE(session_id, seq)
);

CREATE TABLE IF NOT EXISTS rejects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at TEXT    NOT NULL,
    raw_input   BLOB    NOT NULL,
    error       TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS stop_guards (
    session_id           TEXT    PRIMARY KEY,
    warned_at            TEXT    NOT NULL,
    last_warned_edit_seq INTEGER NOT NULL,
    warn_count           INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_events_session_seq
    ON events(session_id, seq);
`

// timeLayout is ISO 8601 UTC with microsecond precision.
const timeLayout = "2006-01-02T15:04:05.000000Z"
