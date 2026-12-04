package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

type stateBody struct {
	Newest   *string `json:"newest"`
	Sessions []struct {
		SessionID string `json:"session_id"`
		Events    int    `json:"events"`
	} `json:"sessions"`
}

func readState(t *testing.T, base string) stateBody {
	t.Helper()
	r, body := get(t, base+"/state.json")
	if r.StatusCode != 200 || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("GET /state.json: %d %v %q", r.StatusCode, r.Header, body)
	}
	var s stateBody
	if err := json.Unmarshal([]byte(body), &s); err != nil {
		t.Fatalf("state.json is not JSON: %v %q", err, body)
	}
	return s
}

func TestStateNamesTheNewestSessionAndCountsEvents(t *testing.T) {
	a := newSession(t)
	a.edit()
	a.test("ok\n\nExit Code: 0")
	b := &session{t, a.root, "s2"}
	b.edit()
	stampFirstSeen(t, a.root, "s1", day(0))
	stampFirstSeen(t, a.root, "s2", day(1))
	base, stop := startOpen(t, a.root, "--no-browser", "--port", "0")
	defer stop()

	s := readState(t, base)
	if s.Newest == nil || *s.Newest != "s2" {
		t.Fatalf("newest = %v, want s2", s.Newest)
	}
	if len(s.Sessions) != 2 || s.Sessions[0].SessionID != "s2" || s.Sessions[0].Events != 1 ||
		s.Sessions[1].SessionID != "s1" || s.Sessions[1].Events != 2 {
		t.Errorf("sessions = %+v, want s2 with 1 event then s1 with 2", s.Sessions)
	}
}

func TestStateListsOnlyTheNewestFewSessions(t *testing.T) {
	root := t.TempDir()
	ids := []string{}
	for i := 0; i < stateSessions+3; i++ {
		id := "s" + string(rune('a'+i))
		(&session{t, root, id}).edit()
		ids = append(ids, id)
	}
	// Recorded in the order sa, sb, ... but first seen in the opposite order: the newest by the clock
	// is the one recorded first, so the answer follows the times and not the order of the rows.
	for i, id := range ids {
		stampFirstSeen(t, root, id, day(len(ids)-i))
	}
	base, stop := startOpen(t, root, "--no-browser", "--port", "0")
	defer stop()
	s := readState(t, base)
	if len(s.Sessions) != stateSessions {
		t.Errorf("%d sessions listed, want %d", len(s.Sessions), stateSessions)
	}
	for i := 0; i < stateSessions && i < len(s.Sessions); i++ {
		if s.Sessions[i].SessionID != ids[i] {
			t.Errorf("session %d is %q, want %q: the newest %d by first_seen, newest first", i, s.Sessions[i].SessionID, ids[i], stateSessions)
		}
	}
	if s.Newest == nil || *s.Newest != s.Sessions[0].SessionID {
		t.Errorf("newest %v is not the first listed %v", s.Newest, s.Sessions[0])
	}
}

func TestStateDoesNotClassifyAnySession(t *testing.T) {
	s := newSession(t)
	s.edit()
	base, stop := startOpen(t, s.root, "--no-browser", "--port", "0")
	defer stop()
	built := 0
	onSessionBuilt = func(string) { built++ }
	t.Cleanup(func() { onSessionBuilt = func(string) {} })
	readState(t, base)
	if built != 0 {
		t.Errorf("/state.json built %d sessions, want 0: it is a count, not a verdict", built)
	}
}

func TestStateOfAProjectWithNoDatabaseIsEmptyAndCreatesNothing(t *testing.T) {
	root := t.TempDir()
	rec := httptest.NewRecorder()
	quietHandler(root, "").ServeHTTP(rec, httptest.NewRequest("GET", "/state.json", nil))
	var got map[string]any
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &got) != nil {
		t.Fatalf("status %d body %q", rec.Code, rec.Body.String())
	}
	sessions, ok := got["sessions"].([]any)
	if v, has := got["newest"]; !has || v != nil || !ok || len(sessions) != 0 {
		t.Errorf("state = %v, want newest null and an empty list", got)
	}
	if entries, _ := os.ReadDir(root); len(entries) != 0 {
		t.Errorf("asking for the state created %v in the project", entries)
	}
}

