package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

// startOpenWaiting runs `telltale open` on a project and returns its URL, a stop function that
// returns the exit code, and what it wrote to stdout and stderr (read after stop).
func startOpenWaiting(t *testing.T, root string, args ...string) (string, func() int, *syncBuf, *syncBuf) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	out, errb := &syncBuf{}, &syncBuf{}
	done := make(chan int, 1)
	go func() {
		done <- runOpen(ctx, append([]string{"--no-browser", "--port", "0"}, args...), out, errb, root)
	}()
	t.Cleanup(cancel)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if u := strings.TrimSpace(out.String()); strings.HasPrefix(u, "http://127.0.0.1:") {
			return u, func() int { cancel(); return <-done }, out, errb
		}
		select {
		case code := <-done:
			t.Fatalf("open exited early: code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
		case <-time.After(10 * time.Millisecond):
		}
	}
	t.Fatalf("no URL printed; stdout=%q stderr=%q", out.String(), errb.String())
	return "", nil, nil, nil
}

func setUp(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if code, _, errs := initCmd(root); code != 0 {
		t.Fatalf("init: %d %s", code, errs)
	}
	return root
}

func TestOpenInASetUpFolderWithNothingRecordedStartsTheServer(t *testing.T) {
	for _, withDB := range []bool{false, true} {
		name := "no database"
		if withDB {
			name = "empty database"
		}
		t.Run(name, func(t *testing.T) {
			root := setUp(t)
			if withDB {
				openStore(t, root)
			}
			url, stop, out, errb := startOpenWaiting(t, root)

			if r, body := get(t, url+"/"); r.StatusCode != 200 || !strings.Contains(strings.ToLower(body), "<!doctype html>") {
				t.Fatalf("GET /: %d", r.StatusCode)
			}
			s := readState(t, url)
			if s.Newest != nil || len(s.Sessions) != 0 {
				t.Errorf("state = %+v newest=%v, want empty", s.Sessions, s.Newest)
			}
			r, body := get(t, url+"/sessions.json")
			if r.StatusCode != 200 || strings.TrimSpace(body) != "[]" {
				t.Errorf("/sessions.json: %d %q, want 200 and []", r.StatusCode, body)
			}
			if r, _ := get(t, url+"/export.json"); r.StatusCode != http.StatusNotFound {
				t.Errorf("/export.json with nothing recorded: %d, want 404", r.StatusCode)
			}
			if code := stop(); code != 0 {
				t.Errorf("exit code %d, want 0", code)
			}
			if got := strings.TrimSpace(out.String()); got != url {
				t.Errorf("stdout = %q, want the URL alone", got)
			}
			if errb.String() != "" {
				t.Errorf("stderr = %q, want nothing: waiting is not an error", errb.String())
			}
		})
	}
}

func TestOpenWithNothingRecordedCreatesNoDatabase(t *testing.T) {
	root := setUp(t)
	url, stop, _, _ := startOpenWaiting(t, root)
	readState(t, url)
	get(t, url+"/sessions.json")
	get(t, url+"/export.json")
	stop()
	if _, err := os.Stat(dbPath(root)); err == nil {
		t.Error("serving an empty project created the database")
	}
}

// The first event makes the session appear in every answer, with no restart of the server.
func TestTheFirstEventAppearsWhileOpenIsWaiting(t *testing.T) {
	root := setUp(t)
	url, stop, _, _ := startOpenWaiting(t, root)
	defer stop()
	if s := readState(t, url); s.Newest != nil {
		t.Fatalf("newest = %v before anything is recorded", *s.Newest)
	}

	(&session{t, root, "first"}).edit() // a recorder process, as Kiro's hook runs it

	s := readState(t, url)
	if s.Newest == nil || *s.Newest != "first" || s.Sessions[0].Events != 1 {
		t.Fatalf("state after the first event = %+v newest=%v", s.Sessions, s.Newest)
	}
	r, body := get(t, url+"/export.json")
	var e struct {
		Session struct {
			SessionID string `json:"session_id"`
		} `json:"session"`
		Events []json.RawMessage `json:"events"`
	}
	if r.StatusCode != 200 || json.Unmarshal([]byte(body), &e) != nil || e.Session.SessionID != "first" || len(e.Events) != 1 {
		t.Fatalf("export after the first event: %d %q", r.StatusCode, body)
	}
}

func TestOpenWithASessionIdAndNothingRecordedStillSaysSo(t *testing.T) {
	root := setUp(t)
	var out, errb syncBuf
	code := runOpen(context.Background(), []string{"--no-browser", "--port", "0", "--session", "abc"}, &out, &errb, root)
	if code != 1 || out.String() != "" {
		t.Fatalf("code=%d stdout=%q", code, out.String())
	}
	if want := strings.Replace(emptyFmt, "%s", root, 1); errb.String() != want {
		t.Errorf("stderr = %q, want %q: a named session cannot be waited for", errb.String(), want)
	}
}

func TestOpenInAFolderThatIsNotSetUpKeepsTheInitMessage(t *testing.T) {
	root := t.TempDir()
	var out, errb syncBuf
	code := runOpen(context.Background(), []string{"--no-browser", "--port", "0"}, &out, &errb, root)
	if want := strings.Replace(notSetUpFmt, "%s", root, 1); code != 1 || out.String() != "" || errb.String() != want {
		t.Errorf("code=%d stdout=%q stderr=%q, want 1, nothing and %q", code, out.String(), errb.String(), want)
	}
}

// Without --session the page follows the project: a session recorded after `open` started is what
// /export.json gives next. With --session it stays on the named session.
func TestExportFollowsTheNewestSessionUnlessOneWasNamed(t *testing.T) {
	root := setUp(t)
	(&session{t, root, "old"}).edit()
	stampFirstSeen(t, root, "old", day(0)) // long before "new", whatever the clock says
	follow, stopFollow, _, _ := startOpenWaiting(t, root)
	defer stopFollow()
	pinned, stopPinned, _, _ := startOpenWaiting(t, root, "--session", "old")
	defer stopPinned()
	(&session{t, root, "new"}).edit()

	idOf := func(url string) string {
		_, body := get(t, url+"/export.json")
		var e struct {
			Session struct {
				SessionID string `json:"session_id"`
			} `json:"session"`
		}
		if err := json.Unmarshal([]byte(body), &e); err != nil {
			t.Fatal(err)
		}
		return e.Session.SessionID
	}
	if got := idOf(follow); got != "new" {
		t.Errorf("following server serves %q, want the newest session", got)
	}
	if got := idOf(pinned); got != "old" {
		t.Errorf("--session server serves %q, want old", got)
	}
}
