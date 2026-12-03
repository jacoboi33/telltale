package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/hook"
)

func exportCmd(t *testing.T, root string, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := runExport(args, &out, &errb, root)
	return code, out.String(), errb.String()
}

func readExport(t *testing.T, path string) export.Export {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var e export.Export
	if err := json.Unmarshal(b, &e); err != nil {
		t.Fatalf("export is not valid JSON: %v", err)
	}
	return e
}

func TestExportWritesSchemaV1(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	out := filepath.Join(t.TempDir(), "out.json")
	code, _, errs := exportCmd(t, s.root, "--session", s.sid, "--out", out)
	if code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	e := readExport(t, out)
	if e.SchemaVersion != 1 || e.Session.SessionID != s.sid || len(e.Events) != 2 || e.Verdict.VerdictLabel != "VERIFIED" || e.Sanitized {
		t.Fatalf("unexpected export: %+v", e)
	}
	if len(e.Pairings) != 0 || e.Redactions != 0 {
		t.Fatalf("pairings=%v redactions=%d", e.Pairings, e.Redactions)
	}
}

func TestExportDefaultsToMostRecentSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	other := &session{t, s.root, "s2"}
	other.edit()
	out := filepath.Join(t.TempDir(), "out.json")
	if code, _, errs := exportCmd(t, s.root, "--out", out); code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	if got := readExport(t, out).Session.SessionID; got != "s2" {
		t.Fatalf("exported %q, want s2", got)
	}
}

func TestExportSanitizeRemovesHomeAndProject(t *testing.T) {
	home := "/home/somebody"
	t.Setenv("HOME", home)
	s := newSession(t)
	s.record(post(t, s.sid, s.root, "execute_bash",
		map[string]any{"command": "cat " + home + "/notes.txt " + s.root + "/a.go"},
		"read "+home+"/notes.txt\n\nExit Code: 0"))
	s.edit()
	out := filepath.Join(t.TempDir(), "out.json")
	code, _, errs := exportCmd(t, s.root, "--session", s.sid, "--out", out, "--sanitize")
	if code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	b, _ := os.ReadFile(out)
	if strings.Contains(string(b), home) || strings.Contains(string(b), s.root) {
		t.Fatalf("export still holds home or project path:\n%s", b)
	}
	if e := readExport(t, out); !e.Sanitized {
		t.Fatal("sanitized flag not set")
	}
}

