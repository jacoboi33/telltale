package norm

import (
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
)

func postEvent(t *testing.T, tool, input, response string) store.Event {
	t.Helper()
	return store.Event{HookEventName: "PostToolUse", ToolName: &tool, ToolInputJSON: &input, ToolResponse: &response}
}

func TestIsTestRunTable(t *testing.T) {
	tests := []struct {
		command string
		want    bool
	}{
		{"go test ./...", true},
		{"node --test", true},
		{"node --test internal/viewer/", true},
		{"cd internal/viewer && node --test test/", true},
		{"NODE --TEST", true},
		{"make test", true},
		{"make check", true},
		{"make check 2>&1 | tail -20", true},
		{"go vet ./...", false},
		{"go vet ./... && gofmt -l .", false},
		{"go vet ./... && go test ./...", true},
		{"node script.js", false},
		{"node --version", false},
		{"node test.js", false},
		{"make build", false},
		{"make", false},
		{"ls", false},
	}
	for _, tc := range tests {
		if got := IsTestRun(tc.command, DefaultTestPatterns); got != tc.want {
			t.Errorf("IsTestRun(%q) = %v, want %v", tc.command, got, tc.want)
		}
	}
}

const (
	tapPass = "TAP version 13\n# Subtest: a\nok 1 - a\n  ---\n  duration_ms: 0.5\n  ...\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 52.1"
	tapFail = "TAP version 13\n# Subtest: a\nnot ok 1 - a\n  ---\n  error: 'boom'\n  ...\n1..1\n# tests 1\n# suites 0\n# pass 0\n# fail 1\n# cancelled 0"
)

func TestDecideOutcomeNodeTest(t *testing.T) {
	tests := []struct {
		name string
		cmd  string
		out  string
		exit *int
		want Outcome
	}{
		// pass: "# fail 0" with "# pass N", N > 0
		{"pass marker with the pipe tail", "node --test | tail -12", tapPass, intp(0), Passed},
		{"pass marker, test last", "node --test", tapPass, intp(0), Passed},
		{"pass marker needs an exit code", "node --test | tail", tapPass, nil, Unavailable},
		{"pass 12", "node --test | tail", "# tests 12\n# pass 12\n# fail 0", intp(0), Passed},
		{"fail 0 alone is not a pass", "node --test | tail", "# fail 0", intp(0), Unavailable},
		{"pass N alone is not a pass", "node --test | tail", "# pass 3", intp(0), Unavailable},
		{"nothing ran: pass 0 fail 0 shows no pass, even with the test last", "node --test", "# tests 0\n# pass 0\n# fail 0", intp(0), Unavailable},
		{"nothing ran, piped", "node --test | tail", "# tests 0\n# pass 0\n# fail 0", intp(0), Unavailable},

		// fail: "# fail N", N > 0, or a line starting "not ok"
		{"fail N, exit 1", "node --test", tapFail, intp(1), Failed},
		{"fail N, masked by a pipe", "node --test | tail -5", "# pass 2\n# fail 1", intp(0), Failed},
		{"fail N alone", "node --test | tail -3", "# fail 4", intp(0), Failed},
		{"fail N with no exit code", "node --test", "# fail 1", nil, Failed},
		{"fail 10 is not fail 0", "node --test | tail", "# pass 1\n# fail 10", intp(0), Failed},
		{"not ok line", "node --test | grep -v '^#'", "ok 1 - a\nnot ok 2 - b", intp(0), Failed},
		{"indented not ok line", "node --test | cat", "# Subtest: x\n    not ok 1 - inner", intp(0), Failed},
		{"not ok with a pass count", "node --test", "not ok 1 - a\n# pass 3\n# fail 0", intp(0), Failed},
		{"an ok line that mentions not ok is no failure", "node --test | tail", "ok 1 - not ok is rejected\n# pass 1\n# fail 0", intp(0), Passed},
		{"a skipped test is no failure", "node --test | tail", "ok 1 - a # SKIP\n# pass 0\n# fail 0\n# skipped 1", intp(0), Unavailable},
		{"a failing exit code without markers", "node --test", "node: bad option", intp(9), Failed},
	}
	for _, tc := range tests {
		if got := DecideOutcome(tc.cmd, tc.out, tc.exit); got != tc.want {
			t.Errorf("%s: DecideOutcome(%q, exit %v) = %q, want %q", tc.name, tc.cmd, tc.exit, got, tc.want)
		}
	}
}

// make test and make check run whatever the Makefile says, so they have no markers of their
// own: the exit code decides, the same way it does for any test run.
func TestDecideOutcomeMakeTargets(t *testing.T) {
	tests := []struct {
		name string
		cmd  string
		out  string
		exit *int
		want Outcome
	}{
		{"make test, exit 0, last", "make test", "go test ./...\nok  \tx\t0.1s", intp(0), Passed},
		{"make check, exit 0, no output", "make check", "", intp(0), Passed},
		{"make check, exit 2", "make check", "make: *** [check] Error 2", intp(2), Failed},
		{"make test, exit 1", "make test", "", intp(1), Failed},
		{"make check piped to tail: the exit code is tail's", "make check | tail -5", "", intp(0), Unavailable},
		{"make check, no exit code", "make check", "", nil, Unavailable},
		{"make check, a command after it", "make check; echo done", "done", intp(0), Unavailable},
		{"make check, then a failing line the target printed", "make check", "--- FAIL: TestX (0.00s)", intp(0), Failed},
	}
	for _, tc := range tests {
		if got := DecideOutcome(tc.cmd, tc.out, tc.exit); got != tc.want {
			t.Errorf("%s: DecideOutcome(%q, exit %v) = %q, want %q", tc.name, tc.cmd, tc.exit, got, tc.want)
		}
	}
}

func TestGoVetIsNotATestRunSoItHasNoOutcome(t *testing.T) {
	n := ClassifyEvent(postEvent(t, "execute_bash", `{"command":"go vet ./..."}`, "Output:\n\n\nExit Code: 0"))
	if n.IsTestRun || n.TestOutcome != Unavailable {
		t.Errorf("go vet: is_test_run %v, outcome %q", n.IsTestRun, n.TestOutcome)
	}
	for _, cmd := range []string{"node --test", "make check", "make test"} {
		n := ClassifyEvent(postEvent(t, "execute_bash", `{"command":"`+cmd+`"}`, "Output:\n\n\nExit Code: 0"))
		if !n.IsTestRun || n.TestOutcome != Passed {
			t.Errorf("%s: is_test_run %v, outcome %q", cmd, n.IsTestRun, n.TestOutcome)
		}
	}
}
