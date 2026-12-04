package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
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
	time.Sleep(2 * time.Millisecond)
	b := &session{t, a.root, "s2"}
	b.edit()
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
	for i := 0; i < stateSessions+3; i++ {
		s := &session{t, root, "s" + string(rune('a'+i))}
		s.edit()
		time.Sleep(2 * time.Millisecond)
	}
	base, stop := startOpen(t, root, "--no-browser", "--port", "0")
	defer stop()
	s := readState(t, base)
	if len(s.Sessions) != stateSessions {
		t.Errorf("%d sessions listed, want %d", len(s.Sessions), stateSessions)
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
	newOpenHandler(root, "").ServeHTTP(rec, httptest.NewRequest("GET", "/state.json", nil))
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

	// A session recorded later becomes the newest one, with no restart.
	time.Sleep(2 * time.Millisecond)
	(&session{t, s.root, "s2"}).edit()
	if st := readState(t, base); st.Newest == nil || *st.Newest != "s2" || len(st.Sessions) != 2 {
		t.Errorf("state after a second session = %+v newest=%v", st.Sessions, st.Newest)
	}
	if _, body := get(t, base+"/sessions.json"); !strings.Contains(body, `"s2"`) {
		t.Errorf("/sessions.json does not list the new session: %q", body)
	}
}
