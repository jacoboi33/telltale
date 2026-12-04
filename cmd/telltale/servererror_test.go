package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// A server error tells the page nothing about the machine, and tells the person who started
// `telltale open` everything, on stderr (recorder-and-verdict task 72).

const genericBody = "internal error\n"

// brokenProjects are projects whose database makes every database route fail.
func brokenProjects(t *testing.T) map[string]string {
	t.Helper()
	out := map[string]string{}

	junk := t.TempDir()
	if err := os.MkdirAll(filepath.Dir(dbPath(junk)), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbPath(junk), []byte("this is not a database, and it is long enough to be read as one"), 0o600); err != nil {
		t.Fatal(err)
	}
	out["a file that is not a database"] = junk

	if runtime.GOOS != "windows" {
		notDir := t.TempDir()
		if err := os.WriteFile(filepath.Join(notDir, ".telltale"), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		out["a file where the directory should be"] = notDir
	}
	return out
}

func TestAServerErrorHasAGenericBodyAndTheDetailGoesToTheLog(t *testing.T) {
	for why, root := range brokenProjects(t) {
		for _, path := range []string{"/state.json", "/sessions.json", "/export.json"} {
			t.Run(path+"/"+why, func(t *testing.T) {
				var log syncBuf
				rec := httptest.NewRecorder()
				newOpenHandler(root, "", &log).ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
				if rec.Code != 500 {
					t.Fatalf("status = %d, want 500", rec.Code)
				}
				if rec.Body.String() != genericBody {
					t.Errorf("body = %q, want %q", rec.Body.String(), genericBody)
				}
				for _, leak := range []string{root, "telltale.db", "cannot read", "SQL", "not a database", "not a directory"} {
					if strings.Contains(rec.Body.String(), leak) {
						t.Errorf("the body %q holds %q", rec.Body.String(), leak)
					}
				}
				line := log.String()
				if !strings.HasPrefix(line, "telltale: ") || !strings.HasSuffix(line, "\n") || strings.Count(line, "\n") != 1 {
					t.Errorf("log = %q, want one line that starts with \"telltale: \"", line)
				}
				if !strings.Contains(line, path) || !strings.Contains(line, "cannot read "+dbPath(root)) {
					t.Errorf("log = %q, want the route and \"cannot read <the database>\"", line)
				}
			})
		}
	}
}

// Not an error: nothing recorded stays a 404 for the export and an empty answer for the others, and
// writes nothing to the log.
func TestNothingRecordedIsNotLoggedAsAnError(t *testing.T) {
	var log syncBuf
	root := t.TempDir()
	for path, want := range map[string]int{"/state.json": 200, "/sessions.json": 200, "/export.json": 404} {
		rec := httptest.NewRecorder()
		newOpenHandler(root, "", &log).ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != want {
			t.Errorf("%s = %d, want %d", path, rec.Code, want)
		}
	}
	if log.String() != "" {
		t.Errorf("log = %q, want nothing", log.String())
	}
}

// An export for a session that was never recorded is the person's mistake, not a server fault.
func TestAnUnknownSessionIsA404NotAServerError(t *testing.T) {
	s := newSession(t)
	s.edit()
	var log syncBuf
	rec := httptest.NewRecorder()
	newOpenHandler(s.root, "", &log).ServeHTTP(rec, httptest.NewRequest("GET", "/export.json?session=nope", nil))
	if rec.Code != 404 || log.String() != "" {
		t.Errorf("status %d, log %q; want 404 and no log", rec.Code, log.String())
	}
}

// Through `telltale open` itself: the line reaches the stderr the command was given.
func TestOpenWritesTheServerErrorToItsStderr(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the file system errors differ on Windows")
	}
	root := setUp(t)
	url, stop, _, errb := startOpenWaiting(t, root)
	// The folder was empty when the server started; now the database's directory is a file.
	if err := os.WriteFile(filepath.Join(root, ".telltale"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	res, body := get(t, url+"/state.json")
	if res.StatusCode != 500 || body != genericBody {
		t.Errorf("GET /state.json = %d %q, want 500 and the generic body", res.StatusCode, body)
	}
	if code := stop(); code != 0 {
		t.Errorf("exit code = %d", code)
	}
	if got := errb.String(); !strings.Contains(got, "/state.json") || !strings.Contains(got, "cannot read "+dbPath(root)) {
		t.Errorf("stderr = %q, want the route and the cause", got)
	}
}
