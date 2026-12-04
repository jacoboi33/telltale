package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var homePathRe = regexp.MustCompile(`/(?:Users|home)/([A-Za-z0-9._-]+)`)

// placeholderUsers are the user names the tests and specs use in place of a real one.
var placeholderUsers = map[string]bool{"somebody": true, "a": true}

// homePathUsers returns the user name of every home path in text that is not a placeholder.
func homePathUsers(text string) []string {
	var out []string
	for _, m := range homePathRe.FindAllStringSubmatch(text, -1) {
		if !placeholderUsers[m[1]] {
			out = append(out, m[1])
		}
	}
	return out
}

func TestHomePathUsersFindsARealName(t *testing.T) {
	real := "/Users/" + "alice"
	got := homePathUsers("cd " + real + "/src && ls /home/" + "bob" + "/x")
	if len(got) != 2 || got[0] != "alice" || got[1] != "bob" {
		t.Fatalf("got %v, want [alice bob]", got)
	}
}

func TestHomePathUsersAcceptsThePlaceholders(t *testing.T) {
	if got := homePathUsers("/Users/somebody/p and '/Users/a b/telltale' and /Users/"); len(got) != 0 {
		t.Fatalf("got %v, want none", got)
	}
}

// guardMustRun says whether a guard that cannot run (git is missing, `git ls-files` fails) is a
// failure and not a skip: on a continuous-integration runner, where CI is set, a guard that quietly
// does not run is a guard that is gone. CI "" , "0" and "false" mean a person at a desk.
func guardMustRun(ci string) bool {
	return ci != "" && ci != "0" && ci != "false"
}

// cannotRun ends the test for a guard that could not run: a failure in CI, a skip elsewhere.
func cannotRun(t *testing.T, why string) {
	t.Helper()
	if guardMustRun(os.Getenv("CI")) {
		t.Fatalf("%s, and CI is set: the home-path guard did not run", why)
	}
	t.Skip(why)
}

func TestAGuardThatCannotRunFailsInCIAndSkipsAtADesk(t *testing.T) {
	for ci, want := range map[string]bool{"": false, "0": false, "false": false, "true": true, "1": true, "yes": true} {
		if got := guardMustRun(ci); got != want {
			t.Errorf("guardMustRun(%q) = %v, want %v", ci, got, want)
		}
	}
}

func TestTrackedFilesHoldNoRealHomePath(t *testing.T) {
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := exec.LookPath("git"); err != nil {
		cannotRun(t, "git is not available")
	}
	cmd := exec.Command("git", "ls-files", "-z")
	cmd.Dir = root
	out, err := cmd.Output()
	if err != nil {
		cannotRun(t, "git ls-files failed: "+err.Error())
	}
	for _, rel := range strings.Split(string(out), "\x00") {
		if rel == "" {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, rel))
		if err != nil || bytes.IndexByte(data, 0) >= 0 {
			continue // deleted in the work tree, or binary
		}
		if users := homePathUsers(string(data)); len(users) > 0 {
			t.Errorf("%s has a home path for %q; use /Users/somebody", rel, users[0])
		}
	}
}
