package main

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	// The same driver the store uses, to make a database the store did not make.
	_ "modernc.org/sqlite"
)

// An unreachable database is not an empty one (recorder-and-verdict task 69). Only "no such file"
// means nothing was recorded; any other error from the file system is a fault to report.

// unreachableProject returns a project whose database cannot be looked at, in each way the test
// can make that happen on this machine.
func unreachableProjects(t *testing.T) map[string]string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the file system errors differ on Windows")
	}
	out := map[string]string{}

	// .telltale is a file, so the database path has no directory to look in: ENOTDIR, not ENOENT.
	file := t.TempDir()
	if err := os.WriteFile(filepath.Join(file, ".telltale"), []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}
	out["a file where the directory should be"] = file

	// A directory nobody can enter: EACCES. Root can enter anything, so the case needs another user.
	if os.Geteuid() != 0 {
		locked := t.TempDir()
		dir := filepath.Dir(dbPath(locked))
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		openStore(t, locked).Close()
		if err := os.Chmod(dir, 0o000); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { os.Chmod(dir, 0o700) })
		out["a directory that cannot be entered"] = locked
	}
	return out
}

func TestACommandReportsADatabaseItCannotReachAndExitsWith1(t *testing.T) {
	for why, root := range unreachableProjects(t) {
		for _, c := range commandsNeedingRecordings() {
			t.Run(c.name+"/"+why, func(t *testing.T) {
				code, out, errs := c.run(root)
				if code != 1 {
					t.Errorf("exit code = %d, want 1", code)
				}
				if !strings.HasPrefix(errs, "telltale: cannot read "+dbPath(root)+": ") {
					t.Errorf("stderr = %q, want it to start with \"telltale: cannot read <the database>: \"", errs)
				}
				if n := strings.Count(errs, dbPath(root)); n != 1 {
					t.Errorf("stderr names the database %d times, want once: %q", n, errs)
				}
				for _, wrong := range []string{"nothing recorded", "not set up", "Run: telltale init"} {
					if strings.Contains(errs, wrong) {
						t.Errorf("an unreachable database was called empty (%q): %q", wrong, errs)
					}
				}
				if out != "" {
					t.Errorf("stdout = %q, want nothing: a script must not take this for an empty list", out)
				}
			})
		}
	}
}

func TestTheServerAnswers500WhenTheDatabaseCannotBeReached(t *testing.T) {
	for why, root := range unreachableProjects(t) {
		for _, path := range []string{"/state.json", "/sessions.json", "/export.json"} {
			t.Run(path+"/"+why, func(t *testing.T) {
				rec := httptest.NewRecorder()
				quietHandler(root, "").ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
				if rec.Code != 500 {
					t.Errorf("status = %d, want 500 (body %q)", rec.Code, rec.Body.String())
				}
			})
		}
	}
}

// A project with no database stays what it was: nothing recorded, an empty state, a 404 for the export.
func TestAMissingDatabaseIsStillNothingRecorded(t *testing.T) {
	root := t.TempDir()
	for path, want := range map[string]int{"/state.json": 200, "/sessions.json": 200, "/export.json": 404} {
		rec := httptest.NewRecorder()
		quietHandler(root, "").ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != want {
			t.Errorf("GET %s = %d, want %d", path, rec.Code, want)
		}
	}
}

func TestOnlyAMissingFileMeansNothingRecorded(t *testing.T) {
	root := t.TempDir()
	path, err := locateDB(root)
	if _, ok := isNothingRecorded(err); !ok || path != dbPath(root) {
		t.Errorf("locateDB of a project with no database = %q, %v; want its path and nothing recorded", path, err)
	}
	for name, e := range map[string]error{
		"a permission error": &os.PathError{Op: "stat", Path: "x", Err: os.ErrPermission},
		"an I/O error":       errors.New("input/output error"),
		"nil":                nil,
	} {
		if _, ok := isNothingRecorded(e); ok {
			t.Errorf("%s was taken for nothing recorded", name)
		}
	}
	wrapped := fmt.Errorf("outer: %w", nothingRecorded(root))
	if nr, ok := isNothingRecorded(wrapped); !ok || nr.dir != root {
		t.Errorf("a wrapped nothing-recorded error was not found: %v", ok)
	}
}

func TestUnreadableNamesWhatCouldNotBeReadAndKeepsTheCause(t *testing.T) {
	cause := os.ErrPermission
	err := unreadable("/p/telltale.db", cause)
	if err.Error() != "cannot read /p/telltale.db: "+cause.Error() || !errors.Is(err, cause) {
		t.Errorf("unreadable = %q, errors.Is cause = %v", err, errors.Is(err, cause))
	}
}

// A file that is a database, with tables the store cannot use, fails inside the store: the project
// is then unreadable, with the path, and not empty.
func TestADatabaseWithTheWrongTablesIsReportedWithItsPath(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Dir(dbPath(root)), 0o700); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", dbPath(root))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE sessions (note TEXT)`); err != nil {
		t.Fatal(err)
	}
	db.Close()

	if _, err := loadSession(root, ""); err == nil || !strings.HasPrefix(err.Error(), "cannot read "+dbPath(root)+": ") {
		t.Errorf("loadSession: %v, want \"cannot read <the database>: ...\"", err)
	}
	if _, err := loadSession(root, "some-id"); err == nil || !strings.HasPrefix(err.Error(), "cannot read "+dbPath(root)+": ") {
		t.Errorf("loadSession with an id: %v, want \"cannot read <the database>: ...\"", err)
	}
	if _, err := listSessions(root); err == nil || !strings.HasPrefix(err.Error(), "cannot read "+dbPath(root)+": ") {
		t.Errorf("listSessions: %v, want \"cannot read <the database>: ...\"", err)
	}
	_, err = loadSession(root, "")
	if _, none := isNothingRecorded(err); none {
		t.Errorf("called empty: %v", err)
	}
}

// The cause of a failed stat is the operating system's words, without the path the error carries:
// the message already names it.
func TestTheCauseOfAnUnreachableDatabaseDoesNotRepeatThePathAndKeepsItsKind(t *testing.T) {
	for why, root := range unreachableProjects(t) {
		_, err := locateDB(root)
		if err == nil || strings.Count(err.Error(), dbPath(root)) != 1 {
			t.Errorf("%s: %v, want the path once", why, err)
		}
		var pe *os.PathError
		if errors.As(err, &pe) {
			t.Errorf("%s: the cause is still a path error (%v): the path is repeated", why, pe)
		}
	}
	root := unreachableProjects(t)["a file where the directory should be"]
	if _, err := locateDB(root); err == nil || !strings.HasSuffix(err.Error(), "not a directory") {
		t.Errorf("err = %v, want it to end with the system's words", err)
	}
	if runtime.GOOS != "windows" && os.Geteuid() != 0 {
		root := unreachableProjects(t)["a directory that cannot be entered"]
		if _, err := locateDB(root); !errors.Is(err, os.ErrPermission) {
			t.Errorf("err = %v, want errors.Is(err, os.ErrPermission) to still work", err)
		}
	}
}
