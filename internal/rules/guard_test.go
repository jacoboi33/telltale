package rules

import (
	"reflect"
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
			&Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(3)},
			"Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 3)."},
		{"answered after a failing run: the first passing one counts", []norm.NormEvent{edit(1), guardEv(2), failTest(3), passTest(4)}, nil, Verified,
			&Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(4)},
			"Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 4)."},
		{"not answered: the agent finished anyway", []norm.NormEvent{edit(1), guardEv(2)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1},
			"mathx/median.go was edited and no test command was run, so nothing shows the change works. Tell-Tale said so at step 2; the agent finished anyway."},
		{"a passing run before the guard does not answer it", []norm.NormEvent{edit(1), passTest(2), edit(3), guardEv(4)}, nil, Unverified,
			&Guard{SpokeAtStep: 4, Times: 1, ChangeStep: 3},
			"mathx/median.go was edited after the last test run, so nothing shows the change works. Tell-Tale said so at step 4; the agent finished anyway."},
		{"a passing run that does not cover a later change does not answer", []norm.NormEvent{edit(1), guardEv(2), passTest(3), edit(4)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1},
			"mathx/median.go was edited after the last test run, so nothing shows the change works. Tell-Tale said so at step 2; the agent finished anyway."},
		{"a later change covered by a later passing run answers", []norm.NormEvent{edit(1), guardEv(2), edit(3), passTest(4)}, nil, Verified,
			&Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(4)},
			"Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 4)."},
		{"spoke twice: the first time is where it spoke, and it counts the times", []norm.NormEvent{edit(1), guardEv(2), guardEv(3), passTest(4)}, nil, Verified,
			&Guard{SpokeAtStep: 2, Times: 2, ChangeStep: 1, AnsweredByStep: intp(4)},
			"Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 4)."},
		{"a passing run after a command change that ran its tests first does not answer", []norm.NormEvent{func() norm.NormEvent {
			c := sedChange(1)
			c.OrderUnknown = true
			c.IsTestRun = true
			return c
		}(), guardEv(2)}, nil, Unverified,
			&Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1},
			"Step 1 changed files and ran tests in one command, and the tests were not the last thing it did, so nothing shows the tests saw the final change. Tell-Tale said so at step 2; the agent finished anyway."},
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
	want := &Guard{SpokeAtStep: 2, Times: 1, ChangeStep: 1, AnsweredByStep: intp(3)}
	if !reflect.DeepEqual(v.Guard, want) {
		t.Errorf("guard = %+v, want %+v", v.Guard, want)
	}
}
