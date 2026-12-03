package rules

import (
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
)

const goFailOutput = "Output:\n--- FAIL: TestMedian (0.00s)\nFAIL\nFAIL\texample.com/toy/mathx\t0.094s\nFAIL"

// The exit code belongs to `cat`, the output shows the failure.
func maskedFail(seq int) norm.NormEvent {
	return bash(seq, "go test ./... 2>&1 | head -30; cat mathx/median.go", goFailOutput+"\n\n\nExit Code: 0")
}

func TestMaskedFailureIsAFailedTestRun(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), maskedFail(2)}, nil)
	if v.Label != Unverified {
		t.Fatalf("label = %s, want UNVERIFIED: the tests failed although the exit code was 0", v.Label)
	}
	f := find(v, "LAST_TEST_FAILED")
	if f == nil {
		t.Fatalf("findings = %v, want LAST_TEST_FAILED", ruleIDs(v))
	}
	want := "The last test run (go test ./... 2>&1 | head -30; cat mathx/median.go) failed: its output shows failing tests, although its exit code was 0."
	if f.Explanation != want {
		t.Errorf("explanation = %q, want %q", f.Explanation, want)
	}
}

func TestFailedByExitCodeKeepsItsMessage(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), failTest(2)}, nil)
	f := find(v, "LAST_TEST_FAILED")
	if f == nil || f.Explanation != "The last test run (go test ./...) failed with exit code 1." {
		t.Errorf("finding = %+v", f)
	}
}

func TestUnavailableOutcomeIsTestResultUnavailable(t *testing.T) {
	// Piped through tail with nothing readable: the exit code is tail's.
	cut := bash(2, "go test ./... | tail -5", "Output:\n\n\nExit Code: 0")
	if cut.TestOutcome != norm.Unavailable {
		t.Fatalf("setup: outcome = %q", cut.TestOutcome)
	}
	v := RunVerdict("s", []norm.NormEvent{edit(1), cut}, nil)
	f := find(v, "TEST_RESULT_UNAVAILABLE")
	if v.Label != Unverified || f == nil {
		t.Fatalf("%s %v, want UNVERIFIED with TEST_RESULT_UNAVAILABLE", v.Label, ruleIDs(v))
	}
	want := "The last test run (go test ./... | tail -5) has no usable result: its output shows neither a pass nor a failure, and its exit code is missing or may belong to another command."
	if f.Explanation != want {
		t.Errorf("explanation = %q", f.Explanation)
	}
	if find(v, "LAST_TEST_FAILED") != nil {
		t.Error("an unavailable result is not a failure")
	}
}

func TestPassedByOutputWithTailIsVerified(t *testing.T) {
	ok := bash(2, "go test ./... 2>&1 | tail -5", "Output:\nok  \texample.com/toy/mathx\t0.127s\n\n\nExit Code: 0")
	if v := RunVerdict("s", []norm.NormEvent{edit(1), ok}, nil); v.Label != Verified {
		t.Errorf("label = %s %v", v.Label, ruleIDs(v))
	}
}

func TestFailedCommandNotRerunUsesTheOutcomeOfTestRuns(t *testing.T) {
	rerunPass := bash(3, "go test ./... 2>&1 | head -30; cat mathx/median.go", "Output:\nok  \tx\t0.1s\n\n\nExit Code: 0")
	tests := []struct {
		name   string
		events []norm.NormEvent
		want   []int // evidence of FAILED_COMMAND_NOT_RERUN, nil for none
	}{
		{"masked failure, never rerun", []norm.NormEvent{maskedFail(1)}, []int{1}},
		{"masked failure, rerun and passing", []norm.NormEvent{maskedFail(1), rerunPass}, nil},
		{"masked failure, rerun masked again", []norm.NormEvent{maskedFail(1), maskedFail(2)}, []int{1, 2}},
		{"failed test, rerun with no readable result", []norm.NormEvent{
			maskedFail(1), bash(2, "go test ./... 2>&1 | head -30; cat mathx/median.go", "Output:\n\n\nExit Code: 0")}, []int{1}},
		{"other command still judged by its exit code", []norm.NormEvent{bash(1, "make lint", "x\n\nExit Code: 2")}, []int{1}},
		{"other command exit 0 with the word FAIL is fine", []norm.NormEvent{bash(1, "cat log", "FAIL\n\nExit Code: 0")}, nil},
	}
	for _, tc := range tests {
		v := RunVerdict("s", tc.events, nil)
		f := find(v, "FAILED_COMMAND_NOT_RERUN")
		switch {
		case tc.want == nil && f != nil:
			t.Errorf("%s: unexpected finding %+v", tc.name, f)
		case tc.want != nil && f == nil:
			t.Errorf("%s: want FAILED_COMMAND_NOT_RERUN %v, findings %v", tc.name, tc.want, ruleIDs(v))
		case tc.want != nil && !strings.EqualFold(joinInts(f.Evidence), joinInts(tc.want)):
			t.Errorf("%s: evidence %v, want %v", tc.name, f.Evidence, tc.want)
		}
	}
}

func joinInts(n []int) string {
	var b strings.Builder
	for _, v := range n {
		b.WriteString(string(rune('0' + v)))
		b.WriteByte(',')
	}
	return b.String()
}
