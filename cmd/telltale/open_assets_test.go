package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func serve(t *testing.T, h http.Handler, path string) (*http.Response, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	res := rec.Result()
	return res, rec.Body.String()
}

func TestHandlerServesEveryFileThePageNeeds(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	h := newOpenHandler(s.root, "")
	for _, tc := range []struct{ path, ctype string }{
		{"/", "text/html"},
		{"/styles.css", "text/css"},
		{"/js/app.js", "text/javascript"},
		{"/js/boot.js", "text/javascript"},
		{"/js/tour.js", "text/javascript"},
		{"/js/tourflow.js", "text/javascript"},
		{"/js/tourview.js", "text/javascript"},
		{"/sample/caught.export.json", "application/json"},
		{"/sample/untested.export.json", "application/json"},
		{"/favicon.svg", "image/svg+xml"},
		{"/sample/index.json", "application/json"},
		{"/export.json", "application/json"},
	} {
		res, body := serve(t, h, tc.path)
		if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), tc.ctype) || body == "" {
			t.Errorf("GET %s: %d %q", tc.path, res.StatusCode, res.Header.Get("Content-Type"))
		}
	}
}

func TestHandlerServesOnlyTheViewerPage(t *testing.T) {
	s := newSession(t)
	s.edit()
	h := newOpenHandler(s.root, "")
	for _, p := range []string{"/js/package.json", "/test/trace.test.mjs", "/embed.go", "/viewer_test.go"} {
		if res, _ := serve(t, h, p); res.StatusCode != 404 {
			t.Errorf("GET %s: %d, want 404", p, res.StatusCode)
		}
	}
}

func TestHandlerExportIsTheSelectedSessionNotASample(t *testing.T) {
	s := newSession(t)
	s.edit()
	other := &session{t, s.root, "s2"}
	other.edit()
	for _, tc := range []struct{ selected, want string }{{"s1", "s1"}, {"s2", "s2"}} {
		_, body := serve(t, newOpenHandler(s.root, tc.selected), "/export.json")
		var e struct {
			Session struct {
				SessionID string `json:"session_id"`
			} `json:"session"`
		}
		if err := json.Unmarshal([]byte(body), &e); err != nil || e.Session.SessionID != tc.want {
			t.Errorf("selected %q: served %q (%v)", tc.selected, e.Session.SessionID, err)
		}
	}
}

// The viewer asks /export.json first and falls back to the samples when that
// is not a 2xx. A project with no recording must not answer with a sample.
func TestHandlerWithoutRecordingFailsExportSoTheViewerFallsBack(t *testing.T) {
	h := newOpenHandler(t.TempDir(), "")
	if res, _ := serve(t, h, "/export.json"); res.StatusCode < 400 {
		t.Errorf("/export.json: %d, want an error status", res.StatusCode)
	}
	if res, _ := serve(t, h, "/sample/index.json"); res.StatusCode != 200 {
		t.Errorf("/sample/index.json: %d", res.StatusCode)
	}
}

type wireSession struct {
	SessionID   string  `json:"session_id"`
	StartTime   string  `json:"start_time"`
	FirstSeen   string  `json:"first_seen"`
	LastSeen    string  `json:"last_seen"`
	EventCount  int     `json:"event_count"`
	Steps       int     `json:"steps"`
	Verdict     string  `json:"verdict"`
	ProjectName *string `json:"project_name"`
}

func TestHandlerListsEverySessionNewestFirst(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	second := &session{t, s.root, "s2"}
	second.edit()
	res, body := serve(t, newOpenHandler(s.root, "s1"), "/sessions.json")
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("GET /sessions.json: %d %v", res.StatusCode, res.Header)
	}
	var list []wireSession
	dec := json.NewDecoder(strings.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&list); err != nil {
		t.Fatalf("%v: %q", err, body)
	}
	if len(list) != 2 || list[0].SessionID != "s2" || list[1].SessionID != "s1" {
		t.Fatalf("want s2 then s1, got %+v", list)
	}
	_, exp := serve(t, newOpenHandler(s.root, "s1"), "/export.json")
	var e struct {
		Events []json.RawMessage `json:"events"`
	}
	json.Unmarshal([]byte(exp), &e)
	if list[1].EventCount == 0 || list[1].EventCount != len(e.Events) {
		t.Errorf("s1 event_count %d, export has %d events", list[1].EventCount, len(e.Events))
	}
	if list[1].Verdict != "VERIFIED" || list[0].Verdict != "UNVERIFIED" {
		t.Errorf("verdicts: s1 %q, s2 %q", list[1].Verdict, list[0].Verdict)
	}
	for _, l := range list {
		if l.FirstSeen == "" || l.LastSeen == "" || l.ProjectName == nil || *l.ProjectName != filepath.Base(s.root) {
			t.Errorf("incomplete entry %+v", l)
		}
		if l.LastSeen < l.FirstSeen {
			t.Errorf("last_seen %s before first_seen %s", l.LastSeen, l.FirstSeen)
		}
	}
}

func TestHandlerExportTakesASessionParameter(t *testing.T) {
	s := newSession(t)
	s.edit()
	(&session{t, s.root, "s2"}).edit()
	h := newOpenHandler(s.root, "s2") // the selected one is s2
	idOf := func(path string) (int, string) {
		res, body := serve(t, h, path)
		var e struct {
			Session struct {
				SessionID string `json:"session_id"`
			} `json:"session"`
		}
		json.Unmarshal([]byte(body), &e)
		return res.StatusCode, e.Session.SessionID
	}
	if code, id := idOf("/export.json?session=s1"); code != 200 || id != "s1" {
		t.Errorf("?session=s1: %d %q", code, id)
	}
	if code, id := idOf("/export.json"); code != 200 || id != "s2" {
		t.Errorf("no parameter: %d %q, want the selected s2", code, id)
	}
	if code, _ := idOf("/export.json?session=nope"); code != 404 {
		t.Errorf("unknown session: %d, want 404", code)
	}
}

func TestHandlerSessionsListIsEmptyWithoutARecording(t *testing.T) {
	res, body := serve(t, newOpenHandler(t.TempDir(), ""), "/sessions.json")
	if res.StatusCode != 200 || strings.TrimSpace(body) != "[]" {
		t.Errorf("%d %q, want 200 and []", res.StatusCode, body)
	}
}
