package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	notSetUpFmt = "telltale: not set up in %s. Run: telltale init\n"
	emptyFmt    = "telltale: nothing recorded yet in %s. Tell-Tale records Kiro sessions from now on; it cannot read earlier ones. " +
		"Start Kiro in this folder (kiro-cli chat), ask for a change, then run this command again.\n"
)

type command struct {
	name string
	run  func(root string, extra ...string) (code int, stdout, stderr string)
}

func commandsNeedingRecordings() []command {
	wrap := func(f func(args []string, out, errb *bytes.Buffer, root string) int, base ...string) func(string, ...string) (int, string, string) {
		return func(root string, extra ...string) (int, string, string) {
			var out, errb bytes.Buffer
			code := f(append(append([]string{}, base...), extra...), &out, &errb, root)
			return code, out.String(), errb.String()
		}
	}
	return []command{
		{"verdict", wrap(func(a []string, o, e *bytes.Buffer, r string) int { return runVerdict(a, o, e, r) })},
		{"verdict --json", wrap(func(a []string, o, e *bytes.Buffer, r string) int { return runVerdict(a, o, e, r) }, "--json")},
		{"export", wrap(func(a []string, o, e *bytes.Buffer, r string) int { return runExport(a, o, e, r) })},
		{"open", wrap(func(a []string, o, e *bytes.Buffer, r string) int {
			return runOpen(context.Background(), append(a, "--no-browser", "--port", "0"), o, e, r)
		})},
		{"sessions", wrap(func(a []string, o, e *bytes.Buffer, r string) int { return runSessions(a, o, e, r) })},
		{"sessions --json", wrap(func(a []string, o, e *bytes.Buffer, r string) int { return runSessions(a, o, e, r) }, "--json")},
	}
}

func wantCode(name string) int {
	if strings.HasPrefix(name, "sessions") {
		return 0 // a project with no recordings has no sessions: today's exit code
	}
	return 1
}

func TestNothingRecordedWithoutHookFileSaysNotSetUp(t *testing.T) {
	for _, c := range commandsNeedingRecordings() {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			code, out, errs := c.run(root)
			if code != wantCode(c.name) {
				t.Errorf("code = %d, want %d", code, wantCode(c.name))
			}
			if want := strings.Replace(notSetUpFmt, "%s", root, 1); errs != want {
				t.Errorf("stderr = %q\nwant %q", errs, want)
			}
			if strings.Contains(errs, "telltale.db") || strings.Contains(out, "telltale.db") {
				t.Errorf("the database path is shown: %q %q", out, errs)
			}
			if _, err := os.Stat(dbPath(root)); err == nil {
				t.Error("the command created a database")
			}
		})
	}
}

func TestNothingRecordedWithHookFileSaysNothingYet(t *testing.T) {
	for _, c := range commandsNeedingRecordings() {
		if c.name == "open" {
			continue // a set-up project with nothing recorded is served, not refused: openwait_test.go
		}
		for _, withDB := range []bool{false, true} {
			name := c.name
			if withDB {
				name += " (empty database)"
			}
			t.Run(name, func(t *testing.T) {
				root := t.TempDir()
				if code, _, errs := initCmd(root); code != 0 {
					t.Fatalf("init: %d %s", code, errs)
				}
				if withDB {
					openStore(t, root)
				}
				code, out, errs := c.run(root)
				if code != wantCode(c.name) {
					t.Errorf("code = %d, want %d", code, wantCode(c.name))
				}
				if want := strings.Replace(emptyFmt, "%s", root, 1); errs != want {
					t.Errorf("stderr = %q\nwant %q", errs, want)
				}
				if strings.Contains(errs, "telltale.db") || strings.Contains(out, "telltale.db") {
					t.Errorf("the database path is shown: %q %q", out, errs)
				}
			})
		}
	}
}

// stdout stays what a script expects: nothing, or an empty JSON array for sessions --json.
func TestNothingRecordedKeepsStdoutMachineReadable(t *testing.T) {
	want := map[string]string{"verdict": "", "verdict --json": "", "export": "", "open": "", "sessions": "", "sessions --json": "[]\n"}
	for _, c := range commandsNeedingRecordings() {
		t.Run(c.name, func(t *testing.T) {
			_, out, _ := c.run(t.TempDir())
			if out != want[c.name] {
				t.Errorf("stdout = %q, want %q", out, want[c.name])
			}
		})
	}
}

// A database that is there but cannot be read is a different fault, and its path is the useful part.
func TestUnreadableDatabaseStillNamesItsPath(t *testing.T) {
	for _, name := range []string{"verdict", "export", "sessions"} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			if err := os.MkdirAll(filepath.Dir(dbPath(root)), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(dbPath(root), []byte("this is not a database, and it is long enough to be read as one"), 0o600); err != nil {
				t.Fatal(err)
			}
			for _, c := range commandsNeedingRecordings() {
				if c.name != name {
					continue
				}
				code, _, errs := c.run(root)
				if code != 1 || !strings.Contains(errs, dbPath(root)) {
					t.Errorf("code = %d, stderr = %q, want 1 and the path %s", code, errs, dbPath(root))
				}
				if strings.Contains(errs, "nothing recorded yet") || strings.Contains(errs, "not set up") {
					t.Errorf("an unreadable database was called empty: %q", errs)
				}
			}
		})
	}
}
