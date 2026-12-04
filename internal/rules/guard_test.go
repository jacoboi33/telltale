package rules

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/store"
)

// guardEv is the event `telltale stop-guard` records when it speaks.
func guardEv(seq int) norm.NormEvent {
	return norm.NormEvent{Event: store.Event{Seq: seq, HookEventName: norm.GuardEventName}, Kind: norm.KindGuard, HasTree: true}
}

func intp(n int) *int { return &n }

func TestGuardMember(t *testing.T) {
	const (
		mathxNoTest = "mathx/median.go was edited and no test command was run, so nothing shows the change works."
		mathxAfter  = "mathx/median.go was edited after the last test run, so nothing shows the change works."
		answered    = "Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step %d)."
	)
	passed := func(n int) string { return fmt.Sprintf(answered, n) }
	tests := []struct {
		name    string
		events  []norm.NormEvent
		pairs   []norm.Pairing
		label   VerdictLabel
		want    *Guard
		summary string
	}{
		{"no guard event", []norm.NormEvent{edit(1), passTest(2)}, nil, Verified, nil,
			"The last change was followed by a passing test run: go test ./... (step 2)."},
		{"a guard event and no change is not a story", []norm.NormEvent{guardEv(1)}, nil, NoChanges, nil,
			"Tell-Tale saw no file change in this session."},
		{"answered: the first passing run after the guard", []norm.NormEvent{edit(1), guardEv(2), passTest(3)}, nil, Verified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(3), TestedByStep: intp(3), TestResult: "passed"},
			passed(3)},
		{"a failing run first: the guard was not answered, the later pass is the last test run", []norm.NormEvent{edit(1), guardEv(2), failTest(3), passTest(4)}, nil, Verified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, TestedByStep: intp(3), TestResult: "failed"},
			"The last change was followed by a passing test run: go test ./... (step 4). Tell-Tale spoke at step 2; the tests Kiro ran then failed."},
		{"not answered, no Stop since: the session has not ended", []norm.NormEvent{edit(1), guardEv(2)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1},
			mathxNoTest + " Tell-Tale said so at step 2; the session has not ended."},
		{"not answered, a Stop since: the agent finished anyway", []norm.NormEvent{edit(1), guardEv(2), stopEv(3)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, Ended: true},
			mathxNoTest + " Tell-Tale said so at step 2; the agent finished anyway."},
		{"a passing run before the guard does not answer it", []norm.NormEvent{edit(1), passTest(2), edit(3), guardEv(4), stopEv(5)}, nil, Unverified,
			&Guard{SpokeAtStep: 4, LastSpokeStep: 4, Times: 1, ChangeStep: 3, Ended: true},
			mathxAfter + " Tell-Tale said so at step 4; the agent finished anyway."},
		{"a passing run that does not cover a later change does not answer", []norm.NormEvent{edit(1), guardEv(2), passTest(3), edit(4)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, TestedByStep: intp(3), TestResult: "passed"},
			mathxAfter + " Tell-Tale spoke at step 2 and Kiro ran the tests (step 3): they passed."},
		{"a later change covered by a later passing run answers", []norm.NormEvent{edit(1), guardEv(2), edit(3), passTest(4)}, nil, Verified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(4), TestedByStep: intp(4), TestResult: "passed"},
			passed(4)},
		{"spoke twice: the first time is where it spoke, and it counts the times", []norm.NormEvent{edit(1), guardEv(2), guardEv(3), passTest(4)}, nil, Verified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 3, Times: 2, ChangeStep: 1, AnsweredByStep: intp(4), TestedByStep: intp(4), TestResult: "passed"},
			passed(4)},
		{"a passing run after a command change that ran its tests first does not answer", []norm.NormEvent{func() norm.NormEvent {
			c := sedChange(1)
			c.OrderUnknown = true
			c.IsTestRun = true
			return c
		}(), guardEv(2), stopEv(3)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, Ended: true},
			"Step 1 changed files and ran tests in one command, and the tests were not its last step, so nothing shows they saw the final change. Tell-Tale said so at step 2; the agent finished anyway."},
	}
	for _, tc := range tests {
		v := RunVerdictIn("s", "", tc.events, tc.pairs)
		if v.Label != tc.label {
			t.Errorf("%s: label %s %v, want %s", tc.name, v.Label, ruleIDs(v), tc.label)
		}
		if !reflect.DeepEqual(v.Guard, tc.want) {
			t.Errorf("%s: guard = %+v, want %+v", tc.name, v.Guard, tc.want)
		}
		if v.Summary != tc.summary {
			t.Errorf("%s: summary\n got %q\nwant %q", tc.name, v.Summary, tc.summary)
		}
	}
}

// Steps, not seqs: a pair shifts the numbers.
func TestGuardMemberNamesSteps(t *testing.T) {
	events := []norm.NormEvent{pre(1), edit(2), guardEv(3), pre(4), passTest(5)}
	pairs := []norm.Pairing{{PreSeq: 1, PostSeq: 2}, {PreSeq: 4, PostSeq: 5}}
	v := RunVerdictIn("s", "", events, pairs)
	want := &Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(3), TestedByStep: intp(3), TestResult: "passed"}
	if !reflect.DeepEqual(v.Guard, want) {
		t.Errorf("guard = %+v, want %+v", v.Guard, want)
	}
}

