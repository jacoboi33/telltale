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

// holdPorts binds n consecutive ports on 127.0.0.1 and returns the first one. The port after the
// last held one is free when it returns. The listeners are closed when the test ends.
func holdPorts(t *testing.T, n int) int {
	t.Helper()
	for attempt := 0; attempt < 50; attempt++ {
		probe, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		base := probe.Addr().(*net.TCPAddr).Port
		probe.Close()
		if base+n+1 > 65535 {
			continue
		}
		var held []net.Listener
		ok := true
		for p := base; p < base+n; p++ {
			l, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(p)))
			if err != nil {
				ok = false
				break
			}
			held = append(held, l)
		}
		if after, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(base+n))); err != nil {
			ok = false
		} else {
			after.Close()
		}
		if ok {
			t.Cleanup(func() {
				for _, l := range held {
					l.Close()
				}
			})
			return base
		}
		for _, l := range held {
			l.Close()
		}
	}
	t.Fatalf("no run of %d free ports found", n+1)
	return 0
}

// withDefaultPort makes the port `telltale open` tries first a free one of the test's choosing.
func withDefaultPort(t *testing.T, port int) {
	t.Helper()
	old := defaultOpenPort
	defaultOpenPort = port
	t.Cleanup(func() { defaultOpenPort = old })
}

func portOf(t *testing.T, url string) int {
	t.Helper()
	n, err := strconv.Atoi(url[strings.LastIndex(url, ":")+1:])
	if err != nil {
		t.Fatalf("no port in %q", url)
	}
	return n
}

func TestOpenWithoutPortUsesTheDefaultWhenFree(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 1)
	// holdPorts holds base; the default is the port after it, which is free.
	withDefaultPort(t, base+1)
	url, _ := startOpen(t, s.root, "--no-browser")
	if got := portOf(t, url); got != base+1 {
		t.Errorf("bound %d, want the default %d", got, base+1)
	}
}

func TestOpenWithoutPortTakesTheNextFreePortWhenTheDefaultIsBusy(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 3) // base, base+1, base+2 busy; base+3 free
	withDefaultPort(t, base)
	var opened []string
	old := openBrowser
	openBrowser = func(u string) error { opened = append(opened, u); return nil }
	t.Cleanup(func() { openBrowser = old })

	url, _ := startOpen(t, s.root)
	if got := portOf(t, url); got != base+3 {
		t.Fatalf("bound %d, want %d", got, base+3)
	}
	if len(opened) != 1 || opened[0] != url {
		t.Errorf("browser opened %v, want [%s]: the address that was printed", opened, url)
	}
	// The Host allowlist is the port actually bound, not the one asked for.
	if r, _ := getWithHost(t, url, "/sessions.json", "localhost:"+strconv.Itoa(base+3)); r.StatusCode != 200 {
		t.Errorf("Host of the bound port: status %d", r.StatusCode)
	}
	for _, port := range []int{base, base + 1, 7999} {
		if r, _ := getWithHost(t, url, "/sessions.json", "localhost:"+strconv.Itoa(port)); r.StatusCode != http.StatusForbidden {
			t.Errorf("Host with port %d: status %d, want 403", port, r.StatusCode)
		}
	}
}

func TestOpenWithoutPortTriesTwentyMorePortsThenSaysSo(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 21) // the default and the next 20 are busy
	withDefaultPort(t, base)
	var out, errb bytes.Buffer
	code := runOpen(context.Background(), []string{"--no-browser"}, &out, &errb, s.root)
	want := "telltale: ports " + strconv.Itoa(base) + " to " + strconv.Itoa(base+20) + " are all in use (other telltale open?). Try: telltale open --port 0\n"
	if code != 1 || out.Len() != 0 || errb.String() != want {
		t.Fatalf("code=%d out=%q err=%q, want %q", code, out.String(), errb.String(), want)
	}
}

func TestOpenWithoutPortFindsThePortTwentyAfterTheDefault(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 20) // base..base+19 busy; base+20 free
	withDefaultPort(t, base)
	url, _ := startOpen(t, s.root, "--no-browser")
	if got := portOf(t, url); got != base+20 {
		t.Errorf("bound %d, want %d", got, base+20)
	}
}

func TestOpenWithPortBindsThatPortWhenFree(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 1)
	url, _ := startOpen(t, s.root, "--no-browser", "--port", strconv.Itoa(base+1))
	if got := portOf(t, url); got != base+1 {
		t.Errorf("bound %d, want %d", got, base+1)
	}
}

