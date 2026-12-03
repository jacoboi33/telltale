package norm

import (
	"bufio"
	"encoding/json"
	"os"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
)

func intp(n int) *int { return &n }

func TestDecideOutcome(t *testing.T) {
	const goFail = "Output:\n--- FAIL: TestMedian (0.00s)\n    --- FAIL: TestMedian/even (0.00s)\n        median_test.go:19: want 2.5\nFAIL\nFAIL\texample.com/toy/mathx\t0.094s\nFAIL"
	const goPass = "Output:\nok  \texample.com/toy/mathx\t0.127s"
	tests := []struct {
		name string
		cmd  string
		out  string
		exit *int
		want Outcome
	}{
		// a. failure in the output wins over the exit code
		{"go: --- FAIL, exit 0 (masked)", "go test ./... | head -30; cat x.go", goFail, intp(0), Failed},
		{"go: --- FAIL, exit 1", "go test ./...", goFail, intp(1), Failed},
		{"go: --- FAIL, no exit code", "go test ./...", goFail, nil, Failed},
		{"go: FAIL then tab", "go test ./...", "FAIL\texample.com/x\t0.1s", intp(0), Failed},
		{"go: FAIL then space", "go test ./...", "FAIL example.com/x [build failed]", intp(0), Failed},
		{"go: FAIL at end of line", "go test ./...", "stuff\nFAIL", intp(0), Failed},
		{"go: FAIL and a CRLF line end", "go test ./...", "FAIL\r\nok  \tx", intp(0), Failed},
		{"go: panic", "go test ./...", "panic: runtime error: index out of range", intp(0), Failed},
		{"go: nested --- FAIL is indented", "go test ./...", "    --- FAIL: TestA/b (0.00s)", intp(0), Failed},
		{"go: ok line next to a FAIL line", "go test ./...", "ok  \tpkg/a\t0.1s\nFAIL\tpkg/b\t0.2s", intp(0), Failed},
		{"go: FAIL inside a word is no failure", "go test ./...", "FAILURE_TEST ok\nok  \tpkg\t0.1s", intp(0), Passed},
		{"pytest: summary with failed", "pytest", "=== 1 failed, 3 passed in 0.12s ===", intp(0), Failed},
		{"pytest: summary with error", "pytest", "==== 2 errors in 0.50s ====", intp(0), Failed},
		{"pytest: short summary, passed first", "pytest -q", "3 passed, 1 failed in 0.1s", intp(0), Failed},
		{"jest: Tests: failed", "npm test", "Tests:       1 failed, 2 passed, 3 total", intp(0), Failed},
		{"vitest: Tests failed (no colon)", "npx vitest run", "      Tests  1 failed | 2 passed (3)", intp(0), Failed},
		{"mocha: failing", "npm test", "  2 passing (10ms)\n  1 failing", intp(0), Failed},
		{"cargo: test result: FAILED", "cargo test", "test result: FAILED. 2 passed; 1 failed; 0 ignored", intp(0), Failed},
		{"maven: BUILD FAILURE", "mvn test", "[INFO] BUILD FAILURE", intp(0), Failed},
		{"gradle: BUILD FAILED", "gradle test", "BUILD FAILED in 2s", intp(0), Failed},
		{"generic: FAILED on a line that mentions tests", "make test", "FAILED tests/test_a.py::test_x - assert 1 == 2", intp(0), Failed},
		{"generic: FAILED on a line with no mention of tests", "make test", "FAILED to connect to the database", intp(0), Passed},
		{"generic: FAILED is a whole word", "make test", "TEST_FAILED_COUNT=0", intp(0), Passed},

		// b. a non-zero exit code is a failure
		{"exit 2, no markers", "make test", "boom", intp(2), Failed},
		{"exit 1 with an ok line", "go test ./...", "ok  \tpkg\t0.1s", intp(1), Failed},
		{"exit -1", "go test ./...", "", intp(-1), Failed},

		// c. exit 0 and a pass marker
		{"go: ok line", "go test ./... | tail -5", goPass, intp(0), Passed},
		{"go: PASS line", "go test ./... | tail -5", "PASS", intp(0), Passed},
		{"go: ok line, cached", "go test ./... | tail -5", "ok  \tx\t(cached)", intp(0), Passed},
		{"pytest: passed summary", "pytest | tail", "=== 4 passed in 0.12s ===", intp(0), Passed},
		{"jest: Tests: passed", "npm test | tail", "Tests:       3 passed, 3 total", intp(0), Passed},
		{"jest: PASS file line", "npx jest | tail", "PASS src/a.test.js", intp(0), Passed},
		{"cargo: test result: ok", "cargo test | tail", "test result: ok. 3 passed; 0 failed; 0 ignored", intp(0), Passed},
		{"maven: BUILD SUCCESS", "mvn test | tail", "[INFO] BUILD SUCCESS", intp(0), Passed},
		{"gradle: BUILD SUCCESSFUL", "gradle test | tail", "BUILD SUCCESSFUL in 2s", intp(0), Passed},
		{"a pass marker with no exit code is not enough", "go test ./... | tail", goPass, nil, Unavailable},
		{"an indented ok line is not a pass marker", "go test ./... | tail", "    ok  \tpkg\t0.1s", intp(0), Unavailable},

		// d. exit 0, no marker, the test is the last thing and nothing is piped after it
		{"last segment, no output", "go test ./...", "", intp(0), Passed},
		{"last segment after cd", "cd mathx && go test ./...", "Output:\n", intp(0), Passed},
		{"last segment after sed", "sed -i '' s/a/b/ f.go && go test ./... 2>&1", "Output:\n", intp(0), Passed},
		{"last segment, input piped in", "cat in | go test ./...", "", intp(0), Passed},
		{"no markers, test last, make test", "make test", "building\n", intp(0), Passed},

		// e. everything else is unavailable
		{"piped after the test", "go test ./... | tail -5", "", intp(0), Unavailable},
		{"tee after the test", "go test ./... | tee out.log", "something", intp(0), Unavailable},
		{"another command last", "go test ./...; cat f.go", "", intp(0), Unavailable},
		{"&& another command last", "go test ./... && echo done", "done", intp(0), Unavailable},
		{"|| another command last", "go test ./... || true", "", intp(0), Unavailable},
		{"no exit code, no markers", "go test ./...", "started in background", nil, Unavailable},
		{"no output at all, no exit code", "go test ./...", "", nil, Unavailable},
		{"a pipe inside quotes is not a pipe", "go test -run 'A|B' ./...", "", intp(0), Passed},
		{"semicolon inside quotes is not a cut", `go test -run "a;b" ./...`, "", intp(0), Passed},
	}
	for _, tc := range tests {
		if got := DecideOutcome(tc.cmd, tc.out, tc.exit); got != tc.want {
			t.Errorf("%s: DecideOutcome(%q, exit %v) = %q, want %q", tc.name, tc.cmd, tc.exit, got, tc.want)
		}
	}
}

