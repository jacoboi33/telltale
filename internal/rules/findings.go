package rules

import (
	"fmt"
	"path/filepath"
	"sort"
	"strings"

	"github.com/jacoboi33/telltale/internal/norm"
)

// facts holds what the rules need from a session, computed once.
type facts struct {
	project  string           // the session's project directory; "" when unknown
	edits    []norm.NormEvent // changes (applied edits and commands that changed files), ascending seq
	tests    []norm.NormEvent // test-run PostToolUse events, ascending seq
	commands []norm.NormEvent // command PostToolUse events, ascending seq
}

func (f facts) lastEdit() norm.NormEvent { return f.edits[len(f.edits)-1] }
func (f facts) lastTest() norm.NormEvent { return f.tests[len(f.tests)-1] }

func collect(project string, events []norm.NormEvent) facts {
	sorted := append([]norm.NormEvent(nil), events...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Seq < sorted[j].Seq })
	f := facts{project: project}
	for _, e := range sorted {
		if norm.IsChange(e) {
			f.edits = append(f.edits, e)
		}
		if e.HookEventName != "PostToolUse" {
			continue
		}
		if e.Classification == norm.ClassCommand {
			f.commands = append(f.commands, e)
		}
		if e.IsTestRun {
			f.tests = append(f.tests, e)
		}
	}
	return f
}

func seqs(events []norm.NormEvent) []int {
	out := make([]int, len(events))
	for i, e := range events {
		out[i] = e.Seq
	}
	return out
}

// fileName names the edited file for a person: relative to the project
// directory when the path lies inside it, as recorded otherwise.
func (f facts) fileName(e norm.NormEvent) string {
	if e.Path == nil {
		return "A file"
	}
	if !filepath.IsAbs(f.project) || !filepath.IsAbs(*e.Path) {
		return *e.Path
	}
	rel, err := filepath.Rel(f.project, *e.Path)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return *e.Path
	}
	return filepath.ToSlash(rel)
}

// changed says what happened to the files, for a person: "mathx/median.go was
// edited", "a.go and 2 other files were changed by a command". An applied edit
// names its file; a command names the files its snapshot showed as changed.
func (f facts) changed(e norm.NormEvent) string {
	if e.Applied {
		return f.fileName(e) + " was edited"
	}
	switch n := len(e.ChangedFiles); n {
	case 0:
		return "A file was changed by a command"
	case 1:
		return e.ChangedFiles[0] + " was changed by a command"
	case 2:
		return e.ChangedFiles[0] + " and 1 other file were changed by a command"
	default:
		return fmt.Sprintf("%s and %d other files were changed by a command", e.ChangedFiles[0], n-1)
	}
}

// noTestRun fires when files were edited and no test command ever finished.
func noTestRun(f facts) *Finding {
	if len(f.edits) == 0 || len(f.tests) > 0 {
		return nil
	}
	return &Finding{
		RuleID:      "NO_TEST_RUN",
		Explanation: fmt.Sprintf("%s and no test command was run, so nothing shows the change works.", f.changed(f.lastEdit())),
		Severity:    SeverityError,
		Evidence:    seqs(f.edits),
	}
}

// editAfterLastTest fires when an applied edit came after the last test run.
func editAfterLastTest(f facts) *Finding {
	if len(f.edits) == 0 || len(f.tests) == 0 {
		return nil
	}
	last := f.lastTest().Seq
	var after []norm.NormEvent
	for _, e := range f.edits {
		if e.Seq > last {
			after = append(after, e)
		}
	}
	if len(after) == 0 {
		return nil
	}
	return &Finding{
		RuleID:      "EDIT_AFTER_LAST_TEST",
		Explanation: fmt.Sprintf("%s after the last test run, so nothing shows the change works.", f.changed(after[len(after)-1])),
		Severity:    SeverityError,
		Evidence:    seqs(after),
	}
}

// lastTestFailed fires when the last test run exited non-zero. With no
// applied edit there is nothing to verify, so it stays silent (NO_CHANGES).
func lastTestFailed(f facts) *Finding {
	if len(f.edits) == 0 || len(f.tests) == 0 {
		return nil
	}
	t := f.lastTest()
	if t.ExitCode == nil || *t.ExitCode == 0 {
		return nil
	}
	return &Finding{
		RuleID:      "LAST_TEST_FAILED",
		Explanation: fmt.Sprintf("The last test run (%s) failed with exit code %d.", commandText(t), *t.ExitCode),
		Severity:    SeverityError,
		Evidence:    []int{t.Seq},
	}
}

// testResultUnavailable fires when the last test run, which came after the
// last applied edit, has no readable exit code.
func testResultUnavailable(f facts) *Finding {
	if len(f.edits) == 0 || len(f.tests) == 0 {
		return nil
	}
	t := f.lastTest()
	if t.Seq < f.lastEdit().Seq || t.ExitCode != nil {
		return nil
	}
	return &Finding{
		RuleID:      "TEST_RESULT_UNAVAILABLE",
		Explanation: fmt.Sprintf("The last test run (%s) has no exit code, so it is unknown whether it passed.", commandText(t)),
		Severity:    SeverityError,
		Evidence:    []int{t.Seq},
	}
}

// failedCommandNotRerun warns about each command that failed and was never
// later run with the same command string and exit code 0.
func failedCommandNotRerun(f facts) []Finding {
	var order []string
	failed := map[string][]int{}
	for i, c := range f.commands {
		if c.ExitCode == nil || *c.ExitCode == 0 {
			continue
		}
		key := fmt.Sprintf("\x00%d", c.Seq) // unknown command text: never matched
		if c.Command != nil {
			key = *c.Command
			if reran(f.commands[i+1:], key) {
				continue
			}
		}
		if _, ok := failed[key]; !ok {
			order = append(order, key)
		}
		failed[key] = append(failed[key], c.Seq)
	}
	var out []Finding
	for _, key := range order {
		name := "A command"
		if key != "" && key[0] != 0 {
			name = key
		}
		out = append(out, Finding{
			RuleID:      "FAILED_COMMAND_NOT_RERUN",
			Explanation: fmt.Sprintf("%s failed and was not run again successfully.", name),
			Severity:    SeverityWarning,
			Evidence:    failed[key],
		})
	}
	return out
}

func reran(later []norm.NormEvent, command string) bool {
	for _, c := range later {
		if c.Command != nil && *c.Command == command && c.ExitCode != nil && *c.ExitCode == 0 {
			return true
		}
	}
	return false
}

// cachedTestResult notes cached test runs that follow an applied edit.
func cachedTestResult(f facts) *Finding {
	if len(f.edits) == 0 {
		return nil
	}
	first := f.edits[0].Seq
	var cached []int
	for _, t := range f.tests {
		if t.IsCached && t.Seq > first {
			cached = append(cached, t.Seq)
		}
	}
	if len(cached) == 0 {
		return nil
	}
	return &Finding{
		RuleID:      "CACHED_TEST_RESULT",
		Explanation: "This pass came from Go's test cache: the same code and tests passed in an earlier run.",
		Severity:    SeverityNote,
		Evidence:    cached,
	}
}

func commandText(e norm.NormEvent) string {
	if e.Command != nil {
		return *e.Command
	}
	return "command unavailable"
}
