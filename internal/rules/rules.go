// Package rules applies the fixed verdict rules to a session. It is pure: no I/O.
package rules

import (
	"fmt"
	"sort"

	"github.com/jacoboi33/telltale/internal/norm"
)

// VerdictLabel is the overall outcome of a session.
type VerdictLabel string

const (
	Verified   VerdictLabel = "VERIFIED"
	NoChanges  VerdictLabel = "NO_CHANGES"
	Unverified VerdictLabel = "UNVERIFIED"
)

// Severity ranks a finding. Only errors change the verdict.
type Severity string

const (
	SeverityError   Severity = "error"
	SeverityWarning Severity = "warning"
	SeverityNote    Severity = "note"
)

// Finding is one rule that fired.
type Finding struct {
	RuleID      string
	Explanation string
	Severity    Severity
	// Evidence lists the seq numbers of the events the finding rests on. EvidenceSteps
	// names the same events by step number (norm.Steps), sorted and without repeats.
	Evidence      []int
	EvidenceSteps []int
}

// Verdict is the result of RunVerdict.
type Verdict struct {
	Label     VerdictLabel
	SessionID string
	Summary   string
	Findings  []Finding
	// Guard is set when the stop guard spoke during the session; see Guard.
	Guard *Guard
}

// RunVerdict applies every rule to the session's events. A session with no
// applied edit is NO_CHANGES; otherwise it is UNVERIFIED if and only if at
// least one error finding exists. Warnings and notes never change the label.
// pairings turn seq numbers into the step numbers the sentences and EvidenceSteps use.
func RunVerdict(sessionID string, events []norm.NormEvent, pairings []norm.Pairing) Verdict {
	return RunVerdictIn(sessionID, "", events, pairings)
}

// RunVerdictIn is RunVerdict for a session whose project directory is known.
// File paths in explanations and the summary are shown relative to project
// when they lie inside it, and as recorded otherwise. Labels, rule IDs and
// evidence do not depend on project.
func RunVerdictIn(sessionID, project string, events []norm.NormEvent, pairings []norm.Pairing) Verdict {
	f := collect(project, events)
	f.steps = norm.Steps(events, pairings)
	v := Verdict{SessionID: sessionID, Findings: []Finding{}}
	add := func(x *Finding) {
		if x != nil {
			v.Findings = append(v.Findings, *x)
		}
	}
	add(noTestRun(f))
	add(editAfterLastTest(f))
	add(testOrderUnknown(f))
	add(lastTestFailed(f))
	add(testResultUnavailable(f))
	v.Findings = append(v.Findings, failedCommandNotRerun(f)...)
	add(cachedTestResult(f))
	add(changeTrackingLimited(events))

	for i := range v.Findings {
		v.Findings[i].EvidenceSteps = f.stepsOf(v.Findings[i].Evidence)
	}

	switch {
	case len(f.edits) == 0:
		v.Label = NoChanges
		v.Summary = "Tell-Tale saw no file change in this session."
	default:
		for _, x := range v.Findings {
			if x.Severity == SeverityError {
				v.Label = Unverified
				v.Summary = x.Explanation
				v.Guard = guardStory(f, events, false)
				if v.Guard != nil {
					v.Summary += fmt.Sprintf(" Tell-Tale said so at step %d; the agent finished anyway.", v.Guard.SpokeAtStep)
				}
				return v
			}
		}
		v.Label = Verified
		v.Summary = verifiedSummary(f)
		if v.Guard = guardStory(f, events, true); v.Guard != nil && v.Guard.AnsweredByStep != nil {
			v.Summary = fmt.Sprintf("Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step %d).", *v.Guard.AnsweredByStep)
		}
	}
	return v
}

// Guard is the story of a session in which `telltale stop-guard` spoke. All numbers are step
// numbers (norm.Steps).
type Guard struct {
	SpokeAtStep int // the first time the guard spoke
	Times       int // how many times it spoke
	ChangeStep  int // the last change made before it first spoke
	// AnsweredByStep is the first passing test run after the guard that covers the last
	// change of the session. nil: the agent finished without one, or the session is UNVERIFIED.
	AnsweredByStep *int
}

// guardStory returns nil when the guard never spoke or the session has no change. A session
// that is not verified is never answered.
func guardStory(f facts, events []norm.NormEvent, mayBeAnswered bool) *Guard {
	var guards []norm.NormEvent
	for _, e := range events {
		if e.Kind == norm.KindGuard {
			guards = append(guards, e)
		}
	}
	if len(guards) == 0 || len(f.edits) == 0 {
		return nil
	}
	sort.SliceStable(guards, func(i, j int) bool { return guards[i].Seq < guards[j].Seq })
	first := guards[0]
	g := &Guard{SpokeAtStep: f.step(first.Seq), Times: len(guards), ChangeStep: f.step(f.lastEdit().Seq)}
	for _, e := range f.edits {
		if e.Seq < first.Seq {
			g.ChangeStep = f.step(e.Seq)
		}
	}
	if !mayBeAnswered {
		return g
	}
	for _, t := range f.tests {
		if t.Seq > first.Seq && t.TestOutcome == norm.Passed && testPos(t) >= changePos(f.lastEdit()) {
			g.AnsweredByStep = intPtr(f.step(t.Seq))
			break
		}
	}
	return g
}

func intPtr(n int) *int { return &n }

// verifiedSummary names the passing test run the verdict rests on: the last
// test run, by the segment of its command that runs the tests.
func verifiedSummary(f facts) string {
	t := f.lastTest()
	seg := ""
	if t.Command != nil {
		seg = norm.TestSegment(*t.Command)
	}
	if seg == "" {
		return fmt.Sprintf("The last change was followed by a passing test run (step %d).", f.step(t.Seq))
	}
	return fmt.Sprintf("The last change was followed by a passing test run: %s (step %d).", seg, f.step(t.Seq))
}
