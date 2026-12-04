package store

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
)

// The page polls the database every two seconds. A poll must not take SQLite's write lock, or it
// would queue with `telltale record` (recorder-and-verdict task 70).

// withTimeout fails the test when f does not return in time, so a blocked poll is a failure and not a hang.
func withTimeout(t *testing.T, what string, f func()) {
	t.Helper()
	done := make(chan struct{})
	go func() { f(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatalf("%s was blocked for 3 s: it is waiting for a lock", what)
	}
}

func TestOpenReadOnlyReadsWhatTheWriterRecordedAndSeesLaterEvents(t *testing.T) {
	w, path := openTemp(t)
	record(t, w, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/p"})
	record(t, w, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"})

	r, err := OpenReadOnly(path)
	if err != nil {
		t.Fatalf("OpenReadOnly: %v", err)
	}
	defer r.Close()
	got, err := r.GetSessionStates(5)
	if err != nil || len(got) != 1 || got[0] != (SessionState{SessionID: "a", Events: 2}) {
		t.Fatalf("states = %+v, %v; want a with 2 events", got, err)
	}
	record(t, w, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"})
	record(t, w, hook.Payload{SessionID: "b", HookEventName: "SessionStart", Cwd: "/p"})
	got, err = r.GetSessionStates(5)
	if err != nil || len(got) != 2 || got[0].SessionID != "b" || got[1] != (SessionState{SessionID: "a", Events: 3}) {
		t.Errorf("states = %+v, %v; want b, then a with 3 events", got, err)
	}
}

// The writer is in the middle of a transaction (a `record` that is running). The poll does not wait for it.
func TestAPollIsNotBlockedByARecordInProgress(t *testing.T) {
	w, path := openTemp(t)
	record(t, w, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/p"})
	conn, err := w.db.Conn(bg)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(bg, `BEGIN IMMEDIATE`); err != nil {
		t.Fatal(err)
	}
	defer conn.ExecContext(bg, `ROLLBACK`)

	withTimeout(t, "a poll during a record", func() {
		r, err := OpenReadOnly(path)
		if err != nil {
			t.Errorf("OpenReadOnly while the writer holds the lock: %v", err)
			return
		}
		defer r.Close()
		if got, err := r.GetSessionStates(5); err != nil || len(got) != 1 {
			t.Errorf("states = %+v, %v; want the committed session", got, err)
		}
	})
}

// A poll is in the middle of a read. A record that arrives then is not blocked either.
func TestARecordIsNotBlockedByAPollInProgress(t *testing.T) {
	w, path := openTemp(t)
	record(t, w, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/p"})
	r, err := OpenReadOnly(path)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	tx, err := r.db.Begin() // a read that has started and not finished
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	var n int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM events`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("read inside the poll: %d, %v", n, err)
	}

	withTimeout(t, "a record during a poll", func() {
		if _, err := w.RecordEvent(hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"}, []byte(`{}`)); err != nil {
			t.Errorf("record during a poll: %v", err)
		}
	})
	if err := tx.QueryRow(`SELECT COUNT(*) FROM events`).Scan(&n); err != nil || n != 1 {
		t.Errorf("the read in progress sees %d events (%v), want its own snapshot of 1", n, err)
	}
}

func TestOpenReadOnlyCreatesNothingAndRunsNoMigration(t *testing.T) {
	missing := filepath.Join(t.TempDir(), ".telltale", "telltale.db")
	if r, err := OpenReadOnly(missing); err == nil {
		r.Close()
		t.Fatal("OpenReadOnly of a missing database succeeded")
	}
	if _, err := os.Stat(filepath.Dir(missing)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the directory was created (stat: %v)", err)
	}

	// A database from version 1 is read as it is: no column is added, no version row changes.
	old := filepath.Join(t.TempDir(), "telltale.db")
	db := openRaw(t, old)
	for _, q := range []string{
		schemaV1,
		`INSERT INTO schema_version (version, applied_at) VALUES (1, '2026-12-02T00:00:00.000000Z')`,
		`INSERT INTO sessions (session_id, first_seen, cwd) VALUES ('old', '2026-12-02T00:00:00.000000Z', '/p')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	r, err := OpenReadOnly(old)
	if err != nil {
		t.Fatalf("OpenReadOnly on a version 1 database: %v", err)
	}
	defer r.Close()
	if got, err := r.GetSessionStates(5); err != nil || len(got) != 1 || got[0].SessionID != "old" {
		t.Errorf("states = %+v, %v", got, err)
	}
	var version int
	if err := query(t, old).QueryRow(`SELECT MAX(version) FROM schema_version`).Scan(&version); err != nil || version != 1 {
		t.Errorf("schema version = %d, %v; a read must not migrate", version, err)
	}
	var has int
	if err := query(t, old).QueryRow(`SELECT COUNT(*) FROM pragma_table_info('events') WHERE name = 'tree_state'`).Scan(&has); err != nil || has != 0 {
		t.Errorf("tree_state column added by a read: %d, %v", has, err)
	}
}

func TestAReadOnlyStoreRefusesToWrite(t *testing.T) {
	_, path := openTemp(t)
	r, err := OpenReadOnly(path)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if _, err := r.RecordEvent(hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"}, []byte(`{}`)); err == nil {
		t.Error("a read-only store recorded an event")
	}
}

// The recorder creates the file before it creates the tables. A poll in between finds a file with
// no schema: that is "nothing yet", reported as ErrNoSchema and not as a broken database.
func TestOpenReadOnlyOfAFileWithNoTablesSaysNoSchema(t *testing.T) {
	empty := filepath.Join(t.TempDir(), "telltale.db")
	if err := os.WriteFile(empty, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	r, err := OpenReadOnly(empty)
	if r != nil {
		r.Close()
	}
	if !errors.Is(err, ErrNoSchema) {
		t.Errorf("err = %v, want ErrNoSchema", err)
	}
}

func TestOpenReadOnlyOfAFileThatIsNotADatabaseIsAnError(t *testing.T) {
	junk := filepath.Join(t.TempDir(), "telltale.db")
	if err := os.WriteFile(junk, []byte("this is not a database, and it is long enough to be read as one"), 0o600); err != nil {
		t.Fatal(err)
	}
	r, err := OpenReadOnly(junk)
	if r != nil {
		r.Close()
	}
	if err == nil || errors.Is(err, ErrNoSchema) {
		t.Errorf("err = %v, want an error that is not ErrNoSchema", err)
	}
}
