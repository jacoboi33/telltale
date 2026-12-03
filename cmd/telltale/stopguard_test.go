package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/hook"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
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
	// edit, Stop, and the TelltaleGuard event the warning leaves (task 15).
	if err != nil || len(events) != 3 || events[1].HookEventName != "Stop" || events[1].Seq != 2 || events[2].HookEventName != "TelltaleGuard" {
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

func (s *session) events() []store.Event {
	s.t.Helper()
	evs, err := openStore(s.t, s.root).GetEvents(s.sid)
	if err != nil {
		s.t.Fatal(err)
	}
	return evs
}

func TestStopGuardWarningLeavesATraceEvent(t *testing.T) {
	s := newSession(t)
	s.edit()
	before := len(s.events())
	code, _, errs := s.stop() // records Stop (+1) and the guard event (+1)
	if code != 1 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	evs := s.events()
	if len(evs) != before+2 {
		t.Fatalf("events: %d before, %d after a warned Stop; want +2 (Stop and guard)", before, len(evs))
	}
	stop, g := evs[len(evs)-2], evs[len(evs)-1]
	if stop.HookEventName != "Stop" || g.HookEventName != "TelltaleGuard" || g.Seq != stop.Seq+1 {
		t.Fatalf("last two events = %s seq %d, %s seq %d", stop.HookEventName, stop.Seq, g.HookEventName, g.Seq)
	}
	var p struct {
		HookEventName string   `json:"hook_event_name"`
		SessionID     string   `json:"session_id"`
		Cwd           string   `json:"cwd"`
		Message       *string  `json:"message"`
		Findings      []string `json:"findings"`
		Verdict       string   `json:"verdict"`
	}
	if err := json.Unmarshal(g.RawPayload, &p); err != nil {
		t.Fatalf("guard payload is not JSON: %v", err)
	}
	if p.HookEventName != "TelltaleGuard" || p.SessionID != s.sid || p.Cwd != s.root || p.Verdict != "UNVERIFIED" {
		t.Errorf("payload = %+v", p)
	}
	if p.Message == nil || *p.Message != strings.TrimSuffix(errs, "\n") {
		t.Errorf("message = %v, stderr = %q", p.Message, errs)
	}
	if len(p.Findings) != 1 || p.Findings[0] != "NO_TEST_RUN" {
		t.Errorf("findings = %v, want [NO_TEST_RUN]", p.Findings)
	}
}

func TestStopGuardSilentStopRecordsOnlyTheStopEvent(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.test("ok\n\nExit Code: 0")
	before := len(s.events())
	s.expectSilent()
	evs := s.events()
	if len(evs) != before+1 || evs[len(evs)-1].HookEventName != "Stop" {
		t.Fatalf("events after silent stop: %d (was %d), last %s", len(evs), before, evs[len(evs)-1].HookEventName)
	}
}

// The guard event adds the story (the verdict's Guard and the end of its summary), and nothing
// else: the label and the findings stay.
func TestGuardEventDoesNotChangeTheVerdict(t *testing.T) {
	s := newSession(t)
	s.edit()
	s.record(event(t, s.sid, s.root, "Stop", nil)) // a Stop recorded by `record` warns no one
	pre, err := loadSession(s.root, s.sid)
	if err != nil {
		t.Fatal(err)
	}
	s.record(event(t, s.sid, s.root, "TelltaleGuard", map[string]any{"message": "m", "findings": []string{"NO_TEST_RUN"}, "verdict": "UNVERIFIED"}))
	post, err := loadSession(s.root, s.sid)
	if err != nil {
		t.Fatal(err)
	}
	if pre.verdict.Label != post.verdict.Label || !reflect.DeepEqual(pre.verdict.Findings, post.verdict.Findings) || !reflect.DeepEqual(pre.pairings, post.pairings) {
		t.Fatalf("verdict changed:\nbefore %+v\nafter  %+v", pre.verdict, post.verdict)
	}
	if len(post.events) != len(pre.events)+1 {
		t.Fatalf("events %d -> %d", len(pre.events), len(post.events))
	}
}

func TestRecordGuardEventReportsAWriteFailure(t *testing.T) {
	s := newSession(t)
	st := openStore(t, s.root)
	st.Close()
	w := &guardWarning{Message: "telltale: x", Findings: []string{"NO_TEST_RUN"}}
	p := hook.Payload{SessionID: s.sid, HookEventName: "Stop", Cwd: s.root}
	if err := recordGuardEvent(st, p, w, nil); err == nil {
		t.Fatal("expected an error from a closed store")
	}
}

func TestStopGuardMessageShowsPathRelativeToTheProject(t *testing.T) {
	s := newSession(t)
	abs := s.root + "/mathx/median.go"
	s.record(post(t, s.sid, s.root, "str_replace", map[string]any{"path": abs, "oldStr": "a", "newStr": "b"}, "Replaced text in "+abs))
	_, _, errs := s.stop()
	want := "telltale: mathx/median.go was edited and no test command was run, so nothing shows the change works. Run the tests before you finish.\n"
	if errs != want {
		t.Fatalf("stderr = %q, want %q", errs, want)
	}
}

func TestStopGuardMessageKeepsAbsolutePathOutsideTheProject(t *testing.T) {
	s := newSession(t)
	s.record(post(t, s.sid, s.root, "str_replace", map[string]any{"path": "/elsewhere/x.go", "oldStr": "a", "newStr": "b"}, "Replaced text in /elsewhere/x.go"))
	_, _, errs := s.stop()
	if !strings.HasPrefix(errs, "telltale: /elsewhere/x.go was edited") {
		t.Fatalf("stderr = %q", errs)
	}
}

// Two Stop hooks for one session at the same moment must not both speak.
func TestStopGuardConcurrentStopsSpeakOnce(t *testing.T) {
	s := newSession(t)
	s.edit()
	const stops = 8
	codes := make(chan int, stops)
	payload := event(t, s.sid, s.root, "Stop", nil)
	start := make(chan struct{})
	for i := 0; i < stops; i++ {
		go func() {
			<-start
			var errb bytes.Buffer
			codes <- runStopGuard(strings.NewReader(payload), &errb, s.root)
		}()
	}
	close(start)
	spoke := 0
	for i := 0; i < stops; i++ {
		if <-codes == 1 {
			spoke++
		}
	}
	if spoke != 1 {
		t.Fatalf("%d concurrent Stop hooks spoke, want 1", spoke)
	}
	if n := s.warnCount(); n != 1 {
		t.Errorf("WarnCount = %d, want 1", n)
	}
}

func TestGuardMessageFallsBackToTheSummary(t *testing.T) {
	v := rules.Verdict{Label: rules.Unverified, Summary: "Changes were never tested."}
	msg, ids := guardMessage(v)
	if msg != "telltale: Changes were never tested. Run the tests before you finish." || len(ids) != 0 {
		t.Errorf("message = %q, ids = %v", msg, ids)
	}
	v.Findings = []rules.Finding{
		{RuleID: "NOTE", Severity: rules.SeverityNote, Explanation: "A note."},
		{RuleID: "E1", Severity: rules.SeverityError, Explanation: "First error."},
		{RuleID: "E2", Severity: rules.SeverityError, Explanation: "Second error."},
	}
	msg, ids = guardMessage(v)
	if msg != "telltale: First error. Run the tests before you finish." || strings.Join(ids, ",") != "E1,E2" {
		t.Errorf("message = %q, ids = %v", msg, ids)
	}
	if strings.Contains(msg, "  ") {
		t.Errorf("message has a double space: %q", msg)
	}
}

// A database failure must end the loop: exit 0 with a note, every time, so the
// agent is never sent round again by a guard that cannot remember it spoke.
func TestStopGuardFailsOpenOnDatabaseError(t *testing.T) {
	t.Run("the database cannot be opened", func(t *testing.T) {
		s := newSession(t)
		if err := os.MkdirAll(dbPath(s.root), 0o755); err != nil { // a directory where the file belongs
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			code, out, errs := s.stop()
			if code != 0 || out != "" || !strings.HasPrefix(errs, "telltale: ") {
				t.Fatalf("run %d: code=%d stdout=%q stderr=%q", i, code, out, errs)
			}
		}
	})
	t.Run("the guard's own table cannot be written", func(t *testing.T) {
		s := newSession(t)
		s.edit()
		db, err := sql.Open("sqlite", dbPath(s.root))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		if _, err := db.Exec(`CREATE TRIGGER no_guard BEFORE INSERT ON stop_guards BEGIN SELECT RAISE(ABORT, 'disk full'); END`); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			code, out, errs := s.stop()
			if code != 0 || out != "" || !strings.Contains(errs, "disk full") {
				t.Fatalf("run %d: code=%d stdout=%q stderr=%q", i, code, out, errs)
			}
		}
	})
}
