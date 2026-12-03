package store

import (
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

func TestGetSessions(t *testing.T) {
	s, _ := openTemp(t)
	empty, err := s.GetSessions()
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty db: got %#v, %v; want empty non-nil slice", empty, err)
	}
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "SessionStart", Cwd: "/pa"})
	time.Sleep(2 * time.Millisecond)
	record(t, s, hook.Payload{SessionID: "b", HookEventName: "SessionStart", Cwd: "/pb"})
	record(t, s, hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/pa"})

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

func TestStopGuardUpsert(t *testing.T) {
	s, _ := openTemp(t)
	g, err := s.GetStopGuard("a")
	if err != nil || g != nil {
		t.Fatalf("before upsert: got %+v, %v; want nil, nil", g, err)
	}
	if err := s.UpsertStopGuard("a", 10); err != nil {
		t.Fatal(err)
	}
	g, err = s.GetStopGuard("a")
	if err != nil || g == nil {
		t.Fatalf("after first upsert: %+v, %v", g, err)
	}
	if g.SessionID != "a" || g.WarnCount != 1 || g.LastWarnedEditSeq != 10 || g.WarnedAt.IsZero() {
		t.Errorf("first upsert: %+v", g)
	}
	if err := s.UpsertStopGuard("a", 20); err != nil {
		t.Fatal(err)
	}
	g, _ = s.GetStopGuard("a")
	if g.WarnCount != 2 || g.LastWarnedEditSeq != 20 {
		t.Errorf("second upsert: %+v", g)
	}
	other, _ := s.GetStopGuard("b")
	if other != nil {
		t.Errorf("session b must be untouched: %+v", other)
	}
}
