package rules

import (
	"reflect"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/store"
)

func stopEv(seq int) norm.NormEvent {
	return norm.NormEvent{Event: store.Event{Seq: seq, HookEventName: "Stop"}, Kind: norm.KindStop, HasTree: true}
}

func endEv(seq int) norm.NormEvent {
	return norm.NormEvent{Event: store.Event{Seq: seq, HookEventName: "SessionEnd"}, Kind: norm.KindSessionEnd, HasTree: true}
}

// cssEdit is a change to an invented stylesheet, so the fixture shares nothing with a real project.
func cssEdit(seq int) norm.NormEvent {
	return post(seq, "str_replace", `{"path":"web/theme.css"}`, "Replaced text in web/theme.css")
}

// failsWithExitZero is a test run whose output shows a failure although the command exited 0.
func failsWithExitZero(seq int) norm.NormEvent {
	return bash(seq, "go test ./...", "--- FAIL: TestRound (0.00s)\nFAIL\n\nExit Code: 0")
}

func cutTest(seq int) norm.NormEvent {
	return bash(seq, "go test ./... | tail -5", "Output:\n\n\nExit Code: 0")
}

const (
	noTestSentence    = "web/theme.css was edited and no test command was run, so nothing shows the change works."
	failedExitZero    = "The last test run (step 4: go test ./...) failed: its output shows failing tests, although the command's exit code was 0."
	failedBeforeGuard = "The last test run (step 2: go test ./...) failed: its output shows failing tests, although the command's exit code was 0."
)

// The table of design.md "Amendments (2026-12-03, a real project)": every row is one case.
func TestGuardClauseTable(t *testing.T) {
	tests := []struct {
		name   string
		events []norm.NormEvent
		want   string
	}{
		// guard spoke, no test run after it, nothing changed since: "said so" is true.
		{"spoke, no test after, session not ended",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3)},
			noTestSentence + " Tell-Tale said so at step 3; the session has not ended."},
		{"spoke, no test after, a Stop follows",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), stopEv(4)},
			noTestSentence + " Tell-Tale said so at step 3; the agent finished anyway."},
		{"spoke, no test after, the session end follows",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), endEv(4)},
			noTestSentence + " Tell-Tale said so at step 3; the agent finished anyway."},
		{"spoke twice, no test after",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), stopEv(4), guardEv(5)},
			noTestSentence + " Tell-Tale said so 2 times, last at step 5; the session has not ended."},
		// the guard spoke after the last (failed) test run, about that state.
		{"spoke after the failed test run, not ended",
			[]norm.NormEvent{cssEdit(1), failsWithExitZero(2), stopEv(3), guardEv(4)},
			failedBeforeGuard + " Tell-Tale said so at step 4; the session has not ended."},
		{"spoke after the failed test run, a Stop follows",
			[]norm.NormEvent{cssEdit(1), failsWithExitZero(2), stopEv(3), guardEv(4), stopEv(5)},
			failedBeforeGuard + " Tell-Tale said so at step 4; the agent finished anyway."},
		// the code changed after the guard spoke: it spoke about an earlier state.
		{"spoke, then a change, no test, not ended",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), cssEdit(4)},
			noTestSentence + " Tell-Tale spoke at step 3, before the change at step 4; the session has not ended."},
		{"spoke, then a change, no test, a Stop follows",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), cssEdit(4), stopEv(5)},
			noTestSentence + " Tell-Tale spoke at step 3, before the change at step 4; the agent finished anyway."},
		// a test run followed the guard: never "said so", never "finished anyway".
		{"spoke, tests ran and failed (the real session)",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), failsWithExitZero(4)},
			failedExitZero + " Tell-Tale spoke at step 3 and Kiro ran the tests (step 4): they failed."},
		{"spoke, tests ran and failed, then a Stop",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), failsWithExitZero(4), stopEv(5)},
			failedExitZero + " Tell-Tale spoke at step 3 and Kiro ran the tests (step 4): they failed."},
		// The sentence would pass MaxSummary (200 characters), so the clause is left out; the
		// guard member of the verdict still says what followed.
		{"spoke, tests ran with no usable result (too long: the clause is left out)",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), cutTest(4)},
			"The last test run (step 4: go test ./...) has no usable result: its output shows neither a pass nor a failure, and its exit code cannot be trusted."},
		{"spoke, tests passed, then another change",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), passTest(4), cssEdit(5)},
			"web/theme.css was edited after the last test run, so nothing shows the change works. Tell-Tale spoke at step 3 and Kiro ran the tests (step 4): they passed."},
		// the guard never spoke: no clause.
		{"never spoke, failed",
			[]norm.NormEvent{cssEdit(1), stopEv(2), failsWithExitZero(3)},
			"The last test run (step 3: go test ./...) failed: its output shows failing tests, although the command's exit code was 0."},
	}
	for _, tc := range tests {
		v := RunVerdictIn("s", "", tc.events, nil)
		if v.Label != Unverified {
			t.Errorf("%s: label %s %v", tc.name, v.Label, ruleIDs(v))
		}
		if v.Summary != tc.want {
			t.Errorf("%s: summary\n got %q\nwant %q", tc.name, v.Summary, tc.want)
		}
	}
}

