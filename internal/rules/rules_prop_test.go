package rules

import (
	"testing"

	"github.com/jacoboi33/telltale/internal/norm"
	"pgregory.net/rapid"
)

// genSession draws a random session built from edits, tests, other commands.
func genSession(t *rapid.T) []norm.NormEvent {
	n := rapid.IntRange(0, 15).Draw(t, "n")
	evs := make([]norm.NormEvent, 0, n)
	for i := 1; i <= n; i++ {
		switch rapid.IntRange(0, 8).Draw(t, "kind") {
		case 0:
			evs = append(evs, edit(i))
		case 1:
			evs = append(evs, cancelledEdit(i))
		case 2:
			evs = append(evs, passTest(i))
		case 3:
			evs = append(evs, failTest(i))
		case 4:
			evs = append(evs, bash(i, "go test ./...", "(cached)\n\nExit Code: 0"))
		case 5:
			evs = append(evs, bash(i, "go test ./...", "running in background"))
		case 6:
			evs = append(evs, bash(i, "make lint", "x\n\nExit Code: 2"))
		case 7:
			evs = append(evs, bash(i, "make lint", "ok\n\nExit Code: 0"))
		default:
			// A PreToolUse test run is not a result and must be ignored.
			e := edit(i)
			e.HookEventName = "PreToolUse"
			e.Applied = false
			evs = append(evs, e)
		}
	}
	return evs
}

type oracle struct {
	edits, tests    []norm.NormEvent
	maxEdit         int
	lastTest        *norm.NormEvent
	hasErrorFinding bool
}

func newOracle(evs []norm.NormEvent) oracle {
	var o oracle
	for _, e := range evs {
		if e.Applied {
			o.edits = append(o.edits, e)
			o.maxEdit = max(o.maxEdit, e.Seq)
		}
		if e.HookEventName == "PostToolUse" && e.IsTestRun {
			o.tests = append(o.tests, e)
			if o.lastTest == nil || e.Seq > o.lastTest.Seq {
				c := e
				o.lastTest = &c
			}
		}
	}
	return o
}

func hasError(v Verdict) bool {
	for _, f := range v.Findings {
		if f.Severity == SeverityError {
			return true
		}
	}
	return false
}

// P5: VERIFIED iff edits exist, no error findings, last test exit 0 after every edit.
func TestPropVerifiedIff(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		evs := genSession(t)
		o := newOracle(evs)
		v := RunVerdict("s", evs, nil)
		want := len(o.edits) > 0 && !hasError(v) && o.lastTest != nil &&
			o.lastTest.ExitCode != nil && *o.lastTest.ExitCode == 0 && o.lastTest.Seq > o.maxEdit
		if (v.Label == Verified) != want {
			t.Fatalf("label %s, want verified=%v, findings %v", v.Label, want, ruleIDs(v))
		}
	})
}

// P6: NO_CHANGES iff no applied edits.
func TestPropNoChangesIff(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		evs := genSession(t)
		v := RunVerdict("s", evs, nil)
		if (v.Label == NoChanges) != (len(newOracle(evs).edits) == 0) {
			t.Fatalf("label %s with %d edits", v.Label, len(newOracle(evs).edits))
		}
	})
}

// P9: NO_TEST_RUN fires iff an applied edit exists and no test-run PostToolUse exists.
func TestPropNoTestRunIff(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		evs := genSession(t)
		o := newOracle(evs)
		v := RunVerdict("s", evs, nil)
		want := len(o.edits) > 0 && len(o.tests) == 0
		if (find(v, "NO_TEST_RUN") != nil) != want {
			t.Fatalf("NO_TEST_RUN fired=%v, want %v", find(v, "NO_TEST_RUN") != nil, want)
		}
	})
}

// P11: UNVERIFIED iff at least one error finding.
func TestPropUnverifiedIffError(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		evs := genSession(t)
		v := RunVerdict("s", evs, nil)
		if (v.Label == Unverified) != hasError(v) {
			t.Fatalf("label %s, findings %v", v.Label, ruleIDs(v))
		}
		if v.Summary == "" {
			t.Fatal("empty summary")
		}
	})
}
