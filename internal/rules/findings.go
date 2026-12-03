package rules

import (
	"fmt"
	"path/filepath"
	"regexp"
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
	steps    map[int]int      // seq -> step number (norm.Steps)
}

// step is the step number of the event at seq; sentences name steps, never seqs.
// An event outside the map has no step, so the seq stands in for it.
func (f facts) step(seq int) int {
	if n, ok := f.steps[seq]; ok {
		return n
	}
	return seq
}

// stepsOf names a list of events by step number, sorted and without repeats.
func (f facts) stepsOf(seqs []int) []int {
	out := []int{}
	seen := map[int]bool{}
	for _, q := range seqs {
		if n := f.step(q); !seen[n] {
			seen[n] = true
			out = append(out, n)
		}
	}
	sort.Ints(out)
	return out
}

func (f facts) lastEdit() norm.NormEvent { return f.edits[len(f.edits)-1] }
func (f facts) lastTest() norm.NormEvent { return f.tests[len(f.tests)-1] }

// testPos and changePos order tests and changes inside the session. A change
// made by a command whose tests were not its last segment sorts just after its
// own test run (and before anything later), so that run does not cover it.
// Every other change, including one whose command ran the tests last, sits at
// its seq, the same place as that test run: the test covers it.
func testPos(e norm.NormEvent) int { return 2 * e.Seq }

func changePos(e norm.NormEvent) int {
	if e.OrderUnknown {
		return 2*e.Seq + 1
	}
	return 2 * e.Seq
}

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
	last := testPos(f.lastTest())
	var after []norm.NormEvent
	for _, e := range f.edits {
		// A change of unknown order is reported by TEST_ORDER_UNKNOWN.
		if changePos(e) > last && !e.OrderUnknown {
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

// testOrderUnknown fires for the last change made by a command that also ran
// tests where the tests were not its last segment, when no test run follows
// that command. A later test run covers the change and is judged on its own
// result.
func testOrderUnknown(f facts) *Finding {
	var c *norm.NormEvent
	for i := len(f.edits) - 1; i >= 0 && c == nil; i-- {
		if f.edits[i].OrderUnknown {
			c = &f.edits[i]
		}
	}
	if c == nil || (len(f.tests) > 0 && f.lastTest().Seq > c.Seq) {
		return nil
	}
	return &Finding{
		RuleID:      "TEST_ORDER_UNKNOWN",
		Explanation: fmt.Sprintf("Step %d changed files and ran tests in one command, and the tests were not its last step, so nothing shows they saw the final change.", f.step(c.Seq)),
		Severity:    SeverityError,
		Evidence:    []int{c.Seq},
	}
}

// lastTestFailed fires when the last test run failed: its output shows a
// failure, or its exit code is not 0 (norm.DecideOutcome). With no change
// there is nothing to verify, so it stays silent (NO_CHANGES).
func lastTestFailed(f facts) *Finding {
	if len(f.edits) == 0 || len(f.tests) == 0 {
		return nil
	}
	t := f.lastTest()
	if t.TestOutcome != norm.Failed {
		return nil
	}
	how := "its output shows failing tests, although the command's exit code was 0"
	switch {
	case t.ExitCode != nil && *t.ExitCode != 0:
		return &Finding{
			RuleID:      "LAST_TEST_FAILED",
			Explanation: fmt.Sprintf("The last test run (step %d: %s) failed with exit code %d.", f.step(t.Seq), label(t), *t.ExitCode),
			Severity:    SeverityError,
			Evidence:    []int{t.Seq},
		}
	case t.ExitCode == nil:
		how = "its output shows failing tests and it has no exit code"
	}
	return &Finding{
		RuleID:      "LAST_TEST_FAILED",
		Explanation: fmt.Sprintf("The last test run (step %d: %s) failed: %s.", f.step(t.Seq), label(t), how),
		Severity:    SeverityError,
		Evidence:    []int{t.Seq},
	}
}

// testResultUnavailable fires when the last test run, which came after the
// last change, has no usable result: no pass or failure in its output, and an
// exit code that is missing or may belong to another command.
func testResultUnavailable(f facts) *Finding {
	if len(f.edits) == 0 || len(f.tests) == 0 {
		return nil
	}
	t := f.lastTest()
	if testPos(t) < changePos(f.lastEdit()) || t.TestOutcome != norm.Unavailable {
		return nil
	}
	return &Finding{
		RuleID:      "TEST_RESULT_UNAVAILABLE",
		Explanation: fmt.Sprintf("The last test run (step %d: %s) has no usable result: its output shows neither a pass nor a failure, and its exit code cannot be trusted.", f.step(t.Seq), label(t)),
		Severity:    SeverityError,
		Evidence:    []int{t.Seq},
	}
}

// judge says which checks of a finished command failed and which passed. A test
// run is judged by its outcome, which reads the output, since its exit code may
// belong to another command. Any other check is judged by the exit code, and a
// `gofmt -l` that is the whole command by its output too: a file listed is a
// finding. When the tests failed, the exit code says nothing about the other
// checks of the command, so they are not judged.
func judge(project string, e norm.NormEvent) (failed, passed []norm.Check) {
	if e.Command == nil {
		return nil, nil
	}
	checks := norm.ChecksIn(*e.Command, project)
	sole := len(checks) == 1 && len(withoutCd(norm.SplitSegments(*e.Command))) == 1
	testsFailed := e.IsTestRun && e.TestOutcome == norm.Failed
	for _, c := range checks {
		switch {
		case c.Test && e.IsTestRun:
			switch e.TestOutcome {
			case norm.Failed:
				failed = append(failed, c)
			case norm.Passed:
				passed = append(passed, c)
			}
		case testsFailed || e.ExitCode == nil:
		case *e.ExitCode != 0:
			failed = append(failed, c)
		case c.Lists && sole && output(e) != "":
			failed = append(failed, c)
		default:
			passed = append(passed, c)
		}
	}
	return failed, passed
}

func withoutCd(segs []string) []string {
	var out []string
	for _, s := range segs {
		if s != "cd" && !strings.HasPrefix(s, "cd ") {
			out = append(out, s)
		}
	}
	return out
}

var exitTail = regexp.MustCompile(`\s*Exit Code: -?\d+\s*$`)

// output is what a command printed, without the "Output:" lead and the exit code line.
func output(e norm.NormEvent) string {
	if e.ToolResponse == nil {
		return ""
	}
	out := exitTail.ReplaceAllString(*e.ToolResponse, "")
	return strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(out), "Output:"))
}

