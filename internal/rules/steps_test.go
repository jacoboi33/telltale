package rules

import (
	"reflect"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/store"
)

// pre builds the PreToolUse that comes before the finished call at seq+... in these tests.
func pre(seq int) norm.NormEvent {
	return norm.NormEvent{Event: store.Event{Seq: seq, HookEventName: "PreToolUse"}}
}

// A paired Pre and Post are one step, so the sentence names the step, not the seq of the Post.
func TestSummaryNamesTheStepNotTheSeq(t *testing.T) {
	events := []norm.NormEvent{pre(1), edit(2), pre(3), passTest(4)}
	pairings := []norm.Pairing{{PreSeq: 1, PostSeq: 2}, {PreSeq: 3, PostSeq: 4}}
	v := RunVerdictIn("s", "", events, pairings)
	want := "The last change was followed by a passing test run: go test ./... (step 2)."
	if v.Summary != want {
		t.Errorf("summary = %q, want %q", v.Summary, want)
	}
}

func TestEvidenceStepsBesideEvidence(t *testing.T) {
	// seqs 2 and 4 are the edits; 1+2 and 3+4 are pairs, 5 is a stop.
	events := []norm.NormEvent{pre(1), edit(2), pre(3), edit(4)}
	pairings := []norm.Pairing{{PreSeq: 1, PostSeq: 2}, {PreSeq: 3, PostSeq: 4}}
	f := find(RunVerdictIn("s", "", events, pairings), "NO_TEST_RUN")
	if f == nil {
		t.Fatal("NO_TEST_RUN missing")
	}
	if !reflect.DeepEqual(f.Evidence, []int{2, 4}) || !reflect.DeepEqual(f.EvidenceSteps, []int{1, 2}) {
		t.Errorf("evidence %v, steps %v; want [2 4] and [1 2]", f.Evidence, f.EvidenceSteps)
	}
}

func TestEvidenceStepsAreSortedAndUnique(t *testing.T) {
	// Two evidence seqs inside one step give one step number.
	events := []norm.NormEvent{pre(1), failTest(2), failTest(3)}
	pairings := []norm.Pairing{{PreSeq: 1, PostSeq: 2}}
	v := RunVerdictIn("s", "", events, pairings)
	f := find(v, "FAILED_COMMAND_NOT_RERUN")
	if f == nil {
		t.Fatalf("finding missing: %v", ruleIDs(v))
	}
	if !reflect.DeepEqual(f.Evidence, []int{2, 3}) || !reflect.DeepEqual(f.EvidenceSteps, []int{1, 2}) {
		t.Errorf("evidence %v, steps %v", f.Evidence, f.EvidenceSteps)
	}
	one := []norm.NormEvent{pre(1), failTest(3)}
	f = find(RunVerdictIn("s", "", append(one, failTest(2)), []norm.Pairing{{PreSeq: 1, PostSeq: 3}}), "FAILED_COMMAND_NOT_RERUN")
	if f == nil || !reflect.DeepEqual(f.EvidenceSteps, []int{1, 2}) {
		t.Errorf("finding = %+v", f)
	}
}

func TestEvidenceStepsNeverNilAndEmptyWithoutEvidence(t *testing.T) {
	f := find(RunVerdict("s", nil, nil), "CHANGE_TRACKING_LIMITED")
	if f == nil || f.EvidenceSteps == nil || len(f.EvidenceSteps) != 0 {
		t.Errorf("finding = %+v", f)
	}
}

func TestTestOrderUnknownNamesTheStep(t *testing.T) {
	c := sedChange(2)
	c.OrderUnknown = true
	c.IsTestRun = true
	events := []norm.NormEvent{pre(1), c}
	v := RunVerdictIn("s", "", events, []norm.Pairing{{PreSeq: 1, PostSeq: 2}})
	f := find(v, "TEST_ORDER_UNKNOWN")
	if f == nil {
		t.Fatalf("finding missing: %v", ruleIDs(v))
	}
	if !strings.HasPrefix(f.Explanation, "Step 1 changed files and ran tests in one command") {
		t.Errorf("explanation = %q", f.Explanation)
	}
}

// No sentence a person reads carries a seq: pairs shift the numbers so that seq != step.
func TestSentencesNameNoSeq(t *testing.T) {
	events := []norm.NormEvent{pre(10), edit(11), pre(12), failTest(13)}
	pairings := []norm.Pairing{{PreSeq: 10, PostSeq: 11}, {PreSeq: 12, PostSeq: 13}}
	v := RunVerdictIn("s", "", events, pairings)
	for _, f := range v.Findings {
		for _, s := range []string{f.Explanation, v.Summary} {
			if strings.Contains(s, "13") || strings.Contains(s, "11") {
				t.Errorf("%s names a seq: %q", f.RuleID, s)
			}
		}
	}
}
