package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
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
	if code != 3 || !strings.Contains(out, "UNVERIFIED") || !strings.Contains(out, "[NO_TEST_RUN]") || !strings.Contains(out, "(events: 1)") {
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
		ExitCode  *int   `json:"exit_code"`
		Findings  []struct {
			RuleID   string `json:"rule_id"`
			Severity string `json:"severity"`
			Evidence []int  `json:"evidence"`
		} `json:"findings"`
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("stdout is not JSON: %v\n%s", err, out)
	}
	if code != 3 || got.Verdict != "UNVERIFIED" || got.SessionID != s.sid || got.ExitCode == nil || *got.ExitCode != 3 ||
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
	if code != 0 || !strings.Contains(out, "[CHANGE_TRACKING_LIMITED] This project is not a git work tree, so only edits made with Kiro's edit tools are seen; files changed by shell commands are not. (events: )") ||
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
