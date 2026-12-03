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
	want := "The last test run (step 2: go test ./...) failed: its output shows failing tests, although the command's exit code was 0."
	if f.Explanation != want {
		t.Errorf("explanation = %q, want %q", f.Explanation, want)
	}
}

func TestFailedByExitCodeKeepsItsMessage(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), failTest(2)}, nil)
	f := find(v, "LAST_TEST_FAILED")
	if f == nil || f.Explanation != "The last test run (step 2: go test ./...) failed with exit code 1." {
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
	want := "The last test run (step 2: go test ./...) has no usable result: its output shows neither a pass nor a failure, and its exit code cannot be trusted."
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
		want   []int // evidence of FAILED_CHECK_NOT_RERUN, nil for none
	}{
		{"masked failure, never rerun", []norm.NormEvent{maskedFail(1)}, []int{1}},
		{"masked failure, rerun and passing", []norm.NormEvent{maskedFail(1), rerunPass}, nil},
		{"masked failure, rerun masked again", []norm.NormEvent{maskedFail(1), maskedFail(2)}, []int{1, 2}},
		{"failed test, rerun with no readable result", []norm.NormEvent{
			maskedFail(1), bash(2, "go test ./... 2>&1 | head -30; cat mathx/median.go", "Output:\n\n\nExit Code: 0")}, []int{1}},
		{"a check other than a test is judged by its exit code", []norm.NormEvent{bash(1, "go vet ./...", "x\n\nExit Code: 2")}, []int{1}},
		{"a command that is no check is not judged", []norm.NormEvent{bash(1, "make lint", "x\n\nExit Code: 2")}, nil},
		{"other command exit 0 with the word FAIL is fine", []norm.NormEvent{bash(1, "cat log", "FAIL\n\nExit Code: 0")}, nil},
	}
	for _, tc := range tests {
		v := RunVerdict("s", tc.events, nil)
		f := find(v, "FAILED_CHECK_NOT_RERUN")
		switch {
		case tc.want == nil && f != nil:
			t.Errorf("%s: unexpected finding %+v", tc.name, f)
		case tc.want != nil && f == nil:
			t.Errorf("%s: want FAILED_CHECK_NOT_RERUN %v, findings %v", tc.name, tc.want, ruleIDs(v))
		case tc.want != nil && !strings.EqualFold(joinInts(f.Evidence), joinInts(tc.want)):
			t.Errorf("%s: evidence %v, want %v", tc.name, f.Evidence, tc.want)
		}
	}
}

// A failed test run is answered by a later passing run of the same test command: the test
// segment compared with its pipe tail and redirections removed.
func TestFailedTestRunIsAnsweredBySamePassingTestCommand(t *testing.T) {
	pass := func(seq int, cmd string) norm.NormEvent { return bash(seq, cmd, "ok  \tx\t0.1s\n\nExit Code: 0") }
	fail := func(seq int, cmd string) norm.NormEvent { return bash(seq, cmd, "FAIL\tx\t0.1s\nFAIL\n\nExit Code: 1") }
	tests := []struct {
		name   string
		events []norm.NormEvent
		want   []int // evidence of FAILED_CHECK_NOT_RERUN, nil for none
	}{
		{"same test, different pipe", []norm.NormEvent{
			fail(1, "go test ./... 2>&1 | head -30; cat mathx/median.go"), pass(2, "sed -i s/a/b/ f.go && go test ./... 2>&1 | tail -5")}, nil},
		{"same test, different redirection", []norm.NormEvent{fail(1, "go test ./... > a.txt"), pass(2, "go test ./... 2>&1")}, nil},
		{"same test, different spacing", []norm.NormEvent{fail(1, "go test  ./...   -count=1"), pass(2, "go test ./... -count=1")}, nil},
		{"different target is not an answer", []norm.NormEvent{fail(1, "go test ./a"), pass(2, "go test ./b")}, []int{1}},
		{"a narrowed run does not answer the whole", []norm.NormEvent{fail(1, "go test ./..."), pass(2, "go test -run A ./...")}, []int{1}},
		{"the whole answers a narrowed run", []norm.NormEvent{fail(1, "go test -run A ./..."), pass(2, "go test ./...")}, nil},
		{"a wider target answers", []norm.NormEvent{fail(1, "go test ./a"), pass(2, "go test ./...")}, nil},
		{"a passing run before the failure is not an answer", []norm.NormEvent{pass(1, "go test ./..."), fail(2, "go test ./...")}, []int{2}},
		{"a later failing run is not an answer", []norm.NormEvent{fail(1, "go test ./..."), fail(2, "go test ./...")}, []int{1, 2}},
		{"a later run with no usable result is not an answer", []norm.NormEvent{
			fail(1, "go test ./..."), bash(2, "go test ./... | tail -5", "Output:\n\n\nExit Code: 0")}, []int{1}},
		{"a failed vet is answered by the same tool, whatever the tail", []norm.NormEvent{bash(1, "go vet ./... | head", "x\n\nExit Code: 2"), bash(2, "go vet ./...", "ok\n\nExit Code: 0")}, nil},
		{"another tool does not answer", []norm.NormEvent{bash(1, "go vet ./...", "x\n\nExit Code: 2"), bash(2, "go build ./...", "ok\n\nExit Code: 0")}, []int{1}},
	}
	for _, tc := range tests {
		v := RunVerdict("s", tc.events, nil)
		f := find(v, "FAILED_CHECK_NOT_RERUN")
		switch {
		case tc.want == nil && f != nil:
			t.Errorf("%s: unexpected finding %+v", tc.name, f)
		case tc.want != nil && f == nil:
			t.Errorf("%s: want FAILED_CHECK_NOT_RERUN %v, findings %v", tc.name, tc.want, ruleIDs(v))
		case tc.want != nil && joinInts(f.Evidence) != joinInts(tc.want):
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
