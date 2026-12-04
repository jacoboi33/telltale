// Package store owns the SQLite database. Nothing else opens the file.
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
	// Pure-Go SQLite driver (no cgo), chosen in the tech steering file.
	_ "modernc.org/sqlite"
)

var bg = context.Background()

// Store is a handle on one project's telltale.db.
type Store struct {
	db *sql.DB
}

// Open opens (creating if needed) the database at dbPath, creating its parent
// directory and applying the schema.
func Open(dbPath string) (*Store, error) {
	// Recordings hold prompts, commands and output: owner only. SQLite gives the -wal and -shm
	// files the mode of the main file, so making that one private covers all three.
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o700); err != nil {
		return nil, fmt.Errorf("create database directory: %w", err)
	}
	f, err := os.OpenFile(dbPath, os.O_CREATE|os.O_RDONLY, 0o600)
	if err != nil {
		return nil, fmt.Errorf("create database file: %w", err)
	}
	f.Close()
	if err := os.Chmod(dbPath, 0o600); err != nil {
		return nil, fmt.Errorf("restrict database file: %w", err)
	}
	q := url.Values{}
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "journal_mode(WAL)")
	dsn := (&url.URL{Scheme: "file", Path: dbPath, RawQuery: q.Encode()}).String()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	// SQLite has one writer at a time. With a single connection, goroutines
	// sharing this Store queue in database/sql instead of contending for the
	// file lock, where busy_timeout would fail the late ones with SQLITE_BUSY.
	db.SetMaxOpenConns(1)
	if err := migrate(db); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate database: %w", err)
	}
	return &Store{db: db}, nil
}

// ErrNoSchema is what OpenReadOnly returns for a file that has no tables yet: the recorder creates
// the file a moment before it creates the tables, so a reader can find it like that. It means
// "nothing recorded yet", not a broken database.
var ErrNoSchema = errors.New("database has no tables yet")

// OpenReadOnly opens an existing database for reading only. It is for the page that polls every
// two seconds: it takes no write lock, runs no migration, creates nothing (not the file, not the
// folder) and cannot write, so it never queues with `telltale record`. In WAL mode a reader and a
// writer do not block each other. The reads it supports are the ones that need no column added after
// version 1 (GetSessions, GetSessionStates). A missing file is the error from os.Stat; a file with no
// tables is ErrNoSchema.
func OpenReadOnly(dbPath string) (*Store, error) {
	if _, err := os.Stat(dbPath); err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	q := url.Values{}
	q.Add("mode", "ro")
	q.Add("_pragma", "busy_timeout(5000)")
	dsn := (&url.URL{Scheme: "file", Path: dbPath, RawQuery: q.Encode()}).String()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	db.SetMaxOpenConns(1)
	var tables int
	err = db.QueryRowContext(bg, `SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('sessions', 'events')`).Scan(&tables)
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("open database: %w", err)
	}
	if tables < 2 {
		db.Close()
		return nil, ErrNoSchema
	}
	return &Store{db: db}, nil
}

// Close releases the database.
func (s *Store) Close() error { return s.db.Close() }

// RecordEvent stores one event and returns its per-session sequence number.
// raw is stored verbatim. Absent optional fields are stored as NULL.
func (s *Store) RecordEvent(p hook.Payload, raw []byte) (int, error) {
	return s.RecordEventWithTree(p, raw, nil)
}

