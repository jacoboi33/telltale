package norm

import (
	"reflect"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
)

func sp(s string) *string { return &s }

func TestClassifyEvent(t *testing.T) {
	tests := []struct {
		name      string
		event     store.Event
		class     Classification
		kind      Kind
		applied   bool
		testRun   bool
		cached    bool
		exit      *int
		path, cmd *string
	}{
		{
			name:  "str_replace applied",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("str_replace"), ToolInputJSON: sp(`{"path":"a.go"}`), ToolResponse: sp("Replaced text in a.go")},
			class: ClassEdit, kind: KindEdit, applied: true, path: sp("a.go"),
		},
		{
			name:  "str_replace cancelled",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("str_replace"), ToolResponse: sp("The tool call was cancelled before it was approved.")},
			class: ClassEdit, kind: KindEdit, applied: false,
		},
		{
			name:  "edit error response",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("fs_write"), ToolResponse: sp("  error: no such dir")},
			class: ClassEdit, kind: KindEdit, applied: false,
		},
		{
			name:  "edit PreToolUse never applied",
			event: store.Event{HookEventName: "PreToolUse", ToolName: sp("str_replace")},
			class: ClassEdit, kind: KindEdit, applied: false,
		},
		{
			name:  "exit code 1",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"ls -la"}`), ToolResponse: sp("boom\n\nExit Code: 1")},
			class: ClassCommand, kind: KindCommand, exit: ip(1), cmd: sp("ls -la"),
		},
		{
			name:  "exit code 0",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"ls -la"}`), ToolResponse: sp("ok\n\nExit Code: 0")},
			class: ClassCommand, kind: KindCommand, exit: ip(0), cmd: sp("ls -la"),
		},
		{
			name:  "no exit code",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"sleep 9"}`), ToolResponse: sp("started")},
			class: ClassCommand, kind: KindCommand, cmd: sp("sleep 9"),
		},
		{
			name:  "go test run",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"cd /work && go test ./..."}`), ToolResponse: sp("ok  \tx\t0.1s\n\nExit Code: 0")},
			class: ClassCommand, kind: KindTestRun, testRun: true, exit: ip(0), cmd: sp("cd /work && go test ./..."),
		},
		{
			name:  "cached test run",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"go test ./..."}`), ToolResponse: sp("ok  \tx\t(cached)\n\nExit Code: 0")},
			class: ClassCommand, kind: KindTestRun, testRun: true, cached: true, exit: ip(0), cmd: sp("go test ./..."),
		},
		{
			name:  "cached text in non-test command is not cached",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{"command":"echo (cached)"}`), ToolResponse: sp("(cached)\n\nExit Code: 0")},
			class: ClassCommand, kind: KindCommand, exit: ip(0), cmd: sp("echo (cached)"),
		},
		{
			name:  "cmd key fallback",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("run_command"), ToolInputJSON: sp(`{"cmd":"pytest -q"}`), ToolResponse: sp("Exit Code: 2")},
			class: ClassCommand, kind: KindTestRun, testRun: true, exit: ip(2), cmd: sp("pytest -q"),
		},
		{
			name:  "read_file",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("read_file"), ToolInputJSON: sp(`{"path":"a.go"}`), ToolResponse: sp("<file/>")},
			class: ClassRead, kind: KindRead, path: sp("a.go"),
		},
		{
			name:  "grep_search with path is not an edit",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("grep_search"), ToolInputJSON: sp(`{"path":"."}`), ToolResponse: sp("x")},
			class: ClassOther, kind: KindOther,
		},
		{
			name:  "list_directory with path is not an edit",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("list_directory"), ToolInputJSON: sp(`{"path":"."}`), ToolResponse: sp("x")},
			class: ClassOther, kind: KindOther,
		},
		{
			name:  "unknown custom_writer is an edit",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("custom_writer"), ToolResponse: sp("done")},
			class: ClassEdit, kind: KindEdit, applied: true,
		},
		{
			name:  "unknown custom_lister is other",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("custom_lister"), ToolResponse: sp("done")},
			class: ClassOther, kind: KindOther,
		},
		{
			name:  "non-tool events",
			event: store.Event{HookEventName: "UserPromptSubmit"},
			class: ClassOther, kind: KindPrompt,
		},
		{name: "session start", event: store.Event{HookEventName: "SessionStart"}, class: ClassOther, kind: KindSessionStart},
		{name: "session end", event: store.Event{HookEventName: "SessionEnd"}, class: ClassOther, kind: KindSessionEnd},
		{name: "stop", event: store.Event{HookEventName: "Stop"}, class: ClassOther, kind: KindStop},
		{
			name:  "permission request",
			event: store.Event{HookEventName: "PermissionRequest", ToolName: sp("str_replace")},
			class: ClassOther, kind: KindPermission,
		},
		{
			name:  "malformed tool input leaves path and command unavailable",
			event: store.Event{HookEventName: "PostToolUse", ToolName: sp("execute_bash"), ToolInputJSON: sp(`{not json`), ToolResponse: sp("Exit Code: 0")},
			class: ClassCommand, kind: KindCommand, exit: ip(0),
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := ClassifyEvent(tc.event)
			if got.Classification != tc.class {
				t.Errorf("classification = %q, want %q", got.Classification, tc.class)
			}
			if got.Kind != tc.kind {
				t.Errorf("kind = %q, want %q", got.Kind, tc.kind)
			}
			if got.Applied != tc.applied {
				t.Errorf("applied = %v, want %v", got.Applied, tc.applied)
			}
			if got.IsTestRun != tc.testRun {
				t.Errorf("is_test_run = %v, want %v", got.IsTestRun, tc.testRun)
			}
			if got.IsCached != tc.cached {
				t.Errorf("is_cached = %v, want %v", got.IsCached, tc.cached)
			}
			if !eqInt(got.ExitCode, tc.exit) {
				t.Errorf("exit = %v, want %v", got.ExitCode, tc.exit)
			}
			if !eqStr(got.Path, tc.path) {
				t.Errorf("path = %v, want %v", got.Path, tc.path)
			}
			if !eqStr(got.Command, tc.cmd) {
				t.Errorf("command = %v, want %v", got.Command, tc.cmd)
			}
		})
	}
}