// "the agent finished anyway" and "Tell-Tale said so" are claims; they are made only when true.
func TestGuardClauseNeverClaimsWhatDidNotHappen(t *testing.T) {
	orders := [][]norm.NormEvent{
		{cssEdit(1), stopEv(2), guardEv(3)},
		{cssEdit(1), stopEv(2), guardEv(3), failsWithExitZero(4)},
		{cssEdit(1), stopEv(2), guardEv(3), cutTest(4)},
		{cssEdit(1), stopEv(2), guardEv(3), cssEdit(4)},
		{cssEdit(1), failsWithExitZero(2), stopEv(3), guardEv(4)},
		{cssEdit(1), stopEv(2), guardEv(3), failsWithExitZero(4), stopEv(5)},
	}
	for i, ev := range orders {
		v := RunVerdictIn("s", "", ev, nil)
		last := ev[len(ev)-1]
		testAfterGuard := false
		sawGuard := false
		for _, e := range ev {
			if e.Kind == norm.KindGuard {
				sawGuard = true
			}
			if sawGuard && e.IsTestRun {
				testAfterGuard = true
			}
		}
		if strings.Contains(v.Summary, "finished anyway") && (testAfterGuard || last.Kind != norm.KindStop) {
			t.Errorf("order %d: %q", i, v.Summary)
		}
		if strings.Contains(v.Summary, "said so") && testAfterGuard {
			t.Errorf("order %d: %q", i, v.Summary)
		}
	}
}

// The guard member carries what the clause rests on, for the export and the viewer.
func TestGuardMemberCarriesWhatFollowedTheGuard(t *testing.T) {
	tests := []struct {
		name   string
		events []norm.NormEvent
		want   *Guard
	}{
		{"failed after", []norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), failsWithExitZero(4)},
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, TestedByStep: intp(4), TestResult: "failed"}},
		{"unknown after", []norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), cutTest(4)},
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, TestedByStep: intp(4), TestResult: "unknown"}},
		{"passed after", []norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), passTest(4)},
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, TestedByStep: intp(4), TestResult: "passed", AnsweredByStep: intp(4)}},
		{"no test, ended", []norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), stopEv(4)},
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, Ended: true}},
		{"no test, not ended", []norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3)},
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1}},
	}
	for _, tc := range tests {
		if got := RunVerdictIn("s", "", tc.events, nil).Guard; !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: guard = %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

// The sentence for a test run with no usable result, and the "spoke N times" forms.
func TestGuardClauseWordsForUnknownAndRepeats(t *testing.T) {
	tests := []struct {
		g    Guard
		want string
	}{
		{Guard{Times: 1, LastSpokeStep: 3, TestedByStep: intp(4), TestResult: "unknown"}, "Tell-Tale spoke at step 3 and Kiro ran the tests (step 4): the result is not usable."},
		{Guard{Times: 2, LastSpokeStep: 5, TestedByStep: intp(6), TestResult: "failed"}, "Tell-Tale spoke 2 times, last at step 5 and Kiro ran the tests (step 6): they failed."},
		{Guard{Times: 1, LastSpokeStep: 3, TestedByStep: intp(4), TestResult: "passed"}, "Tell-Tale spoke at step 3 and Kiro ran the tests (step 4): they passed."},
	}
	for _, tc := range tests {
		if got := guardClause(facts{}, nil, &tc.g); got != tc.want {
			t.Errorf("%+v:\n got %q\nwant %q", tc.g, got, tc.want)
		}
	}
}
