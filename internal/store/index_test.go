package store

import (
	"path/filepath"
	"strings"
	"testing"
)

// The page polls "the newest few sessions" every two seconds. Without an index on first_seen each
// poll sorted the whole history (recorder-and-verdict task 71).

func indexNames(t *testing.T, path string) []string {
	t.Helper()
	rows, err := query(t, path).Query(`SELECT name FROM pragma_index_list('sessions') ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatal(err)
		}
		names = append(names, n)
	}
	return names
}

func has(names []string, want string) bool {
	for _, n := range names {
		if n == want {
			return true
		}
	}
	return false
}

func TestANewDatabaseHasTheNewestFirstIndex(t *testing.T) {
	_, path := openTemp(t)
	if names := indexNames(t, path); !has(names, "idx_sessions_first_seen") {
		t.Errorf("indexes on sessions = %v, want idx_sessions_first_seen", names)
	}
}

func TestTheNewestSessionsLookupReadsTheIndexAndSortsNothing(t *testing.T) {
	_, path := openTemp(t)
	rows, err := query(t, path).Query(`EXPLAIN QUERY PLAN `+newestSessionsSQL, 5)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	all := strings.Join(plan, " | ")
	if !strings.Contains(all, "idx_sessions_first_seen") {
		t.Errorf("the plan does not use the index: %s", all)
	}
	if strings.Contains(all, "TEMP B-TREE") {
		t.Errorf("the plan sorts the whole table: %s", all)
	}
}

// A database at version 2 (the tree_state column, no index) gets the index, keeps its rows and ends
// at one version row at the current version. The migration is versioned: a second open does nothing.
func TestMigrationFromVersion2AddsTheIndexAndKeepsRows(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".telltale", "telltale.db")
	old := openRaw(t, path)
	for _, q := range []string{
		schemaV1,
		`ALTER TABLE events ADD COLUMN tree_state TEXT`,
		`INSERT INTO schema_version (version, applied_at) VALUES (2, '2026-12-02T00:00:00.000000Z')`,
		`INSERT INTO sessions (session_id, first_seen, cwd) VALUES ('old', '2026-12-02T00:00:00.000000Z', '/p')`,
		`INSERT INTO events (session_id, seq, arrived_at, hook_event_name, raw_payload, tree_state)
		 VALUES ('old', 1, '2026-12-02T00:00:00.000000Z', 'Stop', x'7b7d', '{"entries":[]}')`,
	} {
		if _, err := old.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	old.Close()
	if names := indexNames(t, path); has(names, "idx_sessions_first_seen") {
		t.Fatalf("the version 2 database already has the index: %v", names)
	}

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open on a version 2 database: %v", err)
	}
	defer s.Close()
	if names := indexNames(t, path); !has(names, "idx_sessions_first_seen") {
		t.Errorf("indexes on sessions = %v, want idx_sessions_first_seen", names)
	}
	events, err := s.GetEvents("old")
	if err != nil || len(events) != 1 || events[0].TreeState == nil {
		t.Errorf("rows after the migration: %+v, %v", events, err)
	}
	var n, version int
	if err := query(t, path).QueryRow(`SELECT COUNT(*), MAX(version) FROM schema_version`).Scan(&n, &version); err != nil || n != 1 || version != currentVersion {
		t.Errorf("schema_version: %d rows, version %d, %v; want 1 row at %d", n, version, err, currentVersion)
	}
}

// Each step is applied only to a database older than it: a database already at the current version
// is left as it is (here, an index someone dropped is not made again, which shows the version is read).
func TestAStepOlderThanTheStoredVersionIsNotRunAgain(t *testing.T) {
	s, path := openTemp(t)
	s.Close()
	db := query(t, path)
	if _, err := db.Exec(`DROP INDEX idx_sessions_first_seen`); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	if names := indexNames(t, path); has(names, "idx_sessions_first_seen") {
		t.Errorf("a database at the current version was migrated again: %v", names)
	}
	var version int
	if err := db.QueryRow(`SELECT MAX(version) FROM schema_version`).Scan(&version); err != nil || version != currentVersion {
		t.Errorf("version = %d, %v", version, err)
	}
}
