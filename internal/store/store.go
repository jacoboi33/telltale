// Package store owns the SQLite database. Nothing else opens the file.
package store

import (
	"context"
	"database/sql"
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
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		return nil, fmt.Errorf("create database directory: %w", err)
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

// Close releases the database.
func (s *Store) Close() error { return s.db.Close() }

// RecordEvent stores one event and returns its per-session sequence number.
// raw is stored verbatim. Absent optional fields are stored as NULL.
func (s *Store) RecordEvent(p hook.Payload, raw []byte) (int, error) {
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
			`INSERT INTO events (session_id, seq, arrived_at, hook_event_name, tool_name, tool_input_json, tool_response, raw_payload)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			p.SessionID, seq, now, p.HookEventName, p.ToolName, toolInput, p.ToolResponse, raw)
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
