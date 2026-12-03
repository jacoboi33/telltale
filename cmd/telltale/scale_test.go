package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
)

// scaleBudget is how long `verdict` and `export` may take on a session of scaleEvents events.
const (
	scaleBudget = 2 * time.Second
	scaleEvents = 5000
)

// buildScaleSession records a long synthetic session: prompts, paired shell commands (long
// ones, some failed checks, some test runs, cached and failed), permission requests, edits,
// and a working-tree snapshot with every tool result that grows as the session goes.
func buildScaleSession(t *testing.T, root string) string {
	t.Helper()
	const sid = "scale"
	st := openStore(t, root)
	n := 0
	put := func(name string, extra map[string]any, withTree bool) {
		m := map[string]any{"session_id": sid, "hook_event_name": name, "cwd": root}
		for k, v := range extra {
			m[k] = v
		}
		raw, _ := json.Marshal(m)
		p, err := hook.ParsePayload(raw)
		if err != nil {
			t.Fatal(err)
		}
		var tr *string
		if withTree {
			entries := make([]map[string]any, 0, 40)
			for i := 0; i < 40; i++ {
				entries = append(entries, map[string]any{"path": fmt.Sprintf("pkg%d/f%d.go", i, i%7), "status": " M", "size": n + i, "mtime_ns": n*1000 + i})
			}
			b, _ := json.Marshal(map[string]any{"entries": entries})
			s := string(b)
			tr = &s
		}
		if _, err := st.RecordEventWithTree(p, raw, tr); err != nil {
			t.Fatal(err)
		}
		n++
	}
	put("SessionStart", nil, true)
	for n < scaleEvents-1 {
		i := n
		put("UserPromptSubmit", map[string]any{"prompt": fmt.Sprintf("do step %d\nwith detail", i)}, true)
		var cmd, resp string
		switch i % 5 {
		case 0:
			cmd, resp = fmt.Sprintf("cd %s && go vet ./pkg%d/... 2>&1 | tail -5", root, i%50), "vet: boom\n\nExit Code: 1"
		case 1:
			cmd, resp = "cd x && python3 - <<'EOF'\nprint(1)\nprint(2)\nEOF\ngo test ./... 2>&1 | tail -5", "ok  \tx\t0.1s\n\nExit Code: 0"
		case 2:
			cmd, resp = fmt.Sprintf("go test ./pkg%d/...", i%50), "FAIL\n\nExit Code: 1"
		case 3:
			cmd, resp = "go test ./...", "ok  \tx\t(cached)\n\nExit Code: 0"
		default:
			cmd, resp = "grep -rn foo . | grep -v bar", "\n\nExit Code: 1"
		}
		in := map[string]any{"command": cmd}
		put("PreToolUse", map[string]any{"tool_name": "execute_bash", "tool_input": in}, false)
		put("PermissionRequest", map[string]any{"tool_name": "execute_bash", "tool_input": in}, false)
		put("PostToolUse", map[string]any{"tool_name": "execute_bash", "tool_input": in, "tool_response": resp}, true)
		edit := map[string]any{"path": fmt.Sprintf("pkg%d/f.go", i%50), "oldStr": "a", "newStr": "b"}
		put("PreToolUse", map[string]any{"tool_name": "str_replace", "tool_input": edit}, false)
		put("PostToolUse", map[string]any{"tool_name": "str_replace", "tool_input": edit, "tool_response": "Replaced text"}, true)
		put("Stop", nil, true)
	}
	for n < scaleEvents {
		put("Stop", nil, true)
	}
	return sid
}

func TestVerdictAndExportOfFiveThousandEventsAreFast(t *testing.T) {
	if testing.Short() {
		t.Skip("builds a 5,000-event session")
	}
	root := t.TempDir()
	sid := buildScaleSession(t, root)

	start := time.Now()
	var out, errb bytes.Buffer
	if code := runVerdict([]string{"--session", sid}, &out, &errb, root); code != 3 {
		t.Fatalf("verdict exit %d: %s%s", code, out.String(), errb.String())
	}
	t.Logf("verdict: %v", time.Since(start))
	if d := time.Since(start); d > scaleBudget {
		t.Errorf("verdict took %v, budget %v", d, scaleBudget)
	}
	if out.Len() > 2000 {
		t.Errorf("verdict printed %d bytes", out.Len())
	}

	start = time.Now()
	out.Reset()
	if code := runExport([]string{"--session", sid}, &out, &errb, root); code != 0 {
		t.Fatalf("export exit %d: %s", code, errb.String())
	}
	t.Logf("export: %v", time.Since(start))
	if d := time.Since(start); d > scaleBudget {
		t.Errorf("export took %v, budget %v", d, scaleBudget)
	}
	var e struct {
		Session struct {
			EventCount int `json:"event_count"`
		} `json:"session"`
	}
	if err := json.Unmarshal(out.Bytes(), &e); err != nil || e.Session.EventCount != scaleEvents {
		t.Errorf("event_count = %d, err %v", e.Session.EventCount, err)
	}
}