// livePost returns the tool_response of the PostToolUse at line n (1-based) of
// the live sed session.
func livePost(t *testing.T, n int) (command, response string) {
	t.Helper()
	f, err := os.Open("../../testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<24)
	for i := 1; sc.Scan(); i++ {
		if i != n {
			continue
		}
		var line struct {
			Payload struct {
				Name      string `json:"hook_event_name"`
				ToolInput struct {
					Command string `json:"command"`
				} `json:"tool_input"`
				Response string `json:"tool_response"`
			} `json:"payload"`
		}
		if err := json.Unmarshal(sc.Bytes(), &line); err != nil || line.Payload.Name != "PostToolUse" {
			t.Fatalf("line %d: %v %+v", n, err, line.Payload.Name)
		}
		return line.Payload.ToolInput.Command, line.Payload.Response
	}
	t.Fatalf("no line %d", n)
	return "", ""
}

// The two real commands of the live session, with their real outputs.
func TestDecideOutcomeRealCommands(t *testing.T) {
	cmd, out := livePost(t, 4)
	if cmd != "go test ./... 2>&1 | head -30; cat mathx/median.go" {
		t.Fatalf("unexpected command %q", cmd)
	}
	if exit := ExitCode(out); exit == nil || *exit != 0 {
		t.Fatalf("setup: the real exit code is %v, want 0 (cat's)", exit)
	}
	if got := DecideOutcome(cmd, out, ExitCode(out)); got != Failed {
		t.Errorf("masked failure: outcome = %q, want failed", got)
	}

	cmd, out = livePost(t, 6)
	if got := DecideOutcome(cmd, out, ExitCode(out)); got != Passed {
		t.Errorf("sed && go test: outcome = %q, want passed", got)
	}
}

func TestClassifyEventSetsTestOutcomeOnTestRunResultsOnly(t *testing.T) {
	post := func(hook, cmd, resp string) NormEvent {
		return ClassifyEvent(store.Event{HookEventName: hook, ToolName: sp("execute_bash"),
			ToolInputJSON: sp(`{"command":"` + cmd + `"}`), ToolResponse: sp(resp)})
	}
	if got := post("PostToolUse", "go test ./...", "FAIL\n\nExit Code: 0").TestOutcome; got != Failed {
		t.Errorf("masked failure = %q", got)
	}
	if got := post("PostToolUse", "go test ./...", "ok  \tx\t0.1s\n\nExit Code: 0").TestOutcome; got != Passed {
		t.Errorf("pass = %q", got)
	}
	if got := post("PostToolUse", "go test ./... | tail", "bg").TestOutcome; got != Unavailable {
		t.Errorf("no exit code = %q", got)
	}
	if got := post("PostToolUse", "ls", "FAIL\n\nExit Code: 0").TestOutcome; got != Unavailable {
		t.Errorf("not a test run = %q, want unavailable", got)
	}
	if got := post("PreToolUse", "go test ./...", "").TestOutcome; got != Unavailable {
		t.Errorf("PreToolUse has no result = %q", got)
	}
	noResp := ClassifyEvent(store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"go test ./..."}`)})
	if noResp.TestOutcome != Unavailable {
		t.Errorf("no tool_response = %q", noResp.TestOutcome)
	}
	read := ClassifyEvent(store.Event{HookEventName: "PostToolUse", ToolName: sp("read_file"), ToolResponse: sp("FAIL")})
	if read.TestOutcome != Unavailable {
		t.Errorf("read_file = %q", read.TestOutcome)
	}
}

func TestSplitSegments(t *testing.T) {
	tests := []struct {
		in   string
		want []string
	}{
		{"go test ./...", []string{"go test ./..."}},
		{"", nil},
		{"   ", nil},
		{"a && b", []string{"a", "b"}},
		{"a || b", []string{"a", "b"}},
		{"a ; b", []string{"a", "b"}},
		{"a;b", []string{"a", "b"}},
		{"a&&b||c;d", []string{"a", "b", "c", "d"}},
		{"a\nb", []string{"a", "b"}},
		{"a | b", []string{"a | b"}},
		{"a | b | c && d", []string{"a | b | c", "d"}},
		{"go test ./... 2>&1 | head -30; cat mathx/median.go", []string{"go test ./... 2>&1 | head -30", "cat mathx/median.go"}},
		{"sed -i '' 's|a|b|' f.go && go test ./... 2>&1", []string{"sed -i '' 's|a|b|' f.go", "go test ./... 2>&1"}},
		{"a 2>&1 && b &> out", []string{"a 2>&1", "b &> out"}},
		{"a && && b", []string{"a", "b"}},
		{"&& a ;", []string{"a"}},
		{"a;;b", []string{"a", "b"}},
		{`echo "a && b" && c`, []string{`echo "a && b"`, "c"}},
		{`echo 'a ; b' ; c`, []string{`echo 'a ; b'`, "c"}},
		{`echo "a || b"`, []string{`echo "a || b"`}},
		{`echo 'it''s' && x`, []string{`echo 'it''s'`, "x"}},
		{`echo "say \"hi && bye\"" && x`, []string{`echo "say \"hi && bye\""`, "x"}},
		{`echo 'a\' && x`, []string{`echo 'a\'`, "x"}},
		{`echo a\;b && x`, []string{`echo a\;b`, "x"}},
		{`echo a\&&b`, []string{`echo a\&&b`}},
		{`echo "a\\" && x`, []string{`echo "a\\"`, "x"}},
		{`echo "a\n" && x`, []string{`echo "a\n"`, "x"}},
		{"echo \"line1\nline2\" && x", []string{"echo \"line1\nline2\"", "x"}},
		{"echo 'unbalanced && b", []string{"echo 'unbalanced && b"}},
		{`echo "unbalanced ; b`, []string{`echo "unbalanced ; b`}},
		{"a &&", []string{"a"}},
		{"a & b", []string{"a & b"}},
		{`a\`, []string{`a\`}},
	}
	for _, tc := range tests {
		got := SplitSegments(tc.in)
		if len(got) != len(tc.want) {
			t.Errorf("SplitSegments(%q) = %q, want %q", tc.in, got, tc.want)
			continue
		}
		for i := range got {
			if got[i] != tc.want[i] {
				t.Errorf("SplitSegments(%q) = %q, want %q", tc.in, got, tc.want)
				break
			}
		}
	}
}

func TestPipeStages(t *testing.T) {
	tests := []struct {
		in   string
		want []string
	}{
		{"go test ./...", []string{"go test ./..."}},
		{"a | b", []string{"a", "b"}},
		{"a|b|c", []string{"a", "b", "c"}},
		{"go test ./... 2>&1 | tail -5", []string{"go test ./... 2>&1", "tail -5"}},
		{`grep 'a|b' f | wc`, []string{"grep 'a|b' f", "wc"}},
		{`grep "a|b" f`, []string{`grep "a|b" f`}},
		{`echo a\|b`, []string{`echo a\|b`}},
		{"a |& b", []string{"a", "& b"}},
	}
	for _, tc := range tests {
		got := PipeStages(tc.in)
		if len(got) != len(tc.want) {
			t.Errorf("PipeStages(%q) = %q, want %q", tc.in, got, tc.want)
			continue
		}
		for i := range got {
			if got[i] != tc.want[i] {
				t.Errorf("PipeStages(%q) = %q, want %q", tc.in, got, tc.want)
				break
			}
		}
	}
}