func TestExitCodeLastOccurrenceWins(t *testing.T) {
	got := ExitCode("Exit Code: 1\nmore\n\nExit Code: 0")
	if !eqInt(got, ip(0)) {
		t.Fatalf("got %v, want 0", got)
	}
	if !eqInt(ExitCode("Exit Code: -1"), ip(-1)) {
		t.Fatal("negative exit code not parsed")
	}
	if ExitCode("") != nil {
		t.Fatal("empty response must give nil")
	}
}

func TestIsEditNeverTrueForReadOnlyNames(t *testing.T) {
	for _, n := range []string{"grep_search", "glob", "list_directory", "read_file", "execute_bash", "run_command", "shell", "find_files"} {
		if IsEdit(n) {
			t.Errorf("IsEdit(%q) = true", n)
		}
	}
	for _, n := range []string{"str_replace", "fs_write", "fs_append", "delete_file", "Custom_Writer", "apply_patch", "rename_symbol"} {
		if !IsEdit(n) {
			t.Errorf("IsEdit(%q) = false", n)
		}
	}
}

func TestIsTestRunCaseInsensitive(t *testing.T) {
	if !IsTestRun("GO TEST ./...", DefaultTestPatterns) {
		t.Error("want case-insensitive match")
	}
	if IsTestRun("ls -la", DefaultTestPatterns) {
		t.Error("ls is not a test run")
	}
}

func ip(i int) *int { return &i }

func eqInt(a, b *int) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func eqStr(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// A PermissionRequest asks to run a tool; it is not the tool run. It must not
// count as a command, test run or edit, whatever tool it names.
func TestClassifyPermissionRequestIsOther(t *testing.T) {
	for _, tc := range []struct{ tool, input string }{
		{"execute_bash", `{"command":"go test ./..."}`},
		{"str_replace", `{"path":"a.go","oldStr":"a","newStr":"b"}`},
		{"read_file", `{"path":"a.go"}`},
	} {
		n := ClassifyEvent(store.Event{HookEventName: "PermissionRequest", ToolName: sp(tc.tool), ToolInputJSON: sp(tc.input)})
		if n.Classification != ClassOther || n.Kind != KindPermission {
			t.Errorf("%s: class=%q kind=%q, want other/permission", tc.tool, n.Classification, n.Kind)
		}
		if n.IsTestRun || n.Applied || n.Command != nil || n.Path != nil || n.ExitCode != nil {
			t.Errorf("%s: derived fields set on a permission request: %+v", tc.tool, n)
		}
	}
}

// A TelltaleGuard event is Tell-Tale's own trace of a warning. It is neither
// an edit, a command nor a test run, whatever its payload carries.
func TestClassifyTelltaleGuardIsOtherKindGuard(t *testing.T) {
	n := ClassifyEvent(store.Event{HookEventName: "TelltaleGuard", RawPayload: []byte(`{"hook_event_name":"TelltaleGuard","message":"go test ./..."}`)})
	if n.Classification != ClassOther || n.Kind != KindGuard {
		t.Fatalf("class=%q kind=%q, want other/guard", n.Classification, n.Kind)
	}
	if n.IsTestRun || n.Applied || n.Command != nil || n.Path != nil || n.ExitCode != nil || n.IsCached {
		t.Fatalf("derived fields set on a guard event: %+v", n)
	}
}

func TestPairEventsIgnoresTelltaleGuard(t *testing.T) {
	const in = `{"command":"go test ./..."}`
	events := []store.Event{
		ev(1, "PreToolUse", "execute_bash", in),
		ev(2, "TelltaleGuard", "", ""),
		ev(3, "PostToolUse", "execute_bash", in),
	}
	if got, want := PairEvents(events), []Pairing{{1, 3}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("pairs = %v, want %v", got, want)
	}
}
