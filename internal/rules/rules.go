// Package rules applies the fixed verdict rules to a session. It is pure: no I/O.
package rules

import (
	"fmt"
	"sort"
	"unicode/utf8"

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
	add(failedCheckNotRerun(f))
	add(cachedTestResult(f))
	add(changeTrackingLimited(events))

	for i := range v.Findings {
		v.Findings[i].EvidenceSteps = f.stepsOf(v.Findings[i].Evidence)
	}
	rank := map[Severity]int{SeverityError: 0, SeverityWarning: 1, SeverityNote: 2}
	sort.SliceStable(v.Findings, func(i, j int) bool { return rank[v.Findings[i].Severity] < rank[v.Findings[j].Severity] })

	switch {
	case len(f.edits) == 0:
		v.Label = NoChanges
		v.Summary = "Tell-Tale saw no file change in this session."
	default:
		for _, x := range v.Findings {
			if x.Severity == SeverityError {
				v.Label = Unverified
				v.Summary = clipSummary(x.Explanation)
				v.Guard = guardStory(f, events, false)
				if v.Guard != nil {
					if s := v.Summary + " " + guardClause(f, events, v.Guard); utf8.RuneCountInString(s) <= MaxSummary {
						v.Summary = s
					}
				}
				return v
			}
		}
		v.Label = Verified
		v.Summary = clipSummary(verifiedSummary(f))
		if v.Guard = guardStory(f, events, true); v.Guard != nil {
			v.Summary = verifiedGuardSummary(f, v.Summary, v.Guard)
		}
	}
	return v
}

// Guard is the story of a session in which `telltale stop-guard` spoke. All numbers are step
// numbers (norm.Steps).
type Guard struct {
	SpokeAtStep   int // the first time the guard spoke
	LastSpokeStep int // the last time it spoke (equal to SpokeAtStep when it spoke once)
	Times         int // how many times it spoke
	ChangeStep    int // the last change made before it first spoke
	// The guard's answer is the first test run after its last message, before the person's next
	// prompt (a later prompt starts a new request). TestedByStep is that run, whatever it
	// showed, and TestResult is what it showed: "passed", "failed" or "unknown". nil and "": no
	// test run answered it.
	TestedByStep *int
	TestResult   string
	// AnsweredByStep is TestedByStep when the session is VERIFIED and the answer passed and
	// covers the last change; else nil. Only then is the session "caught at the door".
	AnsweredByStep *int
	// Ended: a Stop or a session end was recorded after the guard's last message, before the
	// person's next prompt.
	Ended bool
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
	last := guards[len(guards)-1]
	g := &Guard{SpokeAtStep: f.step(first.Seq), LastSpokeStep: f.step(last.Seq), Times: len(guards), ChangeStep: f.step(f.lastEdit().Seq)}
	// What followed the guard's last message counts only until the person's next prompt: after
	// it the session is a new request, and its test runs and its end are not the guard's story.
	until := int(^uint(0) >> 1)
	for _, e := range events {
		if e.Kind == norm.KindPrompt && e.Seq > last.Seq && e.Seq < until {
			until = e.Seq
		}
	}
	for _, t := range f.tests {
		if t.Seq > last.Seq && t.Seq < until {
			g.TestedByStep = intPtr(f.step(t.Seq))
			switch t.TestOutcome {
			case norm.Passed:
				g.TestResult = "passed"
			case norm.Failed:
				g.TestResult = "failed"
			default:
				g.TestResult = "unknown"
			}
			if mayBeAnswered && t.TestOutcome == norm.Passed && testPos(t) >= changePos(f.lastEdit()) {
				g.AnsweredByStep = g.TestedByStep
			}
			break
		}
	}
	for _, e := range events {
		if (e.Kind == norm.KindStop || e.Kind == norm.KindSessionEnd) && e.Seq > last.Seq && e.Seq < until {
			g.Ended = true
		}
	}
	for _, e := range f.edits {
		if e.Seq < first.Seq {
			g.ChangeStep = f.step(e.Seq)
		}
	}
	return g
}

// verifiedGuardSummary is the summary of a VERIFIED session in which the guard spoke. plain is
// the summary without the guard and names the last test run. "Caught at the door" is said only
// when the guard's answer passed (g.AnsweredByStep); if a later run is the last one, it is named.
// When the answer failed, the plain summary gets a second sentence, if it fits.
func verifiedGuardSummary(f facts, plain string, g *Guard) string {
	last := f.step(f.lastTest().Seq)
	if g.AnsweredByStep != nil {
		s := fmt.Sprintf("Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step %d).", *g.AnsweredByStep)
		if *g.AnsweredByStep != last {
			s += fmt.Sprintf(" The last test run was step %d.", last)
		}
		return s
	}
	if g.TestResult == "failed" {
		if s := fmt.Sprintf("%s Tell-Tale spoke at step %d; the tests Kiro ran then failed.", plain, g.LastSpokeStep); utf8.RuneCountInString(s) <= MaxSummary {
			return s
		}
	}
	return plain
}

// guardClause is the sentence that says what followed the guard's message, in the order it
// was recorded (design.md, "Amendments (2026-12-03, a real project)"):
//
//   - a test run followed the guard: "Tell-Tale spoke at step N and Kiro ran the tests (step M): ...",
//     with the result of that run. Nothing is said about finishing.
//   - no test run followed and the code did not change since: "Tell-Tale said so at step N;" and
//     then "the agent finished anyway." when a Stop or session end followed, else
//     "the session has not ended."
//   - no test run followed but the code changed since: "Tell-Tale spoke at step N, before the
//     change at step C;" and the same two endings.
func guardClause(f facts, events []norm.NormEvent, g *Guard) string {
	lastSeq := 0
	for _, e := range events {
		if e.Kind == norm.KindGuard && e.Seq > lastSeq {
			lastSeq = e.Seq
		}
	}
	spoke := func(verb string) string {
		if g.Times == 1 {
			return fmt.Sprintf("Tell-Tale %s at step %d", verb, g.LastSpokeStep)
		}
		return fmt.Sprintf("Tell-Tale %s %d times, last at step %d", verb, g.Times, g.LastSpokeStep)
	}
	if g.TestedByStep != nil {
		result := map[string]string{"passed": "they passed", "failed": "they failed"}[g.TestResult]
		if result == "" {
			result = "the result is not usable"
		}
		return fmt.Sprintf("%s and Kiro ran the tests (step %d): %s.", spoke("spoke"), *g.TestedByStep, result)
	}
	ending := "the session has not ended."
	if g.Ended {
		ending = "the agent finished anyway."
	}
	for _, e := range f.edits {
		if e.Seq > lastSeq {
			return fmt.Sprintf("%s, before the change at step %d; %s", spoke("spoke"), f.step(e.Seq), ending)
		}
	}
	return spoke("said so") + "; " + ending
}

// MaxSummary is the longest verdict summary, in characters.
const MaxSummary = 200

// clipSummary keeps a summary within MaxSummary characters. The sentences are built from
// labels and fit; this is the net for a long file name.
func clipSummary(s string) string {
	if r := []rune(s); len(r) > MaxSummary {
		return string(r[:MaxSummary-1]) + "…"
	}
	return s
}

func intPtr(n int) *int { return &n }

// verifiedSummary names the passing test run the verdict rests on, by its label.
func verifiedSummary(f facts) string {
	t := f.lastTest()
	if t.Command == nil {
		return fmt.Sprintf("The last change was followed by a passing test run (step %d).", f.step(t.Seq))
	}
	return fmt.Sprintf("The last change was followed by a passing test run: %s (step %d).", label(t), f.step(t.Seq))
}
