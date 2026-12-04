package store

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"

	"github.com/jacoboi33/telltale/internal/hook"
)

func TestRecordEventWithTreeStoresAndReadsTheSnapshot(t *testing.T) {
	s, _ := openTemp(t)
	p := hook.Payload{SessionID: "a", HookEventName: "PostToolUse", Cwd: "/p"}
	snap := `{"entries":[{"path":"a.go","status":" M","size":1,"mtime_ns":2}]}`
	if _, err := s.RecordEventWithTree(p, []byte(`{}`), &snap); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecordEventWithTree(p, []byte(`{}`), nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecordEvent(p, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	events, err := s.GetEvents("a")
	if err != nil || len(events) != 3 {
		t.Fatalf("events = %d, err %v", len(events), err)
	}
	if events[0].TreeState == nil || *events[0].TreeState != snap {
		t.Errorf("tree_state = %v, want %s", events[0].TreeState, snap)
	}
	if events[1].TreeState != nil || events[2].TreeState != nil {
		t.Errorf("no snapshot must read back as nil (unavailable): %v %v", events[1].TreeState, events[2].TreeState)
	}
}

// A database written by the first schema version keeps its rows, gains the
// column, and ends with exactly one schema_version row at the new version.
func TestMigrationFromVersion1KeepsRows(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".telltale", "telltale.db")
	old := openRaw(t, path)
	for _, q := range []string{
		schemaV1,
		`INSERT INTO schema_version (version, applied_at) VALUES (1, '2026-12-02T00:00:00.000000Z')`,
		`INSERT INTO sessions (session_id, first_seen, cwd) VALUES ('old', '2026-12-02T00:00:00.000000Z', '/p')`,
		`INSERT INTO events (session_id, seq, arrived_at, hook_event_name, raw_payload)
		 VALUES ('old', 1, '2026-12-02T00:00:00.000000Z', 'Stop', x'7b7d')`,
	} {
		if _, err := old.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	old.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open on a version 1 database: %v", err)
	}
	defer s.Close()
	events, err := s.GetEvents("old")
	if err != nil || len(events) != 1 || events[0].TreeState != nil {
		t.Fatalf("old row: %+v, err %v", events, err)
	}
	snap := `{"entries":[]}`
	if seq, err := s.RecordEventWithTree(hook.Payload{SessionID: "old", HookEventName: "Stop", Cwd: "/p"}, []byte(`{}`), &snap); err != nil || seq != 2 {
		t.Fatalf("record after migration: seq %d, err %v", seq, err)
	}
	var n, version int
	db := query(t, path)
	if err := db.QueryRow(`SELECT COUNT(*), MAX(version) FROM schema_version`).Scan(&n, &version); err != nil || n != 1 || version != currentVersion {
		t.Errorf("schema_version: %d rows, version %d, err %v; want 1 row at version %d", n, version, err, currentVersion)
	}

	// Opening again does not migrate twice.
	s.Close()
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	s2.Close()
}

func TestNewDatabaseIsAtTheCurrentVersion(t *testing.T) {
	_, path := openTemp(t)
	var n, version int
	if err := query(t, path).QueryRow(`SELECT COUNT(*), MAX(version) FROM schema_version`).Scan(&n, &version); err != nil || n != 1 || version != currentVersion {
		t.Errorf("schema_version: %d rows, version %d, err %v; want 1 row at version %d", n, version, err, currentVersion)
	}
	if currentVersion != 3 {
		t.Errorf("currentVersion = %d; version 3 added the sessions index, and this test names it", currentVersion)
	}
}

func openRaw(t *testing.T, path string) *sql.DB {
	t.Helper()
	if err := mkdirFor(path); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func mkdirFor(path string) error { return os.MkdirAll(filepath.Dir(path), 0o755) }
