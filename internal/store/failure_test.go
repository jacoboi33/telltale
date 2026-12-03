package store

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/hook"
)

func payload(session string) hook.Payload {
	return hook.Payload{SessionID: session, HookEventName: "Stop", Cwd: "/tmp/p"}
}

// A write that fails half way must leave nothing: no session row without its event, no seq used.
func TestFailedRecordEventRollsBackCompletely(t *testing.T) {
	s, path := openTemp(t)
	db := query(t, path)
	if _, err := db.Exec(`CREATE TRIGGER refuse BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'disk full'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecordEvent(payload("a"), []byte(`{}`)); err == nil || !strings.Contains(err.Error(), "disk full") {
		t.Fatalf("err = %v, want the disk error", err)
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sessions`).Scan(&n); err != nil || n != 0 {
		t.Errorf("sessions after a failed write = %d (%v), want 0", n, err)
	}
	// The store is still usable once the fault is gone, and the sequence starts at 1.
	if _, err := db.Exec(`DROP TRIGGER refuse`); err != nil {
		t.Fatal(err)
	}
	if seq, err := s.RecordEvent(payload("a"), []byte(`{}`)); err != nil || seq != 1 {
		t.Errorf("seq = %d, err = %v", seq, err)
	}
}

// A file that is not a database is reported, never replaced.
func TestOpenLeavesAFileThatIsNotADatabaseAlone(t *testing.T) {
	path := filepath.Join(t.TempDir(), "telltale.db")
	garbage := []byte("this is somebody's notes, not a database, and it is longer than a SQLite header")
	if err := os.WriteFile(path, garbage, 0o600); err != nil {
		t.Fatal(err)
	}
	if s, err := Open(path); err == nil {
		s.Close()
		t.Fatal("Open accepted a file that is not a database")
	} else if !strings.Contains(err.Error(), "migrate database") {
		t.Errorf("err = %v", err)
	}
	if got, _ := os.ReadFile(path); string(got) != string(garbage) {
		t.Errorf("the file was changed: %q", got)
	}
}

func TestOpenReportsAPathItCannotUse(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "file")
	os.WriteFile(file, []byte("x"), 0o600)
	if s, err := Open(filepath.Join(file, "sub", "telltale.db")); err == nil { // the parent is a file
		s.Close()
		t.Error("Open under a file succeeded")
	} else if !strings.Contains(err.Error(), "create database directory") {
		t.Errorf("err = %v", err)
	}
	asDir := filepath.Join(dir, "telltale.db")
	os.Mkdir(asDir, 0o700)
	if s, err := Open(asDir); err == nil { // the database path is a directory
		s.Close()
		t.Error("Open on a directory succeeded")
	}
}

// An old database (before tree_state) keeps its events when it is opened.
func TestOpenUpgradesAnOldDatabaseKeepingItsEvents(t *testing.T) {
	path := filepath.Join(t.TempDir(), "telltale.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(schemaV1); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO sessions VALUES ('old', '2026-01-01T00:00:00.000000Z', '/p');
		INSERT INTO events (session_id, seq, arrived_at, hook_event_name, raw_payload) VALUES ('old', 1, '2026-01-01T00:00:00.000000Z', 'Stop', '{}');
		INSERT INTO schema_version VALUES (1, '2026-01-01T00:00:00.000000Z')`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	events, err := s.GetEvents("old")
	if err != nil || len(events) != 1 || events[0].TreeState != nil {
		t.Fatalf("events = %+v, err = %v", events, err)
	}
	if seq, err := s.RecordEventWithTree(payload("old"), []byte(`{}`), str("{}")); err != nil || seq != 2 {
		t.Errorf("seq = %d, err = %v", seq, err)
	}
}

// A stored time that cannot be read is an error, not a zero time that sorts and prints as year 1.
func TestUnreadableStoredTimesAreErrors(t *testing.T) {
	s, path := openTemp(t)
	if _, err := s.RecordEvent(payload("a"), []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ClaimStopGuard("a", 1, 3); err != nil {
		t.Fatal(err)
	}
	db := query(t, path)
	for _, stmt := range []string{
		`UPDATE events SET arrived_at = 'yesterday'`,
		`UPDATE sessions SET first_seen = 'yesterday'`,
		`UPDATE stop_guards SET warned_at = 'yesterday'`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.GetEvents("a"); err == nil || !strings.Contains(err.Error(), "arrived_at") {
		t.Errorf("GetEvents err = %v", err)
	}
	if _, err := s.GetSessions(); err == nil || !strings.Contains(err.Error(), "first_seen") {
		t.Errorf("GetSessions err = %v", err)
	}
	if _, err := s.GetStopGuard("a"); err == nil || !strings.Contains(err.Error(), "warned_at") {
		t.Errorf("GetStopGuard err = %v", err)
	}
}

// After Close every method reports an error and none panics.
func TestClosedStoreReportsErrors(t *testing.T) {
	s, _ := openTemp(t)
	s.Close()
	checks := map[string]func() error{
		"RecordEvent":    func() error { _, err := s.RecordEvent(payload("a"), []byte(`{}`)); return err },
		"RecordReject":   func() error { return s.RecordReject([]byte("x"), "bad") },
		"GetEvents":      func() error { _, err := s.GetEvents("a"); return err },
		"GetSessions":    func() error { _, err := s.GetSessions(); return err },
		"GetStopGuard":   func() error { _, err := s.GetStopGuard("a"); return err },
		"ClaimStopGuard": func() error { _, err := s.ClaimStopGuard("a", 1, 3); return err },
	}
	for name, f := range checks {
		if f() == nil {
			t.Errorf("%s on a closed store returned no error", name)
		}
	}
}

func TestRecordRejectKeepsNilInputAsEmpty(t *testing.T) {
	s, path := openTemp(t)
	if err := s.RecordReject(nil, "empty input"); err != nil {
		t.Fatal(err)
	}
	var raw []byte
	var msg string
	if err := query(t, path).QueryRow(`SELECT raw_input, error FROM rejects`).Scan(&raw, &msg); err != nil || len(raw) != 0 || msg != "empty input" {
		t.Errorf("raw = %q, msg = %q, err = %v", raw, msg, err)
	}
}
