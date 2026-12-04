package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/store"

	// The same driver the store uses, to set what a test needs the clock to have said.
	_ "modernc.org/sqlite"
)

// send runs one subcommand with payload on stdin and returns its exit code,
// stdout and stderr. cwd is the process working directory fallback.
func send(t *testing.T, cmd, cwd, payload string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	var code int
	switch cmd {
	case "record":
		code = runRecord(strings.NewReader(payload), &errb, cwd)
	case "stop-guard":
		code = runStopGuard(strings.NewReader(payload), &errb, cwd)
	default:
		t.Fatalf("unknown command %q", cmd)
	}
	return code, out.String(), errb.String()
}

func event(t *testing.T, sid, cwd, name string, extra map[string]any) string {
	t.Helper()
	m := map[string]any{"session_id": sid, "hook_event_name": name, "cwd": cwd}
	for k, v := range extra {
		m[k] = v
	}
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func post(t *testing.T, sid, cwd, tool string, input map[string]any, response string) string {
	return event(t, sid, cwd, "PostToolUse", map[string]any{"tool_name": tool, "tool_input": input, "tool_response": response})
}

func openStore(t *testing.T, root string) *store.Store {
	t.Helper()
	st, err := store.Open(dbPath(root))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

// jsonValue decodes a JSON literal, for building payload members.
func jsonValue(t *testing.T, s string) any {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// quietHandler is newOpenHandler for a test that does not read the server's log.
func quietHandler(projectDir, selected string) http.Handler {
	return newOpenHandler(projectDir, selected, io.Discard)
}

// firstSeenLayout is how the store writes a time.
const firstSeenLayout = "2006-01-02T15:04:05.000000Z"

// stampFirstSeen sets when a session was first seen. A test that depends on which session is the
// newest says so with a time of its own, instead of waiting for the clock to move.
func stampFirstSeen(t *testing.T, root, sessionID string, at time.Time) {
	t.Helper()
	db, err := sql.Open("sqlite", dbPath(root))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	res, err := db.Exec(`UPDATE sessions SET first_seen = ? WHERE session_id = ?`, at.UTC().Format(firstSeenLayout), sessionID)
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		t.Fatalf("no session %q to stamp", sessionID)
	}
}

// epoch is a fixed past instant for the tests that stamp sessions: day(0) is the oldest.
var epoch = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)

func day(n int) time.Time { return epoch.AddDate(0, 0, n) }
