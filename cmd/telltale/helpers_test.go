package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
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