// failedCheckNotRerun warns once about every failed check that no later passing check
// answered (norm.Check.Answers): the same tool with the same or a wider target. A
// non-zero exit of any other command is not a finding. The last test run, when it failed,
// is LAST_TEST_FAILED and is not listed here.
func failedCheckNotRerun(f facts) *Finding {
	skip := -1
	if len(f.edits) > 0 && len(f.tests) > 0 && f.lastTest().TestOutcome == norm.Failed {
		skip = f.lastTest().Seq
	}
	passing := map[string][]norm.Check{}
	var open []norm.NormEvent // newest first
	for i := len(f.commands) - 1; i >= 0; i-- {
		e := f.commands[i]
		failed, passed := judge(f.project, e)
		if e.Seq != skip {
			for _, c := range failed {
				if !answered(passing[c.Tool], c) {
					open = append(open, e)
					break
				}
			}
		}
		for _, c := range passed {
			passing[c.Tool] = append(passing[c.Tool], c)
		}
	}
	if len(open) == 0 {
		return nil
	}
	items := make([]string, len(open))
	evidence := make([]int, len(open))
	for i := range open {
		e := open[len(open)-1-i]
		evidence[i] = e.Seq
		items[i] = fmt.Sprintf("step %d (%s)", f.step(e.Seq), label(e))
	}
	lead := fmt.Sprintf("%d checks failed and were not seen passing again", len(open))
	if len(open) == 1 {
		lead = "1 check failed and was not seen passing again"
	}
	return &Finding{
		RuleID:      "FAILED_CHECK_NOT_RERUN",
		Explanation: lead + ": " + listWithMore(items) + ".",
		Severity:    SeverityWarning,
		Evidence:    evidence,
	}
}

func answered(later []norm.Check, failed norm.Check) bool {
	for _, c := range later {
		if c.Answers(failed) {
			return true
		}
	}
	return false
}

// listWithMore joins up to three items ("a, b and c") and counts the rest ("a, b, c and 2 more").
func listWithMore(items []string) string {
	switch n := len(items); {
	case n == 1:
		return items[0]
	case n <= 3:
		return strings.Join(items[:n-1], ", ") + " and " + items[n-1]
	default:
		return strings.Join(items[:3], ", ") + fmt.Sprintf(" and %d more", n-3)
	}
}

// cachedTestResult notes cached test runs that follow an applied edit, in one finding.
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
	steps := f.stepsOf(cached)
	named := make([]string, len(steps))
	for i, n := range steps {
		named[i] = fmt.Sprint(n)
	}
	lead := fmt.Sprintf("This pass (step %s) came", named[0])
	if len(steps) > 1 {
		lead = fmt.Sprintf("These passes (steps %s) came", listWithMore(named))
	}
	return &Finding{
		RuleID:      "CACHED_TEST_RESULT",
		Explanation: lead + " from Go's test cache: the same code and tests passed in an earlier run.",
		Severity:    SeverityNote,
		Evidence:    cached,
	}
}

// label names a command event for a sentence: its Label, made from the command when
// the event carries none, and "command unavailable" when it has no command.
func label(e norm.NormEvent) string {
	switch {
	case e.Label != nil:
		return *e.Label
	case e.Command != nil:
		return norm.Label(*e.Command)
	}
	return "command unavailable"
}

// changeTrackingLimited notes that no event of the session carried a
// working-tree snapshot (not a git work tree, git missing, or every capture
// failed), so only edits made with Kiro's edit tools were seen.
func changeTrackingLimited(events []norm.NormEvent) *Finding {
	for _, e := range events {
		if e.HasTree {
			return nil
		}
	}
	return &Finding{
		RuleID:      "CHANGE_TRACKING_LIMITED",
		Explanation: "This project is not a git work tree, so only edits made with Kiro's edit tools are seen; files changed by shell commands are not.",
		Severity:    SeverityNote,
		Evidence:    []int{},
	}
}
