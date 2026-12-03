package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func sessionsCmd(root string, args ...string) (int, string, string) {
	var out, errb bytes.Buffer
	code := runSessions(args, &out, &errb, root)
	return code, out.String(), errb.String()
}

func TestSessionsOnEmptyDatabasePrintsNothing(t *testing.T) {
	root := t.TempDir()
	openStore(t, root)
	code, out, errs := sessionsCmd(root)
	if code != 0 || out != "" || errs != "" {
		t.Fatalf("code=%d out=%q err=%q", code, out, errs)
	}
}

func TestSessionsWithoutDatabasePrintsNothing(t *testing.T) {
	code, out, _ := sessionsCmd(t.TempDir())
	if code != 0 || out != "" {
		t.Fatalf("code=%d out=%q", code, out)
	}
}

func twoSessions(t *testing.T) *session {
	s := newSession(t) // s1: edit, passing test -> VERIFIED
	s.edit()
	s.test("ok\n\nExit Code: 0")
	later := &session{t, s.root, "s2"} // s2: edit only -> UNVERIFIED
	later.edit()
	return s
}

func TestSessionsPrintsOneLinePerSessionNewestFirst(t *testing.T) {
	s := twoSessions(t)
	code, out, errs := sessionsCmd(s.root)
	if code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	lines := strings.Split(strings.TrimSuffix(out, "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("want 2 lines, got %q", out)
	}
	f0, f1 := strings.Split(lines[0], "  "), strings.Split(lines[1], "  ")
	if len(f0) != 4 || f0[0] != "s2" || f0[2] != "1" || f0[3] != "UNVERIFIED" {
		t.Fatalf("line 0 = %q", lines[0])
	}
	if len(f1) != 4 || f1[0] != "s1" || f1[2] != "2" || f1[3] != "VERIFIED" {
		t.Fatalf("line 1 = %q", lines[1])
	}
}

func TestSessionsJSON(t *testing.T) {
	s := twoSessions(t)
	_, out, _ := sessionsCmd(s.root, "--json")
	var got []map[string]any
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("not JSON: %v: %q", err, out)
	}
	if len(got) != 2 || got[0]["session_id"] != "s2" || got[0]["verdict"] != "UNVERIFIED" ||
		got[1]["event_count"] != float64(2) || got[0]["start_time"] == "" {
		t.Fatalf("got %v", got)
	}
}

func TestSessionsJSONEmptyIsArray(t *testing.T) {
	_, out, _ := sessionsCmd(t.TempDir(), "--json")
	if strings.TrimSpace(out) != "[]" {
		t.Fatalf("out=%q", out)
	}
}
