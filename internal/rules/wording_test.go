package rules

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
)

const limitedText = "This project is not a git work tree, so only edits made with Kiro's edit tools are seen; files changed by shell commands are not."

// untracked builds a finished tool call from a session with no snapshot.
func untracked(e norm.NormEvent) norm.NormEvent {
	e.HasTree = false
	return e
}

func TestChangeTrackingLimited(t *testing.T) {
	tests := []struct {
		name   string
		events []norm.NormEvent
		label  VerdictLabel
		want   bool
	}{
		{"no event has a snapshot: edit tool, verified", []norm.NormEvent{untracked(edit(1)), untracked(passTest(2))}, Verified, true},
		{"no snapshot, no changes", []norm.NormEvent{untracked(passTest(1))}, NoChanges, true},
		{"no snapshot, unverified", []norm.NormEvent{untracked(edit(1))}, Unverified, true},
		{"no events at all", nil, NoChanges, true},
		{"one event has a snapshot", []norm.NormEvent{untracked(edit(1)), passTest(2)}, Verified, false},
		{"all have snapshots", []norm.NormEvent{edit(1), passTest(2)}, Verified, false},
		{"snapshots, no changes", []norm.NormEvent{passTest(1)}, NoChanges, false},
	}
	for _, tc := range tests {
		v := RunVerdict("s", tc.events, nil)
		f := find(v, "CHANGE_TRACKING_LIMITED")
		if (f != nil) != tc.want {
			t.Errorf("%s: CHANGE_TRACKING_LIMITED present = %v, want %v (%v)", tc.name, f != nil, tc.want, ruleIDs(v))
		}
		if v.Label != tc.label {
			t.Errorf("%s: label = %s, want %s: a note never changes the label", tc.name, v.Label, tc.label)
		}
		if f != nil {
			if f.Severity != SeverityNote || f.Explanation != limitedText || len(f.Evidence) != 0 {
				t.Errorf("%s: finding = %+v", tc.name, f)
			}
			if last := v.Findings[len(v.Findings)-1]; last.RuleID != "CHANGE_TRACKING_LIMITED" {
				t.Errorf("%s: the note comes last, got %v", tc.name, ruleIDs(v))
			}
		}
	}
}

func TestNoChangesSummary(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{passTest(1)}, nil)
	if v.Label != NoChanges || v.Summary != "Tell-Tale saw no file change in this session." {
		t.Errorf("%s %q", v.Label, v.Summary)
	}
}

// A sentence names a command by its label, never by the command, which can be a script.
func TestSentencesUseTheLabel(t *testing.T) {
	script := "cd /x/y && python3 - <<'EOF'\n" + strings.Repeat("print('x')\n", 30) + "EOF\ngo test ./... 2>&1 | head -30; cat a.go"
	in, _ := json.Marshal(map[string]string{"command": script})
	failed := post(2, "execute_bash", string(in), "FAIL\n\nExit Code: 1")
	v := RunVerdict("s", []norm.NormEvent{edit(1), failed}, nil)
	f := find(v, "LAST_TEST_FAILED")
	if f == nil {
		t.Fatalf("findings = %v", ruleIDs(v))
	}
	want := "The last test run (step 2: go test ./...) failed with exit code 1."
	if f.Explanation != want || v.Summary != want {
		t.Errorf("explanation %q, summary %q, want %q", f.Explanation, v.Summary, want)
	}
}