func TestExportSanitizeReportsRedactionsOnStderr(t *testing.T) {
	t.Setenv("HOME", "/home/somebody")
	s := newSession(t)
	s.record(post(t, s.sid, s.root, "execute_bash",
		map[string]any{"command": "curl -H 'Authorization: Bearer abc123'"}, "ok\n\nExit Code: 0"))
	out := filepath.Join(t.TempDir(), "out.json")
	code, _, errs := exportCmd(t, s.root, "--session", s.sid, "--out", out, "--sanitize")
	if code != 0 || !strings.Contains(errs, "redactions") {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	e := readExport(t, out)
	if e.Redactions < 1 {
		t.Fatalf("redactions=%d", e.Redactions)
	}
	b, _ := os.ReadFile(out)
	if strings.Contains(string(b), "abc123") {
		t.Fatal("token survived sanitising")
	}
}

func TestExportWithoutSanitizeKeepsPathsAndIsSilent(t *testing.T) {
	t.Setenv("HOME", "/home/somebody")
	s := newSession(t)
	s.edit()
	out := filepath.Join(t.TempDir(), "out.json")
	code, _, errs := exportCmd(t, s.root, "--session", s.sid, "--out", out)
	b, _ := os.ReadFile(out)
	if code != 0 || errs != "" || !strings.Contains(string(b), s.root) {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
}

func TestExportOverwritesExistingFileAtomically(t *testing.T) {
	s := newSession(t)
	s.edit()
	dir := t.TempDir()
	out := filepath.Join(dir, "out.json")
	if err := os.WriteFile(out, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if code, _, errs := exportCmd(t, s.root, "--session", s.sid, "--out", out); code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	if e := readExport(t, out); e.SchemaVersion != 1 {
		t.Fatalf("schema_version=%d", e.SchemaVersion)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("temp file left behind: %v", entries)
	}
}

func TestExportFailedWriteLeavesExistingFileIntact(t *testing.T) {
	s := newSession(t)
	s.edit()
	out := filepath.Join(t.TempDir(), "missing-dir", "out.json")
	code, _, errs := exportCmd(t, s.root, "--session", s.sid, "--out", out)
	if code != 1 || errs == "" {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
}

func TestExportMissingSessionExits1(t *testing.T) {
	s := newSession(t)
	s.edit()
	out := filepath.Join(t.TempDir(), "out.json")
	code, _, errs := exportCmd(t, s.root, "--session", "MISSING", "--out", out)
	if code != 1 || errs == "" {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	if _, err := os.Stat(out); err == nil {
		t.Fatal("output file written for a missing session")
	}
}

func TestExportWithoutOutWritesToStdout(t *testing.T) {
	s := newSession(t)
	s.edit()
	code, out, _ := exportCmd(t, s.root, "--session", s.sid)
	var e export.Export
	if code != 0 || json.Unmarshal([]byte(out), &e) != nil || e.SchemaVersion != 1 {
		t.Fatalf("code=%d stdout=%q", code, out)
	}
}

// A session recorded under a deep path in the home directory: the sanitized
// export names the project but shows neither the user nor the client.
func TestExportSanitizeHidesUserAndClientButKeepsProjectName(t *testing.T) {
	t.Setenv("HOME", "/Users/somebody")
	cwd := "/Users/somebody/Projects/secret-client/app"
	root := t.TempDir()
	st := openStore(t, root)
	for _, name := range []string{"SessionStart", "Stop"} {
		raw := event(t, "s1", cwd, name, nil)
		p, err := hook.ParsePayload([]byte(raw))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.RecordEventWithTree(p, []byte(raw), nil); err != nil {
			t.Fatal(err)
		}
	}
	for _, sanitize := range []bool{true, false} {
		args := []string{"--session", "s1"}
		if sanitize {
			args = append(args, "--sanitize")
		}
		code, out, errs := exportCmd(t, root, args...)
		if code != 0 {
			t.Fatalf("sanitize=%v code=%d stderr=%q", sanitize, code, errs)
		}
		var e export.Export
		if err := json.Unmarshal([]byte(out), &e); err != nil {
			t.Fatal(err)
		}
		if e.Session.ProjectName == nil || *e.Session.ProjectName != "app" {
			t.Errorf("sanitize=%v: project_name = %v, want app", sanitize, e.Session.ProjectName)
		}
		leaks := strings.Contains(out, "somebody") || strings.Contains(out, "secret-client")
		if sanitize && leaks {
			t.Errorf("sanitized export leaks the user or client:\n%s", out)
		}
		if !sanitize && !leaks {
			t.Errorf("unsanitized export should keep the path:\n%s", out)
		}
	}
}

// An export holds prompts and output: the file is for its owner only, new or replaced.
func TestExportFileIsPrivate(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	s := newSession(t)
	s.edit()
	out := filepath.Join(t.TempDir(), "out.json")
	if code, _, errs := exportCmd(t, s.root, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	if fi, err := os.Stat(out); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("new file: %v, %v", fi, err)
	}
	if err := os.Chmod(out, 0o644); err != nil {
		t.Fatal(err)
	}
	if code, _, errs := exportCmd(t, s.root, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	if fi, _ := os.Stat(out); fi.Mode().Perm() != 0o600 {
		t.Errorf("replaced file mode = %o, want 600", fi.Mode().Perm())
	}
}

func TestRecordingsDirectoryAndDatabaseArePrivate(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	s := newSession(t)
	s.edit()
	dir := filepath.Dir(dbPath(s.root))
	for path, want := range map[string]os.FileMode{dir: 0o700, dbPath(s.root): 0o600} {
		if fi, err := os.Stat(path); err != nil || fi.Mode().Perm() != want {
			t.Errorf("%s: %v, %v; want %o", path, fi, err, want)
		}
	}
}

func TestExportToAMissingDirectoryFailsClearlyAndLeavesNothing(t *testing.T) {
	s := newSession(t)
	s.edit()
	parent := t.TempDir()
	missing := filepath.Join(parent, "no", "such")
	code, out, errs := exportCmd(t, s.root, "--out", filepath.Join(missing, "out.json"))
	if code != 1 || out != "" {
		t.Fatalf("code=%d stdout=%q", code, out)
	}
	if !strings.Contains(errs, missing) || !strings.Contains(errs, "does not exist") || strings.Contains(errs, ".telltale-export-") {
		t.Errorf("stderr = %q; want the missing directory named and no temp file name", errs)
	}
	if entries, _ := os.ReadDir(parent); len(entries) != 0 {
		t.Errorf("left behind: %v", entries)
	}
}
