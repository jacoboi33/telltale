package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.b.Write(p) }
func (s *syncBuf) String() string              { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

// startOpen runs `telltale open` in the background and returns its URL and a
// stop function that returns the exit code.
func startOpen(t *testing.T, root string, args ...string) (string, func() int) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	out, errb := &syncBuf{}, &syncBuf{}
	done := make(chan int, 1)
	go func() { done <- runOpen(ctx, args, out, errb, root) }()
	stop := func() int { cancel(); return <-done }
	re := regexp.MustCompile(`http://127\.0\.0\.1:\d+`)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if u := re.FindString(out.String()); u != "" {
			t.Cleanup(func() { cancel() })
			return u, stop
		}
		select {
		case code := <-done:
			t.Fatalf("open exited early: code=%d stderr=%q", code, errb.String())
		case <-time.After(10 * time.Millisecond):
		}
	}
	t.Fatalf("no URL printed; stdout=%q stderr=%q", out.String(), errb.String())
	return "", nil
}

func get(t *testing.T, url string) (*http.Response, string) {
	t.Helper()
	r, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	return r, string(b)
}

func TestOpenServesViewerAndExport(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	url, stop := startOpen(t, s.root, "--port", "0")

	r, body := get(t, url+"/")
	if r.StatusCode != 200 || !strings.Contains(strings.ToLower(body), "<!doctype html>") {
		t.Fatalf("GET /: %d %q", r.StatusCode, body)
	}
	r, body = get(t, url+"/export.json")
	if r.StatusCode != 200 || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("GET /export.json: %d %v", r.StatusCode, r.Header)
	}
	var e map[string]any
	if err := json.Unmarshal([]byte(body), &e); err != nil || e["schema_version"] != float64(1) || e["sanitized"] != false {
		t.Fatalf("export: err=%v body=%q", err, body)
	}
	if code := stop(); code != 0 {
		t.Fatalf("exit code %d after shutdown", code)
	}
}

func TestOpenUsesRequestedSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	other := &session{t, s.root, "s2"}
	other.edit()
	url, _ := startOpen(t, s.root, "--port", "0", "--session", "s1")
	_, body := get(t, url+"/export.json")
	var e struct {
		Session struct {
			SessionID string `json:"session_id"`
		} `json:"session"`
	}
	json.Unmarshal([]byte(body), &e)
	if e.Session.SessionID != "s1" {
		t.Fatalf("served %q", e.Session.SessionID)
	}
}

func TestOpenIsReadOnly(t *testing.T) {
	s := newSession(t)
	s.edit()
	url, _ := startOpen(t, s.root, "--port", "0")
	for _, p := range []string{"/", "/export.json"} {
		r, err := http.Post(url+p, "text/plain", strings.NewReader("x"))
		if err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		if r.StatusCode != http.StatusMethodNotAllowed {
			t.Errorf("POST %s: %d", p, r.StatusCode)
		}
	}
	if r, _ := get(t, url+"/nope"); r.StatusCode != 404 {
		t.Errorf("GET /nope: %d", r.StatusCode)
	}
}

func TestOpenFailsWhenPortInUse(t *testing.T) {
	s := newSession(t)
	s.edit()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	port := l.Addr().(*net.TCPAddr).Port
	var out, errb bytes.Buffer
	code := runOpen(context.Background(), []string{"--port", strconv.Itoa(port)}, &out, &errb, s.root)
	if code != 1 || errb.Len() == 0 || out.Len() != 0 {
		t.Fatalf("code=%d out=%q err=%q", code, out.String(), errb.String())
	}
}

func TestOpenUnknownSessionExits1(t *testing.T) {
	s := newSession(t)
	s.edit()
	var out, errb bytes.Buffer
	code := runOpen(context.Background(), []string{"--port", "0", "--session", "MISSING"}, &out, &errb, s.root)
	if code != 1 || errb.Len() == 0 {
		t.Fatalf("code=%d err=%q", code, errb.String())
	}
}