func TestStateAnswersOnlyItsOwnHostAndSendsTheJSONHeaders(t *testing.T) {
	s := newSession(t)
	s.edit()
	base, stop := startOpen(t, s.root, "--no-browser", "--port", "0")
	defer stop()
	port := base[strings.LastIndex(base, ":")+1:]
	for _, host := range []string{"127.0.0.1:" + port, "localhost:" + port, "[::1]:" + port} {
		if r, _ := getWithHost(t, base, "/state.json", host); r.StatusCode != 200 {
			t.Errorf("Host %q: status %d, want 200", host, r.StatusCode)
		}
	}
	for _, host := range []string{"evil.example", "evil.example:" + port, "127.0.0.1", "localhost:1", "127.0.0.1.evil.example:" + port} {
		r, body := getWithHost(t, base, "/state.json", host)
		if r.StatusCode != 403 || strings.Contains(body, "session_id") {
			t.Errorf("Host %q: status %d body %q, want 403 and no data", host, r.StatusCode, body)
		}
	}
	r, _ := get(t, base+"/state.json")
	if r.Header.Get("X-Content-Type-Options") != "nosniff" || r.Header.Get("Cache-Control") != "no-store" ||
		r.Header.Get("Cross-Origin-Resource-Policy") != "same-origin" {
		t.Errorf("headers = %v", r.Header)
	}
}

// The page polls /state.json and, when a session grew, asks for its export. This drives the
// recorder while a client reads both, and shows a new event reaching the client.
func TestAClientSeesAnEventRecordedWhileTheServerRuns(t *testing.T) {
	s := newSession(t)
	s.edit()
	base, stop := startOpen(t, s.root, "--no-browser", "--port", "0")
	defer stop()

	exportEvents := func(id string) int {
		t.Helper()
		_, body := get(t, base+"/export.json?session="+id)
		var e struct {
			Events []json.RawMessage `json:"events"`
		}
		if err := json.Unmarshal([]byte(body), &e); err != nil {
			t.Fatalf("export: %v %q", err, body)
		}
		return len(e.Events)
	}
	before := readState(t, base)
	if before.Sessions[0].Events != 1 || exportEvents("s1") != 1 {
		t.Fatalf("before: state %+v, export has %d events; want 1 and 1", before.Sessions, exportEvents("s1"))
	}

	s.test("FAIL\n\nExit Code: 1") // a recorder process writes while the server is up
	after := readState(t, base)
	if after.Sessions[0].Events != 2 {
		t.Fatalf("state after the event = %+v, want 2 events", after.Sessions)
	}
	if n := exportEvents("s1"); n != 2 {
		t.Errorf("export after the event has %d events, want 2", n)
	}

	// A session recorded later becomes the newest one, with no restart. The first one is stamped
	// long ago, so the new one is newer whatever the clock's resolution is.
	stampFirstSeen(t, s.root, "s1", day(0))
	(&session{t, s.root, "s2"}).edit()
	if st := readState(t, base); st.Newest == nil || *st.Newest != "s2" || len(st.Sessions) != 2 {
		t.Errorf("state after a second session = %+v newest=%v", st.Sessions, st.Newest)
	}
	if _, body := get(t, base+"/sessions.json"); !strings.Contains(body, `"s2"`) {
		t.Errorf("/sessions.json does not list the new session: %q", body)
	}
}

