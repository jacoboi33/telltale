package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
