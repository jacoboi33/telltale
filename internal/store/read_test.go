package store

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
)

func record(t *testing.T, s *Store, p hook.Payload) {
	t.Helper()
	if _, err := s.RecordEvent(p, raw(t, p)); err != nil {
		t.Fatalf("RecordEvent: %v", err)
	}
}

func TestGetEventsAscendingBySeq(t *testing.T) {
	s, _ := openTemp(t)
	in := `{"command":"go test ./..."}`
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/p"})
	record(t, s, hook.Payload{SessionID: "b", HookEventName: "Stop", Cwd: "/q"})
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "PostToolUse", Cwd: "/p",
		ToolName: str("execute_bash"), ToolInput: []byte(in), ToolResponse: str("ok\n\nExit Code: 0")})
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"})

	got, err := s.GetEvents("a")
	if err != nil {
		t.Fatalf("GetEvents: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("got %d events, want 3 (other session excluded)", len(got))
	}
	for i, e := range got {
		if e.Seq != i+1 || e.SessionID != "a" {
			t.Errorf("event %d: seq=%d session=%q", i, e.Seq, e.SessionID)
		}
		if e.ArrivedAt.IsZero() || len(e.RawPayload) == 0 {
			t.Errorf("event %d: arrived_at or raw payload not populated", i)
		}
	}
	e := got[1]
	if e.HookEventName != "PostToolUse" || e.ToolName == nil || *e.ToolName != "execute_bash" ||
		e.ToolInputJSON == nil || *e.ToolInputJSON != in ||
		e.ToolResponse == nil || *e.ToolResponse != "ok\n\nExit Code: 0" {
		t.Errorf("PostToolUse fields not round-tripped: %+v", e)
	}
	if got[0].ToolName != nil || got[0].ToolInputJSON != nil || got[0].ToolResponse != nil {
		t.Errorf("absent fields must read back as nil: %+v", got[0])
	}
}

func TestGetEventsUnknownSession(t *testing.T) {
	s, _ := openTemp(t)
	got, err := s.GetEvents("missing")
	if err != nil {
		t.Fatalf("GetEvents: %v", err)
	}
	if got == nil || len(got) != 0 {
		t.Errorf("got %#v, want empty non-nil slice", got)
	}
}

// stampSession sets when a session was first seen. A test that depends on which session is the
// newest says so with a time of its own instead of waiting for the clock to move.
func stampSession(t *testing.T, s *Store, id string, at time.Time) {
	t.Helper()
	res, err := s.db.Exec(`UPDATE sessions SET first_seen = ? WHERE session_id = ?`, at.UTC().Format(timeLayout), id)
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		t.Fatalf("no session %q to stamp", id)
	}
}

var epoch = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)

func TestGetSessions(t *testing.T) {
	s, _ := openTemp(t)
	empty, err := s.GetSessions()
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty db: got %#v, %v; want empty non-nil slice", empty, err)
	}
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/pa"})
	record(t, s, hook.Payload{SessionID: "b", HookEventName: "SessionStart", Cwd: "/pb"})
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/pa"})
	stampSession(t, s, "a", epoch)
	stampSession(t, s, "b", epoch.Add(time.Hour))

	got, err := s.GetSessions()
	if err != nil {
		t.Fatalf("GetSessions: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("got %d sessions, want 2", len(got))
	}
	if got[0].SessionID != "b" || got[1].SessionID != "a" {
		t.Errorf("order = %s, %s; want newest first (b, a)", got[0].SessionID, got[1].SessionID)
	}
	if got[1].Cwd != "/pa" || got[1].EventCount != 2 || got[0].EventCount != 1 {
		t.Errorf("unexpected rows: %+v", got)
	}
	if got[0].FirstSeen.IsZero() || !got[0].FirstSeen.After(got[1].FirstSeen) {
		t.Errorf("FirstSeen not parsed or not ordered: %v %v", got[0].FirstSeen, got[1].FirstSeen)
	}
}

func TestClaimStopGuard(t *testing.T) {
	s, _ := openTemp(t)
	g, err := s.GetStopGuard("a")
	if err != nil || g != nil {
		t.Fatalf("before claim: got %+v, %v; want nil, nil", g, err)
	}
	claim := func(edit, max int) bool {
		t.Helper()
		won, err := s.ClaimStopGuard("a", edit, max)
		if err != nil {
			t.Fatal(err)
		}
		return won
	}
	if !claim(10, 3) {
		t.Fatal("the first claim must win")
	}
	g, _ = s.GetStopGuard("a")
	if g == nil || g.SessionID != "a" || g.WarnCount != 1 || g.LastWarnedEditSeq != 10 || g.WarnedAt.IsZero() {
		t.Errorf("first claim: %+v", g)
	}
	if claim(10, 3) || claim(9, 3) {
		t.Error("the same or an older edit state must not win again")
	}
	if !claim(20, 3) {
		t.Fatal("a newer edit state must win")
	}
	g, _ = s.GetStopGuard("a")
	if g.WarnCount != 2 || g.LastWarnedEditSeq != 20 {
		t.Errorf("second claim: %+v", g)
	}
	if !claim(30, 3) || claim(40, 3) {
		t.Error("the third claim wins and the fourth is over the limit")
	}
	g, _ = s.GetStopGuard("a")
	if g.WarnCount != 3 || g.LastWarnedEditSeq != 30 {
		t.Errorf("after the limit: %+v", g)
	}
	if other, _ := s.GetStopGuard("b"); other != nil {
		t.Errorf("session b must be untouched: %+v", other)
	}
}

