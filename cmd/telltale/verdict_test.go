package main

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
)

func verdictCmd(t *testing.T, root string, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := runVerdict(args, &out, &errb, root)
	return code, out.String(), errb.String()
}

func TestVerdictVerifiedSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	code, out, errs := verdictCmd(t, s.root, "--session", s.sid)
	if code != 0 || !strings.Contains(out, "VERIFIED") || strings.Contains(out, "UNVERIFIED") || errs != "" {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func TestVerdictUnverifiedSessionShowsRuleAndEvidence(t *testing.T) {
	s := newSession(t)
	s.edit()
	code, out, _ := verdictCmd(t, s.root, "--session", s.sid)
	if code != 3 || !strings.Contains(out, "UNVERIFIED") || !strings.Contains(out, "[NO_TEST_RUN]") || !strings.Contains(out, "(step 1)") {
		t.Fatalf("code=%d stdout=%q", code, out)
	}
}

func TestVerdictDefaultsToMostRecentSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	other := &session{t, s.root, "s2"}
	other.edit()
	code, out, _ := verdictCmd(t, s.root)
	if code != 3 || !strings.Contains(out, "UNVERIFIED") {
		t.Fatalf("most recent session s2 is unverified; code=%d stdout=%q", code, out)
	}
}

func TestVerdictJSON(t *testing.T) {
	s := newSession(t)
	s.edit()
	code, out, _ := verdictCmd(t, s.root, "--session", s.sid, "--json")
	var got struct {
		Verdict   string `json:"verdict"`
		SessionID string `json:"session_id"`
		Summary   string `json:"summary"`
		Findings  []struct {
			RuleID   string `json:"rule_id"`
			Severity string `json:"severity"`
			Evidence []int  `json:"evidence"`
		} `json:"findings"`
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("stdout is not JSON: %v\n%s", err, out)
	}
	if code != 3 || got.Verdict != "UNVERIFIED" || got.SessionID != s.sid ||
		got.Summary == "" || len(got.Findings) == 0 || got.Findings[0].RuleID != "NO_TEST_RUN" {
		t.Fatalf("code=%d got=%+v", code, got)
	}
}

func TestVerdictJSONFindingsIsArrayWhenEmpty(t *testing.T) {
	s := newSession(t)
	// A clean snapshot: the project is a git work tree, so no tracking note.
	s.record(event(t, s.sid, s.root, "SessionStart", map[string]any{"telltale_tree_state": jsonValue(t, `{"entries":[]}`)}))
	s.edit()
	s.test("ok\n\nExit Code: 0")
	_, out, _ := verdictCmd(t, s.root, "--session", s.sid, "--json")
	if !strings.Contains(out, `"findings": []`) && !strings.Contains(out, `"findings":[]`) {
		t.Fatalf("findings must be an empty array, got %s", out)
	}
}

func TestVerdictNotesLimitedChangeTrackingOutsideGit(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	code, out, _ := verdictCmd(t, s.root, "--session", s.sid)
	if code != 0 || !strings.Contains(out, "[CHANGE_TRACKING_LIMITED] This project is not a git work tree, so only edits made with Kiro's edit tools are seen; files changed by shell commands are not.\n") ||
		!strings.HasPrefix(out, "VERIFIED\n") {
		t.Fatalf("code=%d out=%q", code, out)
	}
}

func TestVerdictMissingSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	code, out, errs := verdictCmd(t, s.root, "--session", "MISSING")
	if code != 1 || out != "" || !strings.Contains(errs, "MISSING") {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func TestVerdictWithNoRecordings(t *testing.T) {
	code, _, errs := verdictCmd(t, t.TempDir())
	if code != 1 || errs == "" {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
}

func TestVerdictBadFlag(t *testing.T) {
	code, _, errs := verdictCmd(t, t.TempDir(), "--nope")
	if code != 1 || errs == "" {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
}

func TestVerdictShowsPathRelativeToTheProject(t *testing.T) {
	s := newSession(t)
	abs := s.root + "/mathx/median.go"
	s.record(post(t, s.sid, s.root, "str_replace", map[string]any{"path": abs, "oldStr": "a", "newStr": "b"}, "Replaced text in "+abs))
	var out, errb bytes.Buffer
	if code := runVerdict(nil, &out, &errb, s.root); code != 3 {
		t.Fatalf("code=%d stderr=%q", code, errb.String())
	}
	if strings.Contains(out.String(), s.root) || strings.Count(out.String(), "mathx/median.go was edited and no test command") != 2 {
		t.Fatalf("output = %q", out.String())
	}
}

// verdict --json prints the same object as the export's "verdict" member, and
// nothing else, with the exit codes of the text form.
func TestVerdictJSONHasTheShapeOfTheExportVerdict(t *testing.T) {
	cases := []struct {
		name  string
		setup func(s *session)
		code  int
		label string
	}{
		{"unverified", func(s *session) { s.edit() }, 3, "UNVERIFIED"},
		{"verified", func(s *session) { s.edit(); s.test("ok\n\nExit Code: 0") }, 0, "VERIFIED"},
		{"no changes", func(s *session) { s.record(event(t, s.sid, s.root, "SessionStart", nil)) }, 0, "NO_CHANGES"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := newSession(t)
			c.setup(s)
			code, out, errs := verdictCmd(t, s.root, "--session", s.sid, "--json")
			if code != c.code {
				t.Fatalf("code = %d, want %d (stderr %q)", code, c.code, errs)
			}
			var got export.Verdict
			dec := json.NewDecoder(strings.NewReader(out))
			dec.DisallowUnknownFields()
			if err := dec.Decode(&got); err != nil {
				t.Fatalf("stdout is not an export verdict: %v\n%s", err, out)
			}
			if dec.More() {
				t.Fatalf("stdout holds more than one JSON value:\n%s", out)
			}
			if got.VerdictLabel != c.label {
				t.Fatalf("verdict = %q, want %q", got.VerdictLabel, c.label)
			}
			var raw map[string]json.RawMessage
			json.Unmarshal([]byte(out), &raw)
			if len(raw) != 5 {
				t.Errorf("want members verdict, session_id, summary, findings, guard; got %v", raw)
			}
			_, eout, _ := exportCmd(t, s.root, "--session", s.sid)
			var e export.Export
			if err := json.Unmarshal([]byte(eout), &e); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, e.Verdict) {
				t.Errorf("verdict --json differs from the export's verdict:\n got %+v\nwant %+v", got, e.Verdict)
			}
		})
	}
}

func TestVerdictJSONErrorKeepsStdoutEmptyAndExits1(t *testing.T) {
	s := newSession(t)
	s.edit()
	code, out, errs := verdictCmd(t, s.root, "--session", "nope", "--json")
	if code != 1 || out != "" || errs == "" {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func TestEvidenceNote(t *testing.T) {
	tests := []struct {
		steps []int
		want  string
	}{
		{nil, ""},
		{[]int{}, ""},
		{[]int{4}, " (step 4)"},
		{[]int{4, 7}, " (steps 4, 7)"},
		{[]int{1, 2, 10}, " (steps 1, 2, 10)"},
	}
	for _, tc := range tests {
		if got := evidenceNote(tc.steps); got != tc.want {
			t.Errorf("evidenceNote(%v) = %q, want %q", tc.steps, got, tc.want)
		}
	}
}

// A Pre and its Post are one step, so the text output names the step, not an event number.
func TestVerdictTextNamesSteps(t *testing.T) {
	s := newSession(t)
	in := map[string]any{"path": "a.go", "oldStr": "a", "newStr": "b"}
	s.record(event(t, s.sid, s.root, "UserPromptSubmit", map[string]any{"prompt": "fix it"}))
	s.record(event(t, s.sid, s.root, "PreToolUse", map[string]any{"tool_name": "str_replace", "tool_input": in}))
	s.record(post(t, s.sid, s.root, "str_replace", in, "Replaced text in a.go"))
	code, out, _ := verdictCmd(t, s.root, "--session", s.sid)
	if code != 3 || !strings.Contains(out, "[NO_TEST_RUN]") || !strings.Contains(out, "(step 2)") || strings.Contains(out, "events:") {
		t.Fatalf("code=%d stdout=%q: the edit is event 3 but step 2", code, out)
	}
}
