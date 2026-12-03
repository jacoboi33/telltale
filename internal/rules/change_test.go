package rules

import (
	"sort"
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

// testAfterSed is one command that ran sed and then the tests (the tests are the
// last segment), as ClassifySession sets it.
func testAfterSed(seq int, outcome string) norm.NormEvent {
	e := bash(seq, "sed -i x mathx/median.go && go test ./...", outcome+"\n\nExit Code: 0")
	e.ChangedFiles = []string{"mathx/median.go"}
	e.CountsAsChange = true
	return e
}

// sedAfterTest is one command that ran the tests and then sed: the order is unknown.
func sedAfterTest(seq int, outcome string) norm.NormEvent {
	e := bash(seq, "go test ./... && sed -i x mathx/median.go", outcome+"\n\nExit Code: 0")
	e.ChangedFiles = []string{"mathx/median.go"}
	e.CountsAsChange = true
	e.OrderUnknown = true
	return e
}

const okOutput = "ok  \tmathx\t0.1s"

func TestOrderInsideOneCommand(t *testing.T) {
	orderMsg := func(n int) string {
		return "Step " + string(rune('0'+n)) + " changed files and ran tests in one command, and the tests were not the last thing it did, so nothing shows the tests saw the final change."
	}
	tests := []struct {
		name    string
		events  []norm.NormEvent
		label   VerdictLabel
		wantIDs string
	}{
		{"change then tests as last segment, passed", []norm.NormEvent{testAfterSed(1, okOutput)}, Verified, ""},
		{"change then tests as last segment, failed", []norm.NormEvent{testAfterSed(1, "FAIL")}, Unverified, "LAST_TEST_FAILED,FAILED_COMMAND_NOT_RERUN"},
		{"tests then change in one command", []norm.NormEvent{sedAfterTest(1, okOutput)}, Unverified, "TEST_ORDER_UNKNOWN"},
		{"a later passing test run resolves it", []norm.NormEvent{sedAfterTest(1, okOutput), passTest(2)}, Verified, ""},
		{"a later failing test run is judged on its own", []norm.NormEvent{sedAfterTest(1, okOutput), failTest(2)}, Unverified, "LAST_TEST_FAILED,FAILED_COMMAND_NOT_RERUN"},
		{"an edit after it: both say so", []norm.NormEvent{sedAfterTest(1, okOutput), edit(2)}, Unverified, "EDIT_AFTER_LAST_TEST,TEST_ORDER_UNKNOWN"},
		{"after an edit that the same command's tests saw", []norm.NormEvent{edit(1), sedAfterTest(2, okOutput)}, Unverified, "TEST_ORDER_UNKNOWN"},
		{"its tests failed too", []norm.NormEvent{sedAfterTest(1, "FAIL")}, Unverified, "LAST_TEST_FAILED,TEST_ORDER_UNKNOWN,FAILED_COMMAND_NOT_RERUN"},
		{"its tests have no usable result", []norm.NormEvent{sedAfterTest(1, "")}, Unverified, "TEST_ORDER_UNKNOWN"},
	}
	for _, tc := range tests {
		v := withoutLimitNote(RunVerdict("s", tc.events, nil))
		got := strings.Join(ruleIDs(v), ",")
		if v.Label != tc.label || sortedIDs(got) != sortedIDs(tc.wantIDs) {
			t.Errorf("%s: %s [%s], want %s [%s]", tc.name, v.Label, got, tc.label, tc.wantIDs)
		}
	}
	v := RunVerdict("s", []norm.NormEvent{edit(1), sedAfterTest(2, okOutput)}, nil)
	f := find(v, "TEST_ORDER_UNKNOWN")
	if f == nil || f.Severity != SeverityError || f.Explanation != orderMsg(2) || len(f.Evidence) != 1 || f.Evidence[0] != 2 {
		t.Errorf("finding = %+v, want an error with %q", f, orderMsg(2))
	}
	if v.Summary != orderMsg(2) {
		t.Errorf("summary = %q", v.Summary)
	}
}

func sortedIDs(csv string) string {
	parts := strings.Split(csv, ",")
	sort.Strings(parts)
	return strings.Join(parts, ",")
}

// Without pairings every event is its own step, so the step is the position, not the seq.
func TestVerifiedSummaryNamesThePassingTestRun(t *testing.T) {
	long := "go test -run " + strings.Repeat("TestVeryLongName", 8) + " ./..."
	tests := []struct {
		name   string
		events []norm.NormEvent
		want   string
	}{
		{"plain", []norm.NormEvent{edit(1), passTest(2)}, "The last change was followed by a passing test run: go test ./... (step 2)."},
		{"the test segment of a longer command", []norm.NormEvent{testAfterSed(6, okOutput)}, "The last change was followed by a passing test run: go test ./... (step 1)."},
		{"a pipe stays in the segment", []norm.NormEvent{edit(1), bash(3, "cd x && go test ./... 2>&1 | tail -5", okOutput+"\n\nExit Code: 0")},
			"The last change was followed by a passing test run: go test ./... 2>&1 | tail -5 (step 2)."},
		{"the last of several test runs", []norm.NormEvent{edit(1), failTest(2), edit(3), passTest(4)},
			"The last change was followed by a passing test run: go test ./... (step 4)."},
		{"a long segment is shortened", []norm.NormEvent{edit(1), bash(2, long, okOutput+"\n\nExit Code: 0")},
			"The last change was followed by a passing test run: " + long[:79] + "… (step 2)."},
	}
	for _, tc := range tests {
		v := RunVerdict("s", tc.events, nil)
		if v.Label != Verified && tc.name != "the last of several test runs" {
			t.Errorf("%s: label %s %v", tc.name, v.Label, ruleIDs(v))
		}
		if v.Summary != tc.want {
			t.Errorf("%s: summary\n got %q\nwant %q", tc.name, v.Summary, tc.want)
		}
	}
}
