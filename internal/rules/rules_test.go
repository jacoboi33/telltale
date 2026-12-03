package rules

import (
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/store"
)

func sp(s string) *string { return &s }

// post builds a finished tool call as if the project were a git work tree, so
// the session has a snapshot and CHANGE_TRACKING_LIMITED does not fire.
func post(seq int, tool, input, response string) norm.NormEvent {
	n := norm.ClassifyEvent(store.Event{
		Seq: seq, HookEventName: "PostToolUse",
		ToolName: sp(tool), ToolInputJSON: sp(input), ToolResponse: sp(response),
	})
	n.HasTree = true
	return n
}

func edit(seq int) norm.NormEvent {
	return post(seq, "str_replace", `{"path":"mathx/median.go"}`, "Replaced text in mathx/median.go")
}

func cancelledEdit(seq int) norm.NormEvent {
	return post(seq, "str_replace", `{"path":"mathx/median.go"}`, "The tool call was cancelled before it was approved.")
}

func bash(seq int, cmd, response string) norm.NormEvent {
	return post(seq, "execute_bash", `{"command":"`+cmd+`"}`, response)
}

func passTest(seq int) norm.NormEvent {
	return bash(seq, "go test ./...", "ok  \tmathx\t0.1s\n\nExit Code: 0")
}

func failTest(seq int) norm.NormEvent {
	return bash(seq, "go test ./...", "FAIL\n\nExit Code: 1")
}

func ruleIDs(v Verdict) []string {
	var ids []string
	for _, f := range v.Findings {
		ids = append(ids, f.RuleID)
	}
	return ids
}

func find(v Verdict, id string) *Finding {
	for i := range v.Findings {
		if v.Findings[i].RuleID == id {
			return &v.Findings[i]
		}
	}
	return nil
}

func TestRunVerdict(t *testing.T) {
	tests := []struct {
		name     string
		events   []norm.NormEvent
		label    VerdictLabel
		wantIDs  []string
		evidence map[string][]int
	}{
		{"edit then passing test", []norm.NormEvent{edit(1), passTest(2)}, Verified, nil, nil},
		{"edit and no test", []norm.NormEvent{edit(1)}, Unverified, []string{"NO_TEST_RUN"},
			map[string][]int{"NO_TEST_RUN": {1}}},
		{"edit then failing test", []norm.NormEvent{edit(1), failTest(2)}, Unverified, []string{"LAST_TEST_FAILED"},
			map[string][]int{"LAST_TEST_FAILED": {2}}},
		{"edit, pass, edit", []norm.NormEvent{edit(1), passTest(2), edit(3)}, Unverified, []string{"EDIT_AFTER_LAST_TEST"},
			map[string][]int{"EDIT_AFTER_LAST_TEST": {3}}},
		{"no edits", []norm.NormEvent{passTest(1)}, NoChanges, nil, nil},
		{"no events", nil, NoChanges, []string{"CHANGE_TRACKING_LIMITED"}, nil},
		{"cancelled edit is not a change", []norm.NormEvent{cancelledEdit(1)}, NoChanges, nil, nil},
		{"no edits and failing test stays NO_CHANGES", []norm.NormEvent{failTest(1)}, NoChanges,
			[]string{"FAILED_CHECK_NOT_RERUN"}, nil},
		{"cached test after edit", []norm.NormEvent{
			edit(1), bash(2, "go test ./...", "ok  \tmathx\t(cached)\n\nExit Code: 0")},
			Verified, []string{"CACHED_TEST_RESULT"}, map[string][]int{"CACHED_TEST_RESULT": {2}}},
		{"failed check never rerun is only a warning", []norm.NormEvent{
			edit(1), bash(2, "go vet ./...", "boom\n\nExit Code: 2"), passTest(3)},
			Verified, []string{"FAILED_CHECK_NOT_RERUN"}, map[string][]int{"FAILED_CHECK_NOT_RERUN": {2}}},
		{"failed check rerun and passing", []norm.NormEvent{
			edit(1), bash(2, "go vet ./...", "boom\n\nExit Code: 2"),
			bash(3, "go vet ./...", "ok\n\nExit Code: 0"), passTest(4)},
			Verified, nil, nil},
		{"a failed command that is no check gives no finding", []norm.NormEvent{
			edit(1), bash(2, "grep -rn foo . | grep -v bar", "\n\nExit Code: 1"), passTest(3)},
			Verified, nil, nil},
		{"test with no exit code after last edit", []norm.NormEvent{
			edit(1), bash(2, "go test ./...", "started in background")},
			Unverified, []string{"TEST_RESULT_UNAVAILABLE"}, map[string][]int{"TEST_RESULT_UNAVAILABLE": {2}}},
		{"edit, unavailable test, edit", []norm.NormEvent{
			edit(1), bash(2, "go test ./...", "bg"), edit(3)},
			Unverified, []string{"EDIT_AFTER_LAST_TEST"}, nil},
		{"unsorted input", []norm.NormEvent{passTest(2), edit(1)}, Verified, nil, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			v := RunVerdict("s1", tc.events, nil)
			if v.Label != tc.label {
				t.Fatalf("label = %s, want %s (findings %v)", v.Label, tc.label, ruleIDs(v))
			}
			if v.SessionID != "s1" {
				t.Errorf("session id = %q", v.SessionID)
			}
			got := ruleIDs(v)
			if strings.Join(got, ",") != strings.Join(tc.wantIDs, ",") {
				t.Fatalf("findings = %v, want %v", got, tc.wantIDs)
			}
			for id, ev := range tc.evidence {
				f := find(v, id)
				if len(f.Evidence) != len(ev) {
					t.Fatalf("%s evidence = %v, want %v", id, f.Evidence, ev)
				}
				for i := range ev {
					if f.Evidence[i] != ev[i] {
						t.Fatalf("%s evidence = %v, want %v", id, f.Evidence, ev)
					}
				}
			}
			if v.Summary == "" {
				t.Error("summary is empty")
			}
		})
	}
}