// A poll does not take the write lock (recorder-and-verdict task 70). Here a `record` is in the middle
// of its transaction: the write lock is held. The poll answers at once, with what was committed.
func TestAStatePollDoesNotWaitForARecordInProgress(t *testing.T) {
	s := newSession(t)
	s.edit()
	db, err := sql.Open("sqlite", dbPath(s.root))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	conn, err := db.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(context.Background(), `BEGIN IMMEDIATE`); err != nil {
		t.Fatal(err)
	}
	defer conn.ExecContext(context.Background(), `ROLLBACK`)

	rec := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		quietHandler(s.root, "").ServeHTTP(rec, httptest.NewRequest("GET", "/state.json", nil))
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("/state.json was still waiting after 3 s: a poll must not wait for the write lock")
	}
	var got stateBody
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &got) != nil || len(got.Sessions) != 1 || got.Sessions[0].Events != 1 {
		t.Errorf("status %d body %q, want the committed session with 1 event", rec.Code, rec.Body.String())
	}
}

// And the other way round: a record that arrives during a poll goes through.
func TestARecordGoesThroughWhileTheServerIsPolled(t *testing.T) {
	s := newSession(t)
	s.edit()
	base, stop := startOpen(t, s.root, "--no-browser", "--port", "0")
	defer stop()
	for i := 0; i < 5; i++ {
		before := readState(t, base)
		s.edit()
		after := readState(t, base)
		if after.Sessions[0].Events != before.Sessions[0].Events+1 {
			t.Fatalf("round %d: %d events before the record and %d after", i, before.Sessions[0].Events, after.Sessions[0].Events)
		}
	}
}

// The recorder creates the file a moment before the tables. A poll that lands there is not a fault.
func TestAStatePollOfAFileWithNoTablesYetIsEmptyNotAnError(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Dir(dbPath(root)), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbPath(root), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	quietHandler(root, "").ServeHTTP(rec, httptest.NewRequest("GET", "/state.json", nil))
	var got stateBody
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &got) != nil || got.Newest != nil || len(got.Sessions) != 0 {
		t.Errorf("status %d body %q, want 200 and an empty state", rec.Code, rec.Body.String())
	}
	if info, err := os.Stat(dbPath(root)); err != nil || info.Size() != 0 {
		t.Errorf("the poll changed the file: %v, size %d", err, info.Size())
	}
}

// A poll reads a database from before the schema grew as it is: it neither upgrades it nor fails.
func TestAStatePollDoesNotMigrateTheDatabase(t *testing.T) {
	s := newSession(t)
	s.edit()
	raw, err := sql.Open("sqlite", dbPath(s.root))
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	if _, err := raw.Exec(`UPDATE schema_version SET version = 0`); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	quietHandler(s.root, "").ServeHTTP(rec, httptest.NewRequest("GET", "/state.json", nil))
	if rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var version int
	if err := raw.QueryRow(`SELECT MAX(version) FROM schema_version`).Scan(&version); err != nil || version != 0 {
		t.Errorf("schema version = %d, %v: the poll ran the migration", version, err)
	}
}

// The newest session is the one first seen last, not the one whose row was written last.
func TestTheNewestSessionFollowsTheTimesNotTheOrderOfTheRows(t *testing.T) {
	root := t.TempDir()
	(&session{t, root, "recorded-first"}).edit()
	(&session{t, root, "recorded-second"}).edit()
	stampFirstSeen(t, root, "recorded-first", day(5))
	stampFirstSeen(t, root, "recorded-second", day(1))

	base, stop := startOpen(t, root, "--no-browser", "--port", "0")
	defer stop()
	s := readState(t, base)
	if s.Newest == nil || *s.Newest != "recorded-first" || s.Sessions[1].SessionID != "recorded-second" {
		t.Errorf("state = %+v newest=%v, want recorded-first newest", s.Sessions, s.Newest)
	}
	list, err := listSessions(root)
	if err != nil || len(list) != 2 || list[0].SessionID != "recorded-first" {
		t.Errorf("listing = %+v, %v; want recorded-first first", list, err)
	}
}