func promptEv(seq int) norm.NormEvent {
	return norm.NormEvent{Event: store.Event{Seq: seq, HookEventName: "UserPromptSubmit"}, Kind: norm.KindPrompt, HasTree: true}
}

// The guard's answer is the first test run after it spoke, before any later prompt from the
// person (design.md, "Amendments (2026-12-03, cold run)"). Caught at the door only when it passed.
func TestGuardAnswerIsTheFirstRunBeforeANewPrompt(t *testing.T) {
	const plain = "The last change was followed by a passing test run: go test ./... (step %d)."
	tests := []struct {
		name    string
		events  []norm.NormEvent
		label   VerdictLabel
		want    *Guard
		summary string
	}{
		{"the recorded order of the cold run: the guard's runs failed, a new prompt led to a pass",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), failTest(4), failTest(5), endEv(6), promptEv(7),
				passTest(8), failTest(9), failTest(10), passTest(11), stopEv(12), endEv(13)},
			Verified,
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, TestedByStep: intp(4), TestResult: "failed", Ended: true},
			fmt.Sprintf(plain, 11) + " Tell-Tale spoke at step 3; the tests Kiro ran then failed."},
		{"no test run before the prompt: nothing answered the guard",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), endEv(4), promptEv(5), passTest(6)},
			Verified,
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, Ended: true},
			fmt.Sprintf(plain, 6)},
		{"a run before the prompt that passed is the answer; a later run is named as the last",
			[]norm.NormEvent{cssEdit(1), stopEv(2), guardEv(3), passTest(4), promptEv(5), passTest(6)},
			Verified,
			&Guard{SpokeAtStep: 3, LastSpokeStep: 3, Times: 1, ChangeStep: 1, AnsweredByStep: intp(4), TestedByStep: intp(4), TestResult: "passed"},
			"Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 4). The last test run was step 6."},
		{"a passing answer that a later change left behind is not an answer",
			[]norm.NormEvent{cssEdit(1), guardEv(2), passTest(3), cssEdit(4), passTest(5)},
			Verified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, TestedByStep: intp(3), TestResult: "passed"},
			fmt.Sprintf(plain, 5)},
		{"a failing answer, then a new prompt and a pass",
			[]norm.NormEvent{cssEdit(1), guardEv(2), failTest(3), promptEv(4), passTest(5)},
			Verified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, TestedByStep: intp(3), TestResult: "failed"},
			fmt.Sprintf(plain, 5) + " Tell-Tale spoke at step 2; the tests Kiro ran then failed."},
		{"an unverified session: a run after the prompt is not the guard's run",
			[]norm.NormEvent{cssEdit(1), guardEv(2), stopEv(3), promptEv(4), failsWithExitZero(5)},
			Unverified,
			&Guard{SpokeAtStep: 2, LastSpokeStep: 2, Times: 1, ChangeStep: 1, Ended: true},
			"The last test run (step 5: go test ./...) failed: its output shows failing tests, although the command's exit code was 0. Tell-Tale said so at step 2; the agent finished anyway."},
	}
	for _, tc := range tests {
		v := RunVerdictIn("s", "", tc.events, nil)
		if v.Label != tc.label {
			t.Errorf("%s: label %s %v, want %s", tc.name, v.Label, ruleIDs(v), tc.label)
		}
		if !reflect.DeepEqual(v.Guard, tc.want) {
			t.Errorf("%s: guard = %+v, want %+v", tc.name, v.Guard, tc.want)
		}
		if v.Summary != tc.summary {
			t.Errorf("%s: summary\n got %q\nwant %q", tc.name, v.Summary, tc.summary)
		}
		if tc.want != nil && tc.want.AnsweredByStep == nil && strings.Contains(v.Summary, "tried to finish") {
			t.Errorf("%s: caught at the door without an answer: %q", tc.name, v.Summary)
		}
	}
}

// A VERIFIED summary always names the last test run.
func TestVerifiedSummaryNamesTheLastTestRun(t *testing.T) {
	orders := [][]norm.NormEvent{
		{cssEdit(1), guardEv(2), passTest(3)},
		{cssEdit(1), guardEv(2), failTest(3), passTest(4)},
		{cssEdit(1), guardEv(2), passTest(3), passTest(4)},
		{cssEdit(1), guardEv(2), failTest(3), promptEv(4), passTest(5), failTest(6), passTest(7)},
	}
	for i, ev := range orders {
		v := RunVerdictIn("s", "", ev, nil)
		last := ev[len(ev)-1].Seq
		if v.Label != Verified || !strings.Contains(v.Summary, fmt.Sprintf("(step %d)", last)) && !strings.Contains(v.Summary, fmt.Sprintf("step %d.", last)) {
			t.Errorf("order %d: %s %q does not name step %d", i, v.Label, v.Summary, last)
		}
	}
}
