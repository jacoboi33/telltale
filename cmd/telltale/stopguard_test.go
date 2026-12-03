package main

import (
	"strings"
	"testing"
)

type session struct {
	t         *testing.T
	root, sid string
}

func newSession(t *testing.T) *session { return &session{t, t.TempDir(), "s1"} }

func (s *session) record(payload string) {
	s.t.Helper()
	if code, _, _ := send(s.t, "record", s.root, payload); code != 0 {
		s.t.Fatalf("record exit %d", code)
	}
}

func (s *session) edit() {
	s.record(post(s.t, s.sid, s.root, "str_replace", map[string]any{"path": "a.go", "oldStr": "a", "newStr": "b"}, "Replaced text in a.go"))
}

func (s *session) test(response string) {
	s.record(post(s.t, s.sid, s.root, "execute_bash", map[string]any{"command": "go test ./..."}, response))
}

func (s *session) stop() (int, string, string) {
	return send(s.t, "stop-guard", s.root, event(s.t, s.sid, s.root, "Stop", nil))
}

func (s *session) warnCount() int {
	g, err := openStore(s.t, s.root).GetStopGuard(s.sid)
	if err != nil {
		s.t.Fatal(err)
	}
	if g == nil {
		return 0
	}
	return g.WarnCount
}

func (s *session) expectSilent() {
	s.t.Helper()
	if code, out, errs := s.stop(); code != 0 || out != "" || errs != "" {
		s.t.Fatalf("want silent exit 0, got code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func (s *session) expectWarning() {
	s.t.Helper()
	code, out, errs := s.stop()
	if code != 1 || out != "" || !strings.HasPrefix(errs, "telltale: ") || !strings.Contains(errs, "Run the tests") {
		s.t.Fatalf("want warning exit 1, got code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func TestStopGuardWarnsOnUnverifiedSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.expectWarning()
	g, err := openStore(t, s.root).GetStopGuard(s.sid)
	if err != nil || g == nil || g.WarnCount != 1 || g.LastWarnedEditSeq != 1 {
		t.Fatalf("stop guard = %+v, err = %v", g, err)
	}
}

func TestStopGuardRecordsTheStopEvent(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.stop()
	events, err := openStore(t, s.root).GetEvents(s.sid)
	if err != nil || len(events) != 2 || events[1].HookEventName != "Stop" || events[1].Seq != 2 {
		t.Fatalf("events = %+v, err = %v", events, err)
	}
}

func TestStopGuardDoesNotWarnTwiceForSameEditState(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.expectWarning()
	s.expectSilent()
	if n := s.warnCount(); n != 1 {
		t.Errorf("WarnCount = %d, want 1", n)
	}
}

func TestStopGuardWarnsAgainAfterNewEdit(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.expectWarning()
	s.edit()
	s.expectWarning()
	if n := s.warnCount(); n != 2 {
		t.Errorf("WarnCount = %d, want 2", n)
	}
}

func TestStopGuardWarnsAtMostThreeTimes(t *testing.T) {
	s := newSession(t)
	for i := 1; i <= 3; i++ {
		s.edit()
		s.expectWarning()
	}
	s.edit()
	s.expectSilent()
	if n := s.warnCount(); n != 3 {
		t.Errorf("WarnCount = %d, want 3", n)
	}
}

func TestStopGuardSilentWithoutEvents(t *testing.T) {
	s := newSession(t)
	// Only the Stop event itself exists: no edit, so NO_CHANGES.
	s.expectSilent()
	if n := s.warnCount(); n != 0 {
		t.Errorf("WarnCount = %d, want 0", n)
	}
}

func TestStopGuardSilentOnVerifiedSession(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok  \tmathx\t0.1s\n\nExit Code: 0")
	s.expectSilent()
	if n := s.warnCount(); n != 0 {
		t.Errorf("WarnCount = %d, want 0", n)
	}
}

func TestStopGuardWarnsWhenLastTestFailed(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("FAIL\n\nExit Code: 1")
	s.expectWarning()
}

func TestStopGuardBadInputExitsZero(t *testing.T) {
	root := t.TempDir()
	for _, in := range []string{"", "not json"} {
		if code, out, errs := send(t, "stop-guard", root, in); code != 0 || out != "" || errs != "" {
			t.Errorf("input %q: code=%d stdout=%q stderr=%q", in, code, out, errs)
		}
	}
	if n, _, _ := rejectCount(t, root); n != 2 {
		t.Errorf("rejects = %d, want 2", n)
	}
}
