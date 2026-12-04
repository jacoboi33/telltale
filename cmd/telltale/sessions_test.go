package main

import (
	"bytes"
	"encoding/json"
	"fmt"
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
	if code != 0 || out != "" || !strings.Contains(errs, "nothing recorded yet in "+root+".") && !strings.Contains(errs, "not set up in "+root+".") {
		t.Fatalf("code=%d out=%q err=%q: want nothing on stdout and the reason on stderr", code, out, errs)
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
	if len(f0) != 4 || f0[0] != "s2" || f0[2] != "1 step" || f0[3] != "UNVERIFIED" {
		t.Fatalf("line 0 = %q", lines[0])
	}
	if len(f1) != 4 || f1[0] != "s1" || f1[2] != "2 steps" || f1[3] != "VERIFIED" {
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
		got[1]["event_count"] != float64(2) || got[1]["steps"] != float64(2) || got[0]["start_time"] == "" {
		t.Fatalf("got %v", got)
	}
}

func TestSessionsJSONEmptyIsArray(t *testing.T) {
	_, out, _ := sessionsCmd(t.TempDir(), "--json")
	if strings.TrimSpace(out) != "[]" {
		t.Fatalf("out=%q", out)
	}
}

// A session with permission events and a guard event: the listing's steps are the distinct `step`
// values of that session's export, and they are fewer than the events.
func TestListingStepsEqualTheDistinctStepsOfTheExport(t *testing.T) {
	for _, fixture := range []string{"stop-exit2-ignored.hooks.jsonl", "stop-exit1-continues.hooks.jsonl", "median-fix.hooks.jsonl"} {
		t.Run(fixture, func(t *testing.T) {
			dir := t.TempDir()
			for _, p := range fixturePayloads(t, fixture, dir, 0) {
				name := "record"
				if strings.Contains(p, `"hook_event_name":"Stop"`) {
					name = "stop-guard" // the guard speaks and records its own event
				}
				send(t, name, dir, p)
			}
			var out, errb bytes.Buffer
			if code := runExport(nil, &out, &errb, dir); code != 0 {
				t.Fatalf("export: %d %s", code, errb.String())
			}
			var e struct {
				Events []struct {
					Kind string `json:"kind"`
					Step int    `json:"step"`
				} `json:"events"`
			}
			if err := json.Unmarshal(out.Bytes(), &e); err != nil {
				t.Fatal(err)
			}
			distinct, kinds := map[int]bool{}, map[string]bool{}
			for _, ev := range e.Events {
				distinct[ev.Step] = true
				kinds[ev.Kind] = true
			}
			if !kinds["permission"] {
				t.Fatalf("fixture has no permission event: %v", kinds)
			}
			if fixture == "stop-exit2-ignored.hooks.jsonl" && !kinds["guard"] {
				t.Fatalf("no guard event: %v", kinds)
			}
			list, err := listSessions(dir)
			if err != nil || len(list) != 1 {
				t.Fatalf("listing %v, err %v", list, err)
			}
			if list[0].Steps != len(distinct) {
				t.Errorf("steps = %v, export has %d distinct steps", list[0].Steps, len(distinct))
			}
			if list[0].EventCount != len(e.Events) || list[0].EventCount <= len(distinct) {
				t.Errorf("event_count %d, events %d, steps %d: the two counts should differ", list[0].EventCount, len(e.Events), len(distinct))
			}
			_, text, _ := sessionsCmd(dir)
			if want := fmt.Sprintf("  %d steps  ", len(distinct)); !strings.Contains(text, want) {
				t.Errorf("text listing %q lacks %q", text, want)
			}
		})
	}
}