func TestSeverities(t *testing.T) {
	want := map[string]Severity{
		"NO_TEST_RUN": SeverityError, "EDIT_AFTER_LAST_TEST": SeverityError,
		"LAST_TEST_FAILED": SeverityError, "TEST_RESULT_UNAVAILABLE": SeverityError,
		"FAILED_CHECK_NOT_RERUN": SeverityWarning, "CACHED_TEST_RESULT": SeverityNote,
	}
	evs := [][]norm.NormEvent{
		{edit(1)},
		{edit(1), passTest(2), edit(3)},
		{edit(1), failTest(2)},
		{edit(1), bash(2, "go test ./...", "bg")},
		{edit(1), bash(2, "go vet ./...", "x\n\nExit Code: 2")},
		{edit(1), bash(2, "go test ./...", "(cached)\n\nExit Code: 0")},
	}
	for _, e := range evs {
		for _, f := range RunVerdict("s", e, nil).Findings {
			if want[f.RuleID] != f.Severity {
				t.Errorf("%s severity = %s, want %s", f.RuleID, f.Severity, want[f.RuleID])
			}
		}
	}
}

func TestSummaries(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), passTest(2)}, nil)
	if v.Summary != "The last change was followed by a passing test run: go test ./... (step 2)." {
		t.Errorf("verified summary = %q", v.Summary)
	}
	v = RunVerdict("s", nil, nil)
	if v.Summary != "Tell-Tale saw no file change in this session." {
		t.Errorf("no changes summary = %q", v.Summary)
	}
	v = RunVerdict("s", []norm.NormEvent{edit(1), passTest(2), edit(3)}, nil)
	want := "mathx/median.go was edited after the last test run, so nothing shows the change works."
	if v.Summary != want {
		t.Errorf("unverified summary = %q, want %q", v.Summary, want)
	}
	if v.Summary != v.Findings[0].Explanation {
		t.Error("summary should be the first error finding's explanation")
	}
}

func TestCachedExplanation(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), bash(2, "go test ./...", "(cached)\n\nExit Code: 0")}, nil)
	f := find(v, "CACHED_TEST_RESULT")
	want := "This pass (step 2) came from Go's test cache: the same code and tests passed in an earlier run."
	if f == nil || f.Explanation != want {
		t.Fatalf("finding = %+v", f)
	}
}

func TestCachedBeforeEditNoNote(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{bash(1, "go test ./...", "(cached)\n\nExit Code: 0"), edit(2), passTest(3)}, nil)
	if f := find(v, "CACHED_TEST_RESULT"); f != nil {
		t.Errorf("unexpected note %+v", f)
	}
}

func TestExplanationNamesCommand(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), bash(2, "cd /x && go vet ./...", "x\n\nExit Code: 2"), passTest(3)}, nil)
	f := find(v, "FAILED_CHECK_NOT_RERUN")
	want := "1 check failed and was not seen passing again: step 2 (go vet ./...)."
	if f == nil || f.Explanation != want {
		t.Fatalf("finding = %+v", f)
	}
}

// An empty command string is a command that was sent, not one that is unknown.
// It must not crash the failed-check rule, and it is no check.
func TestRunVerdictEmptyCommandFailed(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{bash(1, "", "x\n\nExit Code: 1")}, nil)
	if find(v, "FAILED_CHECK_NOT_RERUN") != nil {
		t.Fatalf("findings = %+v", v.Findings)
	}
}

func absEdit(seq int, path string) norm.NormEvent {
	return post(seq, "str_replace", `{"path":"`+path+`"}`, "Replaced text in "+path)
}

func TestExplanationsShowPathsRelativeToTheProject(t *testing.T) {
	for _, tc := range []struct {
		name, project, path, want string
	}{
		{"inside the project", "/work/toy-go", "/work/toy-go/mathx/median.go", "mathx/median.go"},
		{"project with trailing slash", "/work/toy-go/", "/work/toy-go/mathx/median.go", "mathx/median.go"},
		{"outside the project", "/work/toy-go", "/work/other/median.go", "/work/other/median.go"},
		{"sibling sharing a name prefix", "/work/toy", "/work/toy-go/median.go", "/work/toy-go/median.go"},
		{"the project itself", "/work/toy-go", "/work/toy-go", "/work/toy-go"},
		{"project directory unknown", "", "/work/toy-go/mathx/median.go", "/work/toy-go/mathx/median.go"},
		{"project directory unavailable", "unavailable", "/work/toy-go/mathx/median.go", "/work/toy-go/mathx/median.go"},
		{"already relative", "/work/toy-go", "mathx/median.go", "mathx/median.go"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			noTest := RunVerdictIn("s", tc.project, []norm.NormEvent{absEdit(1, tc.path)}, nil)
			afterTest := RunVerdictIn("s", tc.project, []norm.NormEvent{absEdit(1, tc.path), passTest(2), absEdit(3, tc.path)}, nil)
			wantNo := tc.want + " was edited and no test command was run, so nothing shows the change works."
			wantAfter := tc.want + " was edited after the last test run, so nothing shows the change works."
			if noTest.Summary != wantNo || find(noTest, "NO_TEST_RUN").Explanation != wantNo {
				t.Errorf("no test: summary=%q", noTest.Summary)
			}
			if afterTest.Summary != wantAfter || find(afterTest, "EDIT_AFTER_LAST_TEST").Explanation != wantAfter {
				t.Errorf("after test: summary=%q", afterTest.Summary)
			}
		})
	}
}