// Stop hooks are separate processes, each with its own handle on the file.
// Of any number that claim the same edit state at once, exactly one wins.
func TestClaimStopGuardOnlyOneConcurrentCallerWins(t *testing.T) {
	_, path := openTemp(t)
	const callers = 12
	var wins atomic.Int32
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < callers; i++ {
		st, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer st.Close()
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			won, err := st.ClaimStopGuard("a", 5, 3)
			if err != nil {
				t.Error(err)
			}
			if won {
				wins.Add(1)
			}
		}()
	}
	close(start)
	wg.Wait()
	if n := wins.Load(); n != 1 {
		t.Fatalf("%d callers won the right to speak, want 1", n)
	}
	st, _ := Open(path)
	defer st.Close()
	if g, _ := st.GetStopGuard("a"); g == nil || g.WarnCount != 1 {
		t.Errorf("stop guard = %+v, want warn_count 1", g)
	}
}

func TestGetSessionStates(t *testing.T) {
	s, _ := openTemp(t)
	none, err := s.GetSessionStates(5)
	if err != nil || none == nil || len(none) != 0 {
		t.Fatalf("empty db: got %#v, %v; want empty non-nil slice", none, err)
	}
	for i, id := range []string{"a", "b", "c"} {
		record(t, s, hook.Payload{SessionID: id, HookEventName: "SessionStart", Cwd: "/p"})
		stampSession(t, s, id, epoch.Add(time.Duration(i)*time.Hour))
	}
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"})
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"})

	got, err := s.GetSessionStates(5)
	if err != nil {
		t.Fatalf("GetSessionStates: %v", err)
	}
	want := []SessionState{{SessionID: "c", Events: 1}, {SessionID: "b", Events: 1}, {SessionID: "a", Events: 3}}
	if len(got) != len(want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("row %d = %+v, want %+v (newest first, same order as GetSessions)", i, got[i], want[i])
		}
	}
	two, err := s.GetSessionStates(2)
	if err != nil || len(two) != 2 || two[0].SessionID != "c" || two[1].SessionID != "b" {
		t.Errorf("limit 2: got %+v, %v; want the two newest", two, err)
	}
}

func TestGetSessionStatesSeesANewEventOfTheSameSession(t *testing.T) {
	s, _ := openTemp(t)
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/p"})
	before, _ := s.GetSessionStates(5)
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"})
	after, _ := s.GetSessionStates(5)
	if before[0].Events != 1 || after[0].Events != 2 {
		t.Errorf("before %+v, after %+v; the count must grow with each event", before, after)
	}
}

// The newest session is the one first seen last, not the one whose row was written last.
func TestSessionsAreNewestByFirstSeenNotByTheOrderOfTheRows(t *testing.T) {
	s, _ := openTemp(t)
	record(t, s, hook.Payload{SessionID: "row-first", HookEventName: "SessionStart", Cwd: "/p"})
	record(t, s, hook.Payload{SessionID: "row-second", HookEventName: "SessionStart", Cwd: "/p"})
	stampSession(t, s, "row-first", epoch.Add(48*time.Hour))
	stampSession(t, s, "row-second", epoch)
	all, err := s.GetSessions()
	if err != nil || len(all) != 2 || all[0].SessionID != "row-first" || all[1].SessionID != "row-second" {
		t.Errorf("GetSessions = %+v, %v; want row-first newest", all, err)
	}
	states, err := s.GetSessionStates(1)
	if err != nil || len(states) != 1 || states[0].SessionID != "row-first" {
		t.Errorf("GetSessionStates(1) = %+v, %v; want row-first", states, err)
	}
}

// Two sessions first seen in the same microsecond keep the order the rows were written in.
func TestSessionsFirstSeenAtTheSameInstantAreNewestByRow(t *testing.T) {
	s, _ := openTemp(t)
	for _, id := range []string{"a", "b", "c"} {
		record(t, s, hook.Payload{SessionID: id, HookEventName: "SessionStart", Cwd: "/p"})
		stampSession(t, s, id, epoch)
	}
	all, err := s.GetSessions()
	if err != nil || len(all) != 3 || all[0].SessionID != "c" || all[2].SessionID != "a" {
		t.Errorf("GetSessions = %+v, %v; want c, b, a", all, err)
	}
	states, err := s.GetSessionStates(2)
	if err != nil || len(states) != 2 || states[0].SessionID != "c" || states[1].SessionID != "b" {
		t.Errorf("GetSessionStates(2) = %+v, %v; want c, b", states, err)
	}
}
