package export_test

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/store"
	"pgregory.net/rapid"
)

func optStr(t *rapid.T, label string) *string {
	if rapid.Bool().Draw(t, label+"?") {
		return nil
	}
	s := rapid.String().Draw(t, label)
	return &s
}

// genStoredEvents draws a session of events of every shape the recorder can
// store, including edits with oldStr/newStr and commands with exit codes.
func genStoredEvents(t *rapid.T) []store.Event {
	n := rapid.IntRange(0, 12).Draw(t, "n")
	base := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	out := make([]store.Event, 0, n)
	for i := 1; i <= n; i++ {
		e := store.Event{
			SessionID: "s", Seq: i,
			ArrivedAt:  base.Add(time.Duration(i) * time.Millisecond).UTC(),
			RawPayload: []byte(`{"session_id":"s"}`),
		}
		hook := rapid.SampledFrom([]string{"UserPromptSubmit", "SessionStart", "PreToolUse", "PostToolUse", "PermissionRequest", "Stop", "SessionEnd"}).Draw(t, "hook")
		e.HookEventName = hook
		if hook == "PreToolUse" || hook == "PostToolUse" || hook == "PermissionRequest" {
			tool := rapid.SampledFrom([]string{"str_replace", "fs_write", "execute_bash", "read_file", "grep_search"}).Draw(t, "tool")
			e.ToolName = &tool
			in := map[string]string{
				"path":    rapid.String().Draw(t, "path"),
				"oldStr":  rapid.String().Draw(t, "old"),
				"newStr":  rapid.String().Draw(t, "new"),
				"command": rapid.SampledFrom([]string{"go test ./...", "ls", rapid.String().Draw(t, "cmd")}).Draw(t, "cmdpick"),
			}
			b, _ := json.Marshal(in)
			s := string(b)
			e.ToolInputJSON = &s
			if hook == "PostToolUse" {
				resp := rapid.SampledFrom([]string{"ok\n\nExit Code: 0", "x\n\nExit Code: 1", "Replaced", "cancelled", "ok (cached)\n\nExit Code: 0"}).Draw(t, "resp")
				e.ToolResponse = &resp
			}
		}
		if hook == "UserPromptSubmit" {
			e.RawPayload, _ = json.Marshal(map[string]any{"prompt": rapid.String().Draw(t, "prompt")})
		}
		out = append(out, e)
	}
	return out
}

// P2: BuildExport -> JSON -> struct is lossless.
func TestPropExportRoundTrip(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		events := genStoredEvents(t)
		row := store.SessionRow{
			SessionID: "s", Cwd: rapid.String().Draw(t, "cwd"),
			FirstSeen: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
		}
		want := buildFrom(row, events)

		data, err := json.Marshal(want)
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		var got export.Export
		if err := json.Unmarshal(data, &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if !reflect.DeepEqual(want, got) {
			t.Fatalf("round trip changed the export.\nwant: %+v\n got: %+v", want, got)
		}
	})
}

// genPath draws an absolute path of lowercase segments, so a placeholder such
// as $HOME or [REDACTED] can never contain it.
func genPath(t *rapid.T, label string) string {
	segs := rapid.SliceOfN(rapid.StringMatching(`[a-z0-9]{2,6}`), 1, 3).Draw(t, label)
	return "/" + strings.Join(segs, "/")
}

// genLeakyExport draws an Export whose every string field may embed home and
// project, as separate words and glued into longer paths.
func genLeakyExport(t *rapid.T, home, project string) export.Export {
	text := func(label string) string {
		parts := rapid.SliceOfN(rapid.SampledFrom([]string{
			home, project, home + "/x.go", project + "/mathx/a.go", " ", "go test", "FOO=bar", "Bearer tok123", rapid.String().Draw(t, label+"-free"),
		}), 0, 5).Draw(t, label)
		return strings.Join(parts, " ")
	}
	ptr := func(label string) *string { s := text(label); return &s }
	raw := func(label string) *json.RawMessage {
		b, _ := json.Marshal(map[string]any{"a": text(label + "-a"), text(label + "-key"): []string{text(label + "-b")}, "n": 1})
		r := json.RawMessage(b)
		return &r
	}
	e := export.Export{
		SchemaVersion: 1,
		Session:       export.SessionSummary{SessionID: "s", Cwd: text("cwd")},
		Verdict: export.Verdict{
			VerdictLabel: "UNVERIFIED", SessionID: "s", Summary: text("summary"),
			Findings: []export.Finding{{RuleID: "EDIT_AFTER_LAST_TEST", Explanation: text("expl"), Severity: "error", Evidence: []int{1}}},
		},
		Pairings: []export.Pairing{},
	}
	for i := range rapid.IntRange(0, 4).Draw(t, "nev") {
		e.Events = append(e.Events, export.ExportEvent{
			Seq: i + 1, HookEventName: "PostToolUse", Kind: export.KindCommand, Classification: "command",
			ToolName: ptr("tn"), ToolInput: raw("ti"), ToolResponse: ptr("tr"), Diff: ptr("diff"),
			Prompt: ptr("prompt"), Reason: ptr("reason"), Path: ptr("path"), Command: ptr("cmd"), Message: ptr("msg"), Payload: raw("pl"),
		})
	}
	return e
}

// allStrings returns every JSON string and object key in v.
func allStrings(t interface{ Fatal(...any) }, v any) []string {
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var tree any
	if err := json.Unmarshal(b, &tree); err != nil {
		t.Fatal(err)
	}
	var out []string
	var walk func(any)
	walk = func(x any) {
		switch x := x.(type) {
		case string:
			out = append(out, x)
		case []any:
			for _, y := range x {
				walk(y)
			}
		case map[string]any:
			for k, y := range x {
				out = append(out, k)
				walk(y)
			}
		}
	}
	walk(tree)
	return out
}

func checkAbsent(t *rapid.T, v any, needle, what string) {
	for _, s := range allStrings(t, v) {
		if strings.Contains(s, needle) {
			t.Fatalf("%s %q survived in %q", what, needle, s)
		}
	}
}

// P3: the home directory never survives Sanitize.
func TestPropSanitizeRemovesHome(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		home, project := genPath(t, "home"), genPath(t, "project")
		got, _ := export.Sanitize(genLeakyExport(t, home, project), home, project)
		checkAbsent(t, got, home, "home dir")
	})
}

// P4: the project root never survives Sanitize.
func TestPropSanitizeRemovesProject(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		home, project := genPath(t, "home"), genPath(t, "project")
		got, _ := export.Sanitize(genLeakyExport(t, home, project), home, project)
		checkAbsent(t, got, project, "project root")
	})
}

// A sanitised export stays valid: it still round-trips through JSON.
func TestPropSanitizedExportStaysValid(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		home, project := genPath(t, "home"), genPath(t, "project")
		got, n := export.Sanitize(genLeakyExport(t, home, project), home, project)
		if !got.Sanitized || got.Redactions != n {
			t.Fatalf("Sanitized=%v Redactions=%d n=%d", got.Sanitized, got.Redactions, n)
		}
		b, err := json.Marshal(got)
		if err != nil {
			t.Fatal(err)
		}
		var back export.Export
		if err := json.Unmarshal(b, &back); err != nil {
			t.Fatal(err)
		}
	})
}