// RecordEventWithTree is RecordEvent for an event that carries a working-tree
// snapshot (JSON, see internal/tree). A nil tree is stored as NULL: the
// snapshot is unavailable.
func (s *Store) RecordEventWithTree(p hook.Payload, raw []byte, tree *string) (int, error) {
	conn, err := s.db.Conn(bg)
	if err != nil {
		return 0, err
	}
	defer conn.Close()

	now := time.Now().UTC().Format(timeLayout)
	var toolInput *string
	if len(p.ToolInput) > 0 && string(p.ToolInput) != "null" {
		v := string(p.ToolInput)
		toolInput = &v
	}
	var seq int
	err = inImmediateTx(conn, func() error {
		if _, err := conn.ExecContext(bg,
			`INSERT OR IGNORE INTO sessions (session_id, first_seen, cwd) VALUES (?, ?, ?)`,
			p.SessionID, now, p.Cwd); err != nil {
			return err
		}
		if err := conn.QueryRowContext(bg,
			`SELECT COALESCE(MAX(seq), 0) + 1 FROM events WHERE session_id = ?`,
			p.SessionID).Scan(&seq); err != nil {
			return err
		}
		_, err := conn.ExecContext(bg,
			`INSERT INTO events (session_id, seq, arrived_at, hook_event_name, tool_name, tool_input_json, tool_response, raw_payload, tree_state)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			p.SessionID, seq, now, p.HookEventName, p.ToolName, toolInput, p.ToolResponse, raw, tree)
		return err
	})
	if err != nil {
		return 0, fmt.Errorf("record event: %w", err)
	}
	return seq, nil
}

// RecordReject stores input that could not be turned into an event.
func (s *Store) RecordReject(raw []byte, errMsg string) error {
	if raw == nil {
		raw = []byte{}
	}
	_, err := s.db.ExecContext(bg,
		`INSERT INTO rejects (received_at, raw_input, error) VALUES (?, ?, ?)`,
		time.Now().UTC().Format(timeLayout), raw, errMsg)
	if err != nil {
		return fmt.Errorf("record reject: %w", err)
	}
	return nil
}

// GetEvents returns a session's events in ascending seq order. An unknown
// session yields an empty slice and no error.
func (s *Store) GetEvents(sessionID string) ([]Event, error) {
	rows, err := s.db.QueryContext(bg,
		`SELECT id, session_id, seq, arrived_at, hook_event_name, tool_name, tool_input_json, tool_response, raw_payload, tree_state
		 FROM events WHERE session_id = ? ORDER BY seq`, sessionID)
	if err != nil {
		return nil, fmt.Errorf("get events: %w", err)
	}
	defer rows.Close()
	events := []Event{}
	for rows.Next() {
		var e Event
		var arrived string
		if err := rows.Scan(&e.ID, &e.SessionID, &e.Seq, &arrived, &e.HookEventName,
			&e.ToolName, &e.ToolInputJSON, &e.ToolResponse, &e.RawPayload, &e.TreeState); err != nil {
			return nil, fmt.Errorf("get events: %w", err)
		}
		if e.ArrivedAt, err = time.Parse(timeLayout, arrived); err != nil {
			return nil, fmt.Errorf("get events: parse arrived_at: %w", err)
		}
		events = append(events, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("get events: %w", err)
	}
	return events, nil
}

// GetSessions returns every session, newest first.
func (s *Store) GetSessions() ([]SessionRow, error) {
	rows, err := s.db.QueryContext(bg,
		`SELECT s.session_id, s.first_seen, s.cwd, COUNT(e.id)
		 FROM sessions s LEFT JOIN events e ON e.session_id = s.session_id
		 GROUP BY s.session_id ORDER BY s.first_seen DESC, s.rowid DESC`)
	if err != nil {
		return nil, fmt.Errorf("get sessions: %w", err)
	}
	defer rows.Close()
	sessions := []SessionRow{}
	for rows.Next() {
		var r SessionRow
		var first string
		if err := rows.Scan(&r.SessionID, &first, &r.Cwd, &r.EventCount); err != nil {
			return nil, fmt.Errorf("get sessions: %w", err)
		}
		if r.FirstSeen, err = time.Parse(timeLayout, first); err != nil {
			return nil, fmt.Errorf("get sessions: parse first_seen: %w", err)
		}
		sessions = append(sessions, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("get sessions: %w", err)
	}
	return sessions, nil
}

// newestSessionsSQL picks the newest sessions, in the order GetSessions uses. idx_sessions_first_seen
// (schema version 3) serves it from the end of the index, so it reads `limit` rows and sorts none.
const newestSessionsSQL = `SELECT session_id, first_seen, rowid AS r FROM sessions ORDER BY first_seen DESC, rowid DESC LIMIT ?`

// GetSessionStates returns the id and event count of the limit newest sessions, newest first, in
// the order GetSessions uses. It is one query and reads no event: the page polls it every few
// seconds while a session runs.
func (s *Store) GetSessionStates(limit int) ([]SessionState, error) {
	rows, err := s.db.QueryContext(bg,
		`SELECT s.session_id, COUNT(e.id)
		 FROM (`+newestSessionsSQL+`) s
		 LEFT JOIN events e ON e.session_id = s.session_id
		 GROUP BY s.session_id ORDER BY s.first_seen DESC, s.r DESC`, limit)
	if err != nil {
		return nil, fmt.Errorf("get session states: %w", err)
	}
	defer rows.Close()
	states := []SessionState{}
	for rows.Next() {
		var st SessionState
		if err := rows.Scan(&st.SessionID, &st.Events); err != nil {
			return nil, fmt.Errorf("get session states: %w", err)
		}
		states = append(states, st)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("get session states: %w", err)
	}
	return states, nil
}

// GetStopGuard returns the stop-guard state for a session, or nil if the
// session has never been warned.
func (s *Store) GetStopGuard(sessionID string) (*StopGuardRow, error) {
	var g StopGuardRow
	var warned string
	err := s.db.QueryRowContext(bg,
		`SELECT session_id, warned_at, last_warned_edit_seq, warn_count FROM stop_guards WHERE session_id = ?`,
		sessionID).Scan(&g.SessionID, &warned, &g.LastWarnedEditSeq, &g.WarnCount)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get stop guard: %w", err)
	}
	if g.WarnedAt, err = time.Parse(timeLayout, warned); err != nil {
		return nil, fmt.Errorf("get stop guard: parse warned_at: %w", err)
	}
	return &g, nil
}

// ClaimStopGuard decides, in one write transaction, whether the caller may
// warn about the session now, and records the warning when it may. It returns
// false when the session was already warned for edit state lastEditSeq or a
// later one, or maxWarnings times. Of several callers racing for the same
// state, exactly one gets true: BEGIN IMMEDIATE makes the check and the write
// one step for every process that has the file open.
func (s *Store) ClaimStopGuard(sessionID string, lastEditSeq, maxWarnings int) (bool, error) {
	conn, err := s.db.Conn(bg)
	if err != nil {
		return false, fmt.Errorf("claim stop guard: %w", err)
	}
	defer conn.Close()
	won := false
	err = inImmediateTx(conn, func() error {
		var count, last int
		err := conn.QueryRowContext(bg,
			`SELECT warn_count, last_warned_edit_seq FROM stop_guards WHERE session_id = ?`,
			sessionID).Scan(&count, &last)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil && (count >= maxWarnings || lastEditSeq <= last) {
			return nil
		}
		_, err = conn.ExecContext(bg,
			`INSERT INTO stop_guards (session_id, warned_at, last_warned_edit_seq, warn_count)
			 VALUES (?, ?, ?, 1)
			 ON CONFLICT(session_id) DO UPDATE SET
			   warned_at = excluded.warned_at,
			   last_warned_edit_seq = excluded.last_warned_edit_seq,
			   warn_count = warn_count + 1`,
			sessionID, time.Now().UTC().Format(timeLayout), lastEditSeq)
		won = err == nil
		return err
	})
	if err != nil {
		return false, fmt.Errorf("claim stop guard: %w", err)
	}
	return won, nil
}

// inImmediateTx runs fn between BEGIN IMMEDIATE and COMMIT on conn, rolling
// back if fn fails. The write lock is taken at BEGIN, so concurrent writers
// serialise before reading MAX(seq).
func inImmediateTx(conn *sql.Conn, fn func() error) error {
	if _, err := conn.ExecContext(bg, "BEGIN IMMEDIATE"); err != nil {
		return err
	}
	if err := fn(); err != nil {
		conn.ExecContext(bg, "ROLLBACK")
		return err
	}
	if _, err := conn.ExecContext(bg, "COMMIT"); err != nil {
		conn.ExecContext(bg, "ROLLBACK")
		return err
	}
	return nil
}
