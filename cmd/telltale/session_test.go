package main

import (
	"database/sql"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/rules"
)

// `sessions --json` and /sessions.json are one listing: the same type, the same bytes.
func TestSessionsCommandAndHandlerShareOneListing(t *testing.T) {
	s := twoSessions(t)
	_, cli, _ := sessionsCmd(s.root, "--json")
	_, web := serve(t, newOpenHandler(s.root, ""), "/sessions.json")
	if cli != web {
		t.Errorf("the two listings differ:\ncli: %s\nweb: %s", cli, web)
	}
	for _, member := range []string{`"session_id"`, `"start_time"`, `"first_seen"`, `"last_seen"`, `"event_count"`, `"steps"`, `"verdict"`, `"project_name"`} {
		if !strings.Contains(cli, member) {
			t.Errorf("listing lacks %s: %s", member, cli)
		}
	}
}

// The listing reads and classifies each session once.
func TestListingBuildsEverySessionOnce(t *testing.T) {
	s := twoSessions(t)
	built := 0
	onSessionBuilt = func(string) { built++ }
	t.Cleanup(func() { onSessionBuilt = func(string) {} })
	if _, err := listSessions(s.root); err != nil {
		t.Fatal(err)
	}
	if built != 2 {
		t.Errorf("%d sessions built for a listing of 2, want 2", built)
	}
	built = 0
	serve(t, newOpenHandler(s.root, ""), "/sessions.json")
	if built != 2 {
		t.Errorf("/sessions.json built %d sessions, want 2", built)
	}
}

func TestListingLabelsASessionWithNoEventsUnknown(t *testing.T) {
	root := t.TempDir()
	openStore(t, root)
	db, err := sql.Open("sqlite", dbPath(root))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO sessions (session_id, first_seen, cwd) VALUES ('bare', '2026-12-03T10:00:00.000000Z', '/tmp/p')`); err != nil {
		t.Fatal(err)
	}
	list, err := listSessions(root)
	if err != nil || len(list) != 1 || list[0].Verdict != verdictUnknown || list[0].EventCount != 0 {
		t.Errorf("listing = %+v, err = %v", list, err)
	}
}

// The stop guard and `telltale verdict` rule on a session through one helper, so they agree.
func TestGuardAndVerdictAgreeOnEverySessionState(t *testing.T) {
	states := map[string]func(*session){
		"edit only":        func(s *session) { s.edit() },
		"edit, failed run": func(s *session) { s.edit(); s.test("FAIL\n\nExit Code: 1") },
		"edit, passed run": func(s *session) { s.edit(); s.test("ok  \tmathx\t0.1s\n\nExit Code: 0") },
		"passed, then edit": func(s *session) {
			s.edit()
			s.test("ok  \tmathx\t0.1s\n\nExit Code: 0")
			s.edit()
		},
		"no change": func(s *session) {},
	}
	for name, build := range states {
		t.Run(name, func(t *testing.T) {
			s := newSession(t)
			build(s)
			s.record(event(t, s.sid, s.root, "Stop", nil))
			v, err := computeVerdict(s.root, s.sid)
			if err != nil {
				t.Fatal(err)
			}
			w, err := guard(openStore(t, s.root), s.sid)
			if err != nil {
				t.Fatal(err)
			}
			if spoke := w != nil; spoke != (v.Label == rules.Unverified) {
				t.Errorf("verdict %s but the guard spoke = %v", v.Label, spoke)
			}
		})
	}
}

func TestGuardFailsOnAnUnknownSession(t *testing.T) {
	root := t.TempDir()
	if w, err := guard(openStore(t, root), "nope"); err == nil || w != nil || !strings.Contains(err.Error(), "no session") {
		t.Errorf("w = %v, err = %v", w, err)
	}
}
