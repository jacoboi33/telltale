package main

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
)

func verdictJSON(t *testing.T, s *session) export.Verdict {
	t.Helper()
	_, out, _ := verdictCmd(t, s.root, "--session", s.sid, "--json")
	var v export.Verdict
	if err := json.Unmarshal([]byte(out), &v); err != nil {
		t.Fatalf("verdict --json: %v\n%s", err, out)
	}
	return v
}

// edit (step 1), Stop (2), the guard speaks (3), the agent runs the tests (4).
func TestCaughtSessionIsAnsweredByTheTestRun(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.expectWarning()
	s.test("ok\n\nExit Code: 0")
	v := verdictJSON(t, s)
	if v.VerdictLabel != "VERIFIED" || v.Guard == nil {
		t.Fatalf("verdict %s, guard %+v", v.VerdictLabel, v.Guard)
	}
	g := v.Guard
	if g.SpokeAtStep != 3 || g.Times != 1 || g.ChangeStep != 1 || g.AnsweredByStep == nil || *g.AnsweredByStep != 4 {
		t.Errorf("guard = %+v (answered_by %v), want spoke 3, times 1, change 1, answered 4", g, g.AnsweredByStep)
	}
	want := "Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 4)."
	if v.Summary != want {
		t.Errorf("summary = %q", v.Summary)
	}
}

func TestCaughtSessionThatFinishedAnyway(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.expectWarning()
	s.expectSilent() // the guard blocks the same change once
	v := verdictJSON(t, s)
	if v.VerdictLabel != "UNVERIFIED" || v.Guard == nil || v.Guard.AnsweredByStep != nil || v.Guard.SpokeAtStep != 3 {
		t.Fatalf("verdict %s, guard %+v", v.VerdictLabel, v.Guard)
	}
	if !strings.HasSuffix(v.Summary, " Tell-Tale said so at step 3; the agent finished anyway.") || !strings.HasPrefix(v.Summary, "a.go was edited and no test command was run") {
		t.Errorf("summary = %q", v.Summary)
	}
}

func TestSessionWithoutGuardEventHasNullGuard(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	_, out, _ := verdictCmd(t, s.root, "--session", s.sid, "--json")
	if !strings.Contains(out, `"guard": null`) {
		t.Errorf("verdict --json = %s", out)
	}
}

// A second warning must not tell the agent that "the agent finished anyway": the message
// is the finding's sentence, which does not change when the guard has spoken before.
func TestStopGuardMessageIgnoresEarlierGuardEvents(t *testing.T) {
	s := newSession(t)
	s.edit()
	_, _, first := s.stop()
	s.edit()
	_, _, second := s.stop()
	if strings.Contains(second, "finished anyway") || strings.Contains(second, "Tell-Tale said so") {
		t.Fatalf("first %q, second %q", first, second)
	}
	if !strings.HasPrefix(second, "telltale: a.go was edited and no test command was run") || !strings.HasSuffix(second, "Run the tests before you finish.\n") {
		t.Errorf("second = %q", second)
	}
}

// The order of a real session, with invented names: a command-free change at step 19, Stop (20),
// the guard speaks (21), the agent runs the tests (22) and they fail with exit code 0.
// The summary must not say that Tell-Tale spoke about a failed test, or that the agent finished.
func TestGuardSpokeThenTestsFailedIsNotAHappyEndingNorAFinish(t *testing.T) {
	s := newSession(t)
	for i := 0; i < 18; i++ {
		s.record(post(t, s.sid, s.root, "read_file", map[string]any{"path": "web/page.html"}, "<file>x</file>"))
	}
	s.record(post(t, s.sid, s.root, "str_replace", map[string]any{"path": "web/theme.css", "oldStr": "a", "newStr": "b"}, "Replaced text in web/theme.css"))
	s.expectWarning() // Stop (20), guard (21)
	s.test("--- FAIL: TestRound (0.00s)\nFAIL\n\nExit Code: 0")

	v := verdictJSON(t, s)
	if v.VerdictLabel != "UNVERIFIED" || v.Guard == nil {
		t.Fatalf("verdict %s, guard %+v", v.VerdictLabel, v.Guard)
	}
	want := "The last test run (step 22: go test ./...) failed: its output shows failing tests, although the command's exit code was 0. Tell-Tale spoke at step 21 and Kiro ran the tests (step 22): they failed."
	if v.Summary != want {
		t.Errorf("summary\n got %q\nwant %q", v.Summary, want)
	}
	for _, bad := range []string{"said so", "finished anyway"} {
		if strings.Contains(v.Summary, bad) {
			t.Errorf("summary claims %q: %s", bad, v.Summary)
		}
	}
	g := v.Guard
	if g.SpokeAtStep != 21 || g.ChangeStep != 19 || g.AnsweredByStep != nil || g.TestedByStep == nil || *g.TestedByStep != 22 || g.TestResult == nil || *g.TestResult != "failed" || g.Ended {
		t.Errorf("guard block = %+v", g)
	}

	// The same text is in the plain output of `telltale verdict`.
	_, out, _ := verdictCmd(t, s.root, "--session", s.sid)
	if !strings.Contains(out, "Tell-Tale spoke at step 21 and Kiro ran the tests (step 22): they failed.") {
		t.Errorf("verdict output = %s", out)
	}

	// The agent then stops with the failure standing: now it has finished, and the guard
	// stays silent (same state of the code), but the sentence about the guard does not change.
	s.expectSilent()
	v = verdictJSON(t, s)
	if v.Summary != want || v.Guard.Ended != true {
		t.Errorf("after the Stop: ended=%v summary %q", v.Guard.Ended, v.Summary)
	}
}