func TestOpenWithPortInUseFailsAndNamesAFreePort(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 2) // base and base+1 busy; base+2 is the first free port
	var out, errb bytes.Buffer
	code := runOpen(context.Background(), []string{"--port", strconv.Itoa(base)}, &out, &errb, s.root)
	want := "telltale: port " + strconv.Itoa(base) + " is already in use (another telltale open?). Try: telltale open --port " + strconv.Itoa(base+2) + " (it looked free a moment ago)\n"
	if code != 1 || out.Len() != 0 || errb.String() != want {
		t.Fatalf("code=%d out=%q\n err=%q\nwant %q", code, out.String(), errb.String(), want)
	}
	// The suggestion is a port that works.
	url, _ := startOpen(t, s.root, "--no-browser", "--port", strconv.Itoa(base+2))
	if got := portOf(t, url); got != base+2 {
		t.Errorf("bound %d, want %d", got, base+2)
	}
}

func TestOpenWithPortInUseAndNoFreePortSuggestsPortZero(t *testing.T) {
	s := newSession(t)
	s.edit()
	base := holdPorts(t, 21)
	var out, errb bytes.Buffer
	code := runOpen(context.Background(), []string{"--port", strconv.Itoa(base)}, &out, &errb, s.root)
	want := "telltale: port " + strconv.Itoa(base) + " is already in use (another telltale open?). Try: telltale open --port 0\n"
	if code != 1 || errb.String() != want {
		t.Fatalf("code=%d err=%q want %q", code, errb.String(), want)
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

// getWithHost requests path from the server at base with a chosen Host header.
func getWithHost(t *testing.T, base, path, host string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest("GET", base+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = host
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	return r, string(b)
}

func TestOpenAnswersOnlyItsOwnHostNames(t *testing.T) {
	s := newSession(t)
	s.edit()
	base, stop := startOpen(t, s.root, "--no-browser", "--port", "0")
	defer stop()
	port := base[strings.LastIndex(base, ":")+1:]
	for _, host := range []string{"127.0.0.1:" + port, "localhost:" + port, "[::1]:" + port, "LOCALHOST:" + port} {
		for _, path := range []string{"/", "/sessions.json", "/export.json"} {
			if r, _ := getWithHost(t, base, path, host); r.StatusCode != 200 {
				t.Errorf("Host %q %s: status %d, want 200", host, path, r.StatusCode)
			}
		}
	}
	for _, host := range []string{"evil.example", "evil.example:" + port, "127.0.0.1", "localhost", "127.0.0.1:1", "localhost:1", "127.0.0.1.evil.example:" + port, ""} {
		for _, path := range []string{"/", "/sessions.json", "/export.json"} {
			r, body := getWithHost(t, base, path, host)
			if host == "" {
				continue // Go sends the dialled address when Host is empty
			}
			if r.StatusCode != 403 || strings.Contains(body, "session_id") {
				t.Errorf("Host %q %s: status %d body %q, want 403 and no data", host, path, r.StatusCode, body)
			}
		}
	}
}

func TestOpenSendsHardeningHeaders(t *testing.T) {
	s := newSession(t)
	s.edit()
	base, stop := startOpen(t, s.root, "--no-browser", "--port", "0")
	defer stop()
	for _, path := range []string{"/", "/sessions.json", "/export.json"} {
		r, _ := get(t, base+path)
		if got := r.Header.Get("Cross-Origin-Resource-Policy"); got != "same-origin" {
			t.Errorf("%s: Cross-Origin-Resource-Policy = %q", path, got)
		}
	}
	for _, path := range []string{"/sessions.json", "/export.json"} {
		r, _ := get(t, base+path)
		if r.Header.Get("X-Content-Type-Options") != "nosniff" || r.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("%s: headers = %v", path, r.Header)
		}
	}
	r, _ := getWithHost(t, base, "/export.json", "evil.example")
	if r.Header.Get("Cross-Origin-Resource-Policy") != "same-origin" {
		t.Error("a refused request carries the policy header too")
	}
}

func TestAllowedHost(t *testing.T) {
	for host, want := range map[string]bool{
		"127.0.0.1:7999": true, "localhost:7999": true, "[::1]:7999": true,
		"127.0.0.1": false, "127.0.0.1:7998": false, "evil.example:7999": false,
		"[::1]": false, "::1:7999": false, "": false,
	} {
		if got := allowedHost(host, "7999"); got != want {
			t.Errorf("allowedHost(%q) = %v, want %v", host, got, want)
		}
	}
}
