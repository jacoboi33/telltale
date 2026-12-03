package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/jacoboi33/telltale/internal/tree"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// TestMain replaces the browser launcher so no test opens a real browser, and the
// PATH lookup so init's output does not depend on the machine running the tests.
func TestMain(m *testing.M) {
	openBrowser = func(string) error { return nil }
	// init writes bare command names unless a test says telltale is off PATH.
	lookPath = func(string) (string, error) { return "/usr/local/bin/telltale", nil }
	// Tests do not run git unless they say so: a temp directory may sit inside a
	// repository on some machines, and snapshots would then depend on it.
	captureTree = func(string) *tree.Snapshot { return nil }
	os.Exit(m.Run())
}

// stubBrowser replaces the launcher for one test and returns the URLs it was
// asked to open. Read it only after runOpen has returned.
func stubBrowser(t *testing.T, err error) *[]string {
	t.Helper()
	var urls []string
	old := openBrowser
	openBrowser = func(u string) error { urls = append(urls, u); return err }
	t.Cleanup(func() { openBrowser = old })
	return &urls
}

func TestOpenNoBrowserDoesNotLaunchOne(t *testing.T) {
	urls := stubBrowser(t, nil)
	s := newSession(t)
	s.edit()
	_, stop := startOpen(t, s.root, "--port", "0", "--no-browser")
	if code := stop(); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if len(*urls) != 0 {
		t.Fatalf("launcher called with %v despite --no-browser", *urls)
	}
}

func TestOpenLaunchesTheBrowserAtThePrintedURL(t *testing.T) {
	urls := stubBrowser(t, nil)
	s := newSession(t)
	s.edit()
	url, stop := startOpen(t, s.root, "--port", "0")
	if code := stop(); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if !reflect.DeepEqual(*urls, []string{url}) {
		t.Fatalf("launcher got %v, want [%s]", *urls, url)
	}
}

func TestOpenIgnoresABrowserLaunchFailure(t *testing.T) {
	stubBrowser(t, errors.New("no display"))
	s := newSession(t)
	s.edit()
	url, stop := startOpen(t, s.root, "--port", "0")
	if r, _ := get(t, url+"/"); r.StatusCode != 200 {
		t.Fatalf("server not serving: %d", r.StatusCode)
	}
	if code := stop(); code != 0 {
		t.Fatalf("exit %d after a failed launch, want 0", code)
	}
}

func TestOpenDefaultsToTheMostRecentSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	(&session{t, s.root, "s2"}).edit()
	url, _ := startOpen(t, s.root, "--port", "0", "--no-browser")
	_, body := get(t, url+"/export.json")
	var e struct {
		Session struct {
			SessionID string `json:"session_id"`
		} `json:"session"`
	}
	json.Unmarshal([]byte(body), &e)
	if e.Session.SessionID != "s2" {
		t.Fatalf("served %q, want s2", e.Session.SessionID)
	}
}

func TestOpenRejectsUnknownFlag(t *testing.T) {
	stubBrowser(t, nil)
	var out, errb bytes.Buffer
	if code := runOpen(context.Background(), []string{"--bogus"}, &out, &errb, t.TempDir()); code != 1 || out.Len() != 0 || errb.Len() == 0 {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
	}
}

func TestBrowserCommand(t *testing.T) {
	const u = "http://127.0.0.1:7999"
	for goos, want := range map[string][]string{
		"darwin":  {"open", u},
		"linux":   {"xdg-open", u},
		"windows": {"rundll32", "url.dll,FileProtocolHandler", u},
	} {
		if got := browserCommand(goos, u); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %v, want %v", goos, got, want)
		}
	}
	if got := browserCommand("plan9", u); got != nil {
		t.Errorf("unsupported OS: %v, want nil", got)
	}
}

func TestExportOutDashWritesToStdout(t *testing.T) {
	s := newSession(t)
	s.edit()
	cwd, _ := os.Getwd()
	dir := t.TempDir()
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chdir(cwd) })

	code, out, errs := exportCmd(t, s.root, "--out", "-")
	var e struct {
		SchemaVersion int `json:"schema_version"`
	}
	if code != 0 || json.Unmarshal([]byte(out), &e) != nil || e.SchemaVersion != 1 || errs != "" {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
	if _, err := os.Stat(filepath.Join(dir, "-")); err == nil {
		t.Fatal(`--out - created a file named "-"`)
	}
	if strings.Contains(out, "\x00") {
		t.Fatal("binary output")
	}
}
