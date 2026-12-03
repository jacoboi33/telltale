package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
)

func str(s string) *string { return &s }

func openTemp(t *testing.T) (*Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), ".telltale", "telltale.db")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s, path
}

func raw(t *testing.T, p hook.Payload) []byte {
	t.Helper()
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// query opens a second connection to inspect what is on disk.
func query(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestRecordEventSequence(t *testing.T) {
	tests := []struct {
		name    string
		events  []hook.Payload
		wantSeq []int
	}{
		{"first event is seq 1", []hook.Payload{{SessionID: "a", HookEventName: "Stop", Cwd: "/p"}}, []int{1}},
		{"second event same session is seq 2", []hook.Payload{
			{SessionID: "a", HookEventName: "SessionStart", Cwd: "/p"},
			{SessionID: "a", HookEventName: "Stop", Cwd: "/p"},
		}, []int{1, 2}},
		{"different sessions each start at 1", []hook.Payload{
			{SessionID: "a", HookEventName: "Stop", Cwd: "/p"},
			{SessionID: "b", HookEventName: "Stop", Cwd: "/p"},
			{SessionID: "a", HookEventName: "Stop", Cwd: "/p"},
		}, []int{1, 1, 2}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s, _ := openTemp(t)
			for i, p := range tt.events {
				seq, err := s.RecordEvent(p, raw(t, p))
				if err != nil {
					t.Fatalf("RecordEvent %d: %v", i, err)
				}
				if seq != tt.wantSeq[i] {
					t.Errorf("event %d: seq = %d, want %d", i, seq, tt.wantSeq[i])
				}
			}
		})
	}
}

func TestRecordEventStoresFields(t *testing.T) {
	s, path := openTemp(t)
	p := hook.Payload{
		SessionID: "a", HookEventName: "PostToolUse", Cwd: "/proj",
		ToolName:     str("execute_bash"),
		ToolInput:    json.RawMessage(`{"command":"go test ./..."}`),
		ToolResponse: str("ok\n\nExit Code: 0"),
	}
	// Raw bytes deliberately differ from a re-marshal: odd spacing must survive.
	rawBytes := []byte(`{ "session_id":"a",  "hook_event_name":"PostToolUse", "extra": 1 }`)
	before := time.Now().UTC().Add(-time.Second)
	if _, err := s.RecordEvent(p, rawBytes); err != nil {
		t.Fatal(err)
	}
	db := query(t, path)

	var (
		arrived, name, cwd string
		tool, input, resp  sql.NullString
		gotRaw             []byte
	)
	err := db.QueryRow(`SELECT e.arrived_at, e.hook_event_name, e.tool_name, e.tool_input_json,
		e.tool_response, e.raw_payload, s.cwd
		FROM events e JOIN sessions s USING(session_id)`).
		Scan(&arrived, &name, &tool, &input, &resp, &gotRaw, &cwd)
	if err != nil {
		t.Fatal(err)
	}
	at, err := time.Parse("2006-01-02T15:04:05.000000Z", arrived)
	if err != nil {
		t.Fatalf("arrived_at %q is not UTC microsecond ISO 8601: %v", arrived, err)
	}
	if at.IsZero() || at.Before(before) || at.After(time.Now().Add(time.Second)) {
		t.Errorf("arrived_at %v not near now", at)
	}
	if !bytes.Equal(gotRaw, rawBytes) {
		t.Errorf("raw_payload = %q, want verbatim %q", gotRaw, rawBytes)
	}
	if name != "PostToolUse" || cwd != "/proj" || tool.String != "execute_bash" ||
		input.String != `{"command":"go test ./..."}` || resp.String != "ok\n\nExit Code: 0" {
		t.Errorf("unexpected columns: %q %q %v %v %v", name, cwd, tool, input, resp)
	}
}

func TestRecordEventAbsentFieldsAreNull(t *testing.T) {
	s, path := openTemp(t)
	p := hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"}
	if _, err := s.RecordEvent(p, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	// JSON null for tool_input also means "not sent".
	p.ToolInput = json.RawMessage(`null`)
	if _, err := s.RecordEvent(p, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	rows, err := query(t, path).Query(`SELECT tool_name, tool_input_json, tool_response FROM events`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var a, b, c sql.NullString
		if err := rows.Scan(&a, &b, &c); err != nil {
			t.Fatal(err)
		}
		if a.Valid || b.Valid || c.Valid {
			t.Errorf("row %d: absent fields not NULL: %v %v %v", n, a, b, c)
		}
		n++
	}
	if n != 2 {
		t.Errorf("rows = %d, want 2", n)
	}
}

func TestRecordEmptyStringResponseStaysEmpty(t *testing.T) {
	s, path := openTemp(t)
	p := hook.Payload{SessionID: "a", HookEventName: "PostToolUse", Cwd: "/p", ToolResponse: str("")}
	if _, err := s.RecordEvent(p, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	var r sql.NullString
	if err := query(t, path).QueryRow(`SELECT tool_response FROM events`).Scan(&r); err != nil {
		t.Fatal(err)
	}
	if !r.Valid || r.String != "" {
		t.Errorf("tool_response = %v, want valid empty string", r)
	}
}

func TestRecordReject(t *testing.T) {
	tests := []struct {
		name string
		raw  []byte
		msg  string
	}{
		{"empty input", []byte{}, "empty input"},
		{"garbage", []byte{0xff, 0x00, '{'}, "invalid character"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s, path := openTemp(t)
			if err := s.RecordReject(tt.raw, tt.msg); err != nil {
				t.Fatal(err)
			}
			db := query(t, path)
			var (
				at, msg string
				gotRaw  []byte
			)
			if err := db.QueryRow(`SELECT received_at, raw_input, error FROM rejects`).Scan(&at, &gotRaw, &msg); err != nil {
				t.Fatal(err)
			}
			if _, err := time.Parse("2006-01-02T15:04:05.000000Z", at); err != nil {
				t.Errorf("received_at %q: %v", at, err)
			}
			if !bytes.Equal(gotRaw, tt.raw) || msg != tt.msg {
				t.Errorf("got raw=%q msg=%q, want raw=%q msg=%q", gotRaw, msg, tt.raw, tt.msg)
			}
			var n int
			if err := db.QueryRow(`SELECT COUNT(*) FROM events`).Scan(&n); err != nil || n != 0 {
				t.Errorf("events count = %d, err %v; want 0", n, err)
			}
		})
	}
}

func TestOpenCreatesDirectory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "deep", ".telltale", "telltale.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := os.Stat(path); err != nil {
		t.Errorf("db file not created: %v", err)
	}
}

func TestOpenIsIdempotentAndKeepsData(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".telltale", "telltale.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	p := hook.Payload{SessionID: "a", HookEventName: "Stop", Cwd: "/p"}
	if _, err := s.RecordEvent(p, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	s.Close()

	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	seq, err := s.RecordEvent(p, []byte(`{}`))
	if err != nil || seq != 2 {
		t.Errorf("after reopen seq = %d, err %v; want 2", seq, err)
	}
	var n int
	if err := query(t, path).QueryRow(`SELECT COUNT(*) FROM schema_version`).Scan(&n); err != nil || n != 1 {
		t.Errorf("schema_version rows = %d, err %v; want exactly 1", n, err)
	}
}

func TestOpenFailsWhenPathIsUnusable(t *testing.T) {
	file := filepath.Join(t.TempDir(), "afile")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if s, err := Open(filepath.Join(file, "telltale.db")); err == nil {
		s.Close()
		t.Error("Open succeeded under a regular file, want error")
	}
}

func TestOpenCreatesPrivateDirectoryAndFiles(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	dir := filepath.Join(t.TempDir(), ".telltale")
	path := filepath.Join(dir, "telltale.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.RecordEvent(hook.Payload{SessionID: "a", HookEventName: "Stop"}, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	check := func(p string, want os.FileMode) {
		t.Helper()
		fi, err := os.Stat(p)
		if err != nil {
			t.Errorf("%s: %v", p, err)
			return
		}
		if got := fi.Mode().Perm(); got != want {
			t.Errorf("%s mode = %o, want %o", filepath.Base(p), got, want)
		}
	}
	check(dir, 0o700)
	check(path, 0o600)
	for _, side := range []string{"-wal", "-shm"} {
		if _, err := os.Stat(path + side); err == nil {
			check(path+side, 0o600)
		}
	}
}

// A database an older version created with the default mode is made private on the next open.
func TestOpenTightensAnExistingDatabase(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	path := filepath.Join(t.TempDir(), "telltale.db")
	if err := os.WriteFile(path, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if fi, _ := os.Stat(path); fi.Mode().Perm() != 0o600 {
		t.Errorf("mode = %o, want 600", fi.Mode().Perm())
	}
}
