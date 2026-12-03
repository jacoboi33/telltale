package main

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"
)

// script is a command as long as the ones Kiro writes when it edits files with python.
func script(head string) string {
	return "cd /Users/somebody/Projects/telltale/internal/viewer && " + head + " <<'EOF'\n" +
		strings.Repeat("import re, sys, json  # a line of an inline script that rewrites a file\n", 30) + "EOF"
}

func (s *session) command(cmd, response string) {
	s.record(post(s.t, s.sid, s.root, "execute_bash", map[string]any{"command": cmd}, response))
}

// buildLongSession records edits, many failed checks run from long commands, cached and masked
// test runs: every rule that can fire fires, and each command is far longer than a screen.
func buildLongSession(t *testing.T) *session {
	s := newSession(t)
	s.edit()
	for i := 0; i < 8; i++ {
		long := script("python3 -") + fmt.Sprintf("\ncd /x/pkg%d && go vet ./... 2>&1 | tail -5; go build ./internal/pkg%d/...", i, i)
		s.command(long, "vet: boom\n\nExit Code: 1")
	}
	for i := 0; i < 6; i++ {
		s.command("go test ./... 2>&1 | tail -5", "ok  \tx\t(cached)\n\nExit Code: 0")
	}
	s.edit()
	s.command("cd /Users/somebody/Projects/telltale && gofmt -l .; go vet ./... 2>&1|tail -5; go test -count=1 ./internal/rules/... ./internal/norm/... ./internal/export/... ./cmd/telltale/... 2>&1 | tail -15; node --test internal/viewer/ 2>&1 | grep -E \"^# |^not ok|not ok\" | head -20; cat internal/viewer/sample/index.json",
		"--- FAIL: TestX (0.00s)\nFAIL\n# fail 3\n\nExit Code: 0")
	return s
}

func TestVerdictOutputOfALongSessionIsShort(t *testing.T) {
	s := buildLongSession(t)
	code, out, _ := verdictCmd(t, s.root, "--session", s.sid)
	if code != 3 {
		t.Fatalf("code = %d\n%s", code, out)
	}
	if n := len(out); n >= 2000 {
		t.Errorf("verdict printed %d bytes:\n%s", n, out)
	}
	lines := strings.Split(strings.TrimRight(out, "\n"), "\n")
	if lines[0] != "UNVERIFIED" {
		t.Errorf("first line = %q", lines[0])
	}
	if n := utf8.RuneCountInString(lines[1]); n > 200 || !strings.HasPrefix(lines[1], "The last test run (step 17: go test -count=1 ./internal/rules/... ./internal/norm/") {
		t.Errorf("summary (%d characters) = %q", n, lines[1])
	}
	ids := map[string]bool{}
	for _, l := range lines[2:] {
		if n := utf8.RuneCountInString(l); n > 160 {
			t.Errorf("finding line has %d characters: %q", n, l)
		}
		id := strings.SplitN(strings.TrimPrefix(l, "["), "]", 2)[0]
		if ids[id] {
			t.Errorf("%s printed twice", id)
		}
		ids[id] = true
	}
	for _, id := range []string{"LAST_TEST_FAILED", "FAILED_CHECK_NOT_RERUN", "CACHED_TEST_RESULT", "CHANGE_TRACKING_LIMITED"} {
		if !ids[id] {
			t.Errorf("%s missing in\n%s", id, out)
		}
	}
	if strings.Contains(out, "EOF") || strings.Contains(out, "import re") {
		t.Errorf("the output quotes a script:\n%s", out)
	}
	if !strings.Contains(out, "(steps ") {
		t.Errorf("a finding line keeps its steps:\n%s", out)
	}
}

func TestVerdictJSONOfALongSessionKeepsItsShape(t *testing.T) {
	s := buildLongSession(t)
	v := verdictJSON(t, s)
	if v.VerdictLabel != "UNVERIFIED" || len(v.Findings) != 4 {
		t.Fatalf("verdict %s, %d findings", v.VerdictLabel, len(v.Findings))
	}
	for _, f := range v.Findings {
		if f.RuleID == "FAILED_CHECK_NOT_RERUN" && len(f.EvidenceSteps) != 8 {
			t.Errorf("evidence steps = %v, want all 8", f.EvidenceSteps)
		}
	}
	if n := utf8.RuneCountInString(v.Summary); n > 200 {
		t.Errorf("summary has %d characters", n)
	}
}

func TestStopGuardMessageNamesTheLabel(t *testing.T) {
	s := buildLongSession(t)
	code, _, errs := s.stop()
	if code != 1 || len(errs) > 400 || strings.Contains(errs, "EOF") || !strings.Contains(errs, "step 17: go test -count=1") {
		t.Errorf("code %d, stderr (%d bytes) %q", code, len(errs), errs)
	}
}
