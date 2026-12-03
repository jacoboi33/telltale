package rules

import (
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
)

// sedChange is a command that changed mathx/median.go, as ClassifySession sets it.
func sedChange(seq int) norm.NormEvent {
	e := bash(seq, "sed -i x mathx/median.go", "Output:\n\n\nExit Code: 0")
	e.ChangedFiles = []string{"mathx/median.go"}
	e.CountsAsChange = true
	return e
}

func TestCommandThatChangedFilesIsAChange(t *testing.T) {
	tests := []struct {
		name    string
		events  []norm.NormEvent
		label   VerdictLabel
		wantIDs string
	}{
		{"change and no test", []norm.NormEvent{sedChange(1)}, Unverified, "NO_TEST_RUN"},
		{"change then passing test", []norm.NormEvent{sedChange(1), passTest(2)}, Verified, ""},
		{"change, test, change", []norm.NormEvent{sedChange(1), passTest(2), sedChange(3)}, Unverified, "EDIT_AFTER_LAST_TEST"},
		{"edit tool, test, command change", []norm.NormEvent{edit(1), passTest(2), sedChange(3)}, Unverified, "EDIT_AFTER_LAST_TEST"},
		{"change then failing test", []norm.NormEvent{sedChange(1), failTest(2)}, Unverified, "LAST_TEST_FAILED,FAILED_COMMAND_NOT_RERUN"},
	}
	for _, tc := range tests {
		v := RunVerdict("s", tc.events, nil)
		if v.Label != tc.label || strings.Join(ruleIDs(withoutLimitNote(v)), ",") != tc.wantIDs {
			t.Errorf("%s: %s %v, want %s [%s]", tc.name, v.Label, ruleIDs(v), tc.label, tc.wantIDs)
		}
	}
}

func TestCommandThatChangedNothingIsNotAChange(t *testing.T) {
	plain := bash(1, "ls", "Output:\n\n\nExit Code: 0")
	plain.ChangedFiles = []string{}
	if v := RunVerdict("s", []norm.NormEvent{plain, passTest(2)}, nil); v.Label != NoChanges {
		t.Errorf("label = %s, want NO_CHANGES", v.Label)
	}
}

func TestChangeExplanationNamesTheChangedFile(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{sedChange(1)}, nil)
	want := "mathx/median.go was changed by a command and no test command was run, so nothing shows the change works."
	if f := find(v, "NO_TEST_RUN"); f == nil || f.Explanation != want {
		t.Errorf("explanation = %+v, want %q", f, want)
	}
	if v.Summary != want {
		t.Errorf("summary = %q", v.Summary)
	}
	two := sedChange(1)
	two.ChangedFiles = []string{"a.go", "b.go", "c.go"}
	v = RunVerdict("s", []norm.NormEvent{two}, nil)
	if f := find(v, "NO_TEST_RUN"); f == nil || !strings.HasPrefix(f.Explanation, "a.go and 2 other files were changed by a command and no test") {
		t.Errorf("explanation = %+v", f)
	}
	v = RunVerdict("s", []norm.NormEvent{sedChange(1), passTest(2), sedChange(3)}, nil)
	if f := find(v, "EDIT_AFTER_LAST_TEST"); f == nil || !strings.HasPrefix(f.Explanation, "mathx/median.go was changed by a command after the last test run") {
		t.Errorf("explanation = %+v", f)
	}
}

// withoutLimitNote drops CHANGE_TRACKING_LIMITED, which task 26 adds and
// these tests are not about.
func withoutLimitNote(v Verdict) Verdict {
	var keep []Finding
	for _, f := range v.Findings {
		if f.RuleID != "CHANGE_TRACKING_LIMITED" {
			keep = append(keep, f)
		}
	}
	v.Findings = keep
	return v
}
