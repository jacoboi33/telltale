package norm

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/jacoboi33/telltale/internal/store"
)

func lines(n int) string {
	var b strings.Builder
	for i := 0; i < n; i++ {
		b.WriteString("print('it\\'s a line')\n")
	}
	return b.String()
}

func TestLabel(t *testing.T) {
	tests := []struct {
		name, command, want string
	}{
		{"plain", "ls -la", "ls -la"},
		{"cd and", "cd /Users/somebody/Projects/telltale && gofmt -l .", "gofmt -l ."},
		{"cd semicolon", "cd internal/viewer; cat js/loader.js", "cat js/loader.js"},
		{"cd quoted dir", `cd "/a b" && ls`, "ls"},
		{"cd only", "cd /tmp", "cd /tmp"},
		{"test run keeps only test segments", `cd /Users/somebody/Projects/telltale && gofmt -l .; go vet ./... 2>&1|tail -5; go test ./... 2>&1 | tail -15; node --test internal/viewer/ 2>&1 | grep -E "^# |^not ok|not ok" | head -20; cat internal/viewer/sample/index.json`,
			"go test ./..., node --test internal/viewer/"},
		{"echo that mentions go test is not a test segment",
			`cd /Users/somebody/Projects/telltale && echo "gofmt:"; gofmt -l .; echo "vet:"; go vet ./... ; echo "go test:"; go test -count=1 ./... 2>&1 | tail -10; echo "node:"; node --test internal/viewer/ 2>&1 | grep -E "^not ok|^# (pass|fail)"`,
			"go test -count=1 ./..., node --test internal/viewer/"},
		{"redirections are dropped", "go test ./... > /tmp/out.txt 2>&1", "go test ./..."},
		{"repeated test segment once", "git stash push js/verdict.js -q && node --test test/verdict.test.mjs 2>&1 | grep -E \"^# fail\"; git stash pop -q && node --test test/verdict.test.mjs 2>&1 | grep -E \"^# fail\"",
			"node --test test/verdict.test.mjs"},
		{"env prefix", "CGO_ENABLED=0 go test ./...", "CGO_ENABLED=0 go test ./..."},
		{"first segment and more", "cd /Users/somebody/Projects/telltale && git status --short | head; git log --oneline | head -20; find . -path ./.git -prune -o -type f -print | grep -v node_modules | head -150; ls .kiro/specs/*; wc -l .kiro/specs/*/*.md",
			"git status --short | head + 4 more"},
		{"python heredoc", "cd /Users/somebody/Projects/telltale/internal/viewer && python3 - <<'EOF'\n" + lines(27) + "EOF", "python3 (inline script, 27 lines)"},
		{"python heredoc that mentions go test", "python3 - <<'EOF'\nsubprocess.run('go test ./...')\nEOF", "python3 (inline script, 1 line)"},
		{"cat write", "cd /x && cat > js/boot.js <<'EOF'\n" + lines(27) + "EOF", "write js/boot.js (27 lines)"},
		{"cat write, unquoted marker", "cat > js/boot.js <<EOF\na\nb\nEOF\n", "write js/boot.js (2 lines)"},
		{"cat append", "cat >> test/steps.test.mjs <<'EOF'\n" + lines(57) + "EOF", "append to test/steps.test.mjs (57 lines)"},
		{"redirect after the marker", "cat <<'EOF' > notes.md\nx\nEOF", "write notes.md (1 line)"},
		{"heredoc then more", "git diff --stat . && python3 - <<'EOF'\nprint(1)\nEOF", "git diff --stat . + 1 more"},
		{"commands after the heredoc count", "cat > a.txt <<'EOF'\nx\nEOF\nls\npwd", "write a.txt (1 line) + 2 more"},
		{"other heredoc", "git commit -F - <<'EOF'\nmsg\nEOF", "git commit -F - (1 line)"},
		{"apostrophes in the body do not open a quote", "cat > a <<'EOF'\nit's\nEOF\ngo test ./...", "go test ./..."},
		{"empty", "", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := Label(tc.command)
			if got != tc.want {
				t.Errorf("Label = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestLabelIsShortAndOneLine(t *testing.T) {
	long := "cd /a && sed -i '' 's/2>&1 (step 6)\\./2>\\&1 (step 4)./' cmd/telltale/e2e_test.go scripts/smoke.sh && grep -n \"step 4\" cmd/telltale/e2e_test.go scripts/smoke.sh"
	for _, c := range []string{
		long,
		"echo " + strings.Repeat("é", 200),
		"python3 -c \"print(1)\nprint(2)\"",
		"go test " + strings.Repeat("./pkg/", 40),
		"a\tb\n\nc",
	} {
		got := Label(c)
		if n := utf8.RuneCountInString(got); n > MaxLabel {
			t.Errorf("Label(%.30q) has %d characters: %q", c, n, got)
		}
		if strings.ContainsAny(got, "\r\n\t") {
			t.Errorf("Label(%.30q) has a line break: %q", c, got)
		}
	}
	got := Label(long)
	if !strings.HasSuffix(got, "… + 1 more") || !strings.HasPrefix(got, "sed -i ''") {
		t.Errorf("cut label should end with the … and the count of dropped segments: %q", got)
	}
}

func TestStripHeredocsKeepsHeadAndFollowingCommands(t *testing.T) {
	got := StripHeredocs("cat > a <<'EOF'\nbody 'x\nEOF\nls")
	if got != "cat > a <<'EOF'\nls" {
		t.Errorf("got %q", got)
	}
	if got := StripHeredocs("cat <<-EOF\n\tx\n\tEOF\npwd"); got != "cat <<-EOF\npwd" {
		t.Errorf("dash form: got %q", got)
	}
	if got := StripHeredocs("cat <<A <<B\n1\nA\n2\nB\nls"); got != "cat <<A <<B\nls" {
		t.Errorf("two heredocs: got %q", got)
	}
	if got := StripHeredocs("grep '<<' f\nls"); got != "grep '<<' f\nls" {
		t.Errorf("quoted <<: got %q", got)
	}
}

func TestHeredocBodyIsNotATestRun(t *testing.T) {
	cmd := "python3 - <<'EOF'\nsubprocess.run('go test ./...')\nEOF"
	if segs := SplitSegments(cmd); len(segs) != 1 {
		t.Errorf("segments = %q", segs)
	}
	in, _ := json.Marshal(map[string]string{"command": cmd})
	n := ClassifyEvent(store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(string(in))})
	if n.IsTestRun {
		t.Error("a heredoc body that mentions go test made the command a test run")
	}
	if n.Label == nil || *n.Label != "python3 (inline script, 1 line)" {
		t.Errorf("Label = %v", n.Label)
	}
}

func TestEventLabelIsNilWithoutACommand(t *testing.T) {
	for _, e := range []store.Event{
		{HookEventName: "UserPromptSubmit"},
		{HookEventName: "PostToolUse", ToolName: sp("str_replace"), ToolInputJSON: sp(`{"path":"a.go"}`)},
		{HookEventName: "PostToolUse", ToolName: sp("execute_bash")},
	} {
		if n := ClassifyEvent(e); n.Label != nil {
			t.Errorf("%s: Label = %q, want nil", e.HookEventName, *n.Label)
		}
	}
}