// Before the tests run, the session has not ended and the sentence says so.
func TestGuardSpokeAndNothingElseYetSaysSessionHasNotEnded(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.expectWarning()
	v := verdictJSON(t, s)
	if !strings.HasSuffix(v.Summary, " Tell-Tale said so at step 3; the session has not ended.") {
		t.Errorf("summary = %q", v.Summary)
	}
}

// The order of a cold run, with invented names: a change (step 9), Stop (10), the guard speaks
// (11), two test runs that fail (12, 13), the session ends (14), the person asks again in the same
// session (15), and later a run passes (22), two fail (23, 25) and the last one passes (26).
// The guard was answered by step 12, which failed: it was not "caught at the door", and the
// summary names the last test run, step 26.
func TestGuardAnsweredByAFailingRunIsNotCaughtAtTheDoor(t *testing.T) {
	s := newSession(t)
	read := func(n int) {
		for i := 0; i < n; i++ {
			s.record(post(t, s.sid, s.root, "read_file", map[string]any{"path": "web/page.html"}, "<file>x</file>"))
		}
	}
	fail := "--- FAIL: TestRound (0.00s)\nFAIL\n\nExit Code: 1"
	pass := "ok  \tweb\t0.01s\n\nExit Code: 0"
	read(8)
	s.edit()                                                                                               // 9
	s.expectWarning()                                                                                      // Stop 10, guard 11
	s.test(fail)                                                                                           // 12
	s.test(fail)                                                                                           // 13
	s.record(event(t, s.sid, s.root, "SessionEnd", map[string]any{"reason": "exit"}))                      // 14
	s.record(event(t, s.sid, s.root, "UserPromptSubmit", map[string]any{"prompt": "run the tests again"})) // 15
	read(6)                                                                                                // 16-21
	s.test(pass)                                                                                           // 22
	s.test(fail)                                                                                           // 23
	read(1)                                                                                                // 24
	s.test(fail)                                                                                           // 25
	s.test(pass)                                                                                           // 26
	read(1)                                                                                                // 27
	s.expectSilent()                                                                                       // Stop 28
	s.record(event(t, s.sid, s.root, "SessionEnd", map[string]any{"reason": "exit"}))                      // 29

	v := verdictJSON(t, s)
	if v.VerdictLabel != "VERIFIED" || v.Guard == nil {
		t.Fatalf("verdict %s, guard %+v", v.VerdictLabel, v.Guard)
	}
	g := v.Guard
	if g.SpokeAtStep != 11 || g.ChangeStep != 9 || g.AnsweredByStep != nil || g.TestedByStep == nil || *g.TestedByStep != 12 || g.TestResult == nil || *g.TestResult != "failed" || !g.Ended {
		t.Errorf("guard block = %+v", g)
	}
	want := "The last change was followed by a passing test run: go test ./... (step 26). Tell-Tale spoke at step 11; the tests Kiro ran then failed."
	if v.Summary != want {
		t.Errorf("summary\n got %q\nwant %q", v.Summary, want)
	}
	if strings.Contains(v.Summary, "tried to finish") || strings.Contains(v.Summary, "step 22") {
		t.Errorf("summary gives the guard credit it did not earn: %q", v.Summary)
	}
	_, out, _ := verdictCmd(t, s.root, "--session", s.sid)
	if !strings.Contains(out, want) {
		t.Errorf("verdict output = %s", out)
	}
}
