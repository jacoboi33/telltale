// Package norm classifies stored events. It is pure: no I/O.
package norm

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"github.com/jacoboi33/telltale/internal/store"
)

// GuardEventName is the hook_event_name of the event `telltale stop-guard`
// records when it warns the agent.
const GuardEventName = "TelltaleGuard"

// Classification is the coarse tool class of an event.
type Classification string

const (
	ClassEdit    Classification = "edit"
	ClassCommand Classification = "command"
	ClassRead    Classification = "read"
	ClassOther   Classification = "other"
)

// Kind is the single value the viewer switches on. Its values match
// export.EventKind; it is defined here so export can import norm.
type Kind string

const (
	KindPrompt       Kind = "prompt"
	KindSessionStart Kind = "session_start"
	KindSessionEnd   Kind = "session_end"
	KindStop         Kind = "stop"
	KindGuard        Kind = "guard"
	KindPermission   Kind = "permission"
	KindCommand      Kind = "command"
	KindTestRun      Kind = "test_run"
	KindEdit         Kind = "edit"
	KindRead         Kind = "read"
	KindOther        Kind = "other"
)

var knownEditTools = map[string]bool{
	"str_replace": true, "fs_write": true,
	"fs_append": true, "delete_file": true,
}

var knownNonEditTools = map[string]bool{
	"read_file": true, "execute_bash": true,
	"run_command": true, "shell": true,
}

var writePatterns = []string{
	"write", "append", "replace", "delete", "remove",
	"create", "edit", "patch", "move", "rename",
}

var exitCodeRe = regexp.MustCompile(`Exit Code: (-?\d+)`)

// NormEvent is a stored event plus its derived fields. A nil pointer means
// the value is unavailable.
type NormEvent struct {
	store.Event
	Classification Classification
	Kind           Kind
	Applied        bool
	IsTestRun      bool
	ExitCode       *int
	IsCached       bool
	// TestOutcome is whether a PostToolUse test run passed or failed, read from
	// its output as well as its exit code; Unavailable for everything else.
	TestOutcome Outcome
	Path        *string
	Command     *string
	// Label is a short name for Command (Label); nil when there is no command.
	Label *string

	// HasTree is true when the event carried a readable working-tree snapshot.
	HasTree bool
	// ChangedFiles lists, project-relative and sorted, the files the snapshot
	// shows as changed since the previous snapshot of the session. nil means it
	// cannot be known; an empty non-nil slice means nothing changed. Set by
	// ClassifySession.
	ChangedFiles []string
	// CountsAsChange is true for a PostToolUse command that changed files, the
	// same as an applied edit does. Set by ClassifySession.
	CountsAsChange bool
	// OrderUnknown is true for a change made by a command that also ran tests
	// where the tests were not its last segment, so nothing shows they saw the
	// final change. Set by ClassifySession.
	OrderUnknown bool
}

// IsEdit reports whether a tool name is an edit tool. Only the tool name is
// used: read-only tools such as grep_search take a path and are not edits.
func IsEdit(toolName string) bool {
	if knownEditTools[toolName] {
		return true
	}
	if knownNonEditTools[toolName] {
		return false
	}
	lower := strings.ToLower(toolName)
	for _, p := range writePatterns {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

// IsCommand reports whether a tool name is a shell command tool.
func IsCommand(toolName string) bool {
	return toolName == "execute_bash" || toolName == "run_command" || toolName == "shell"
}

// IsApplied reports whether an edit event counts as a change: it must be a
// PostToolUse whose response is neither cancelled nor an error. A missing
// response is not treated as a failure.
func IsApplied(hookEventName string, toolResponse *string) bool {
	if hookEventName != "PostToolUse" {
		return false
	}
	if toolResponse == nil {
		return true
	}
	lower := strings.ToLower(*toolResponse)
	if strings.Contains(lower, "cancelled") {
		return false
	}
	return !strings.HasPrefix(strings.TrimSpace(lower), "error")
}

// ExitCode returns the integer in the last "Exit Code: N" of the response,
// or nil when there is none.
func ExitCode(toolResponse string) *int {
	m := exitCodeRe.FindAllStringSubmatch(toolResponse, -1)
	if len(m) == 0 {
		return nil
	}
	n, err := strconv.Atoi(m[len(m)-1][1])
	if err != nil {
		return nil
	}
	return &n
}

// IsTestRun reports whether command contains any pattern, case-insensitively.
func IsTestRun(command string, patterns []string) bool {
	lower := strings.ToLower(command)
	for _, p := range patterns {
		if p != "" && strings.Contains(lower, strings.ToLower(p)) {
			return true
		}
	}
	return false
}

// IsCached reports whether a response contains "(cached)".
func IsCached(toolResponse string) bool {
	return strings.Contains(toolResponse, "(cached)")
}

// ClassifyEvent derives the normalised fields of one event. The stored raw
// payload is not modified.
func ClassifyEvent(e store.Event) NormEvent {
	n := NormEvent{Event: e, Classification: ClassOther}

	// A permission request asks to run a tool; it is not the tool run, so it
	// carries no tool classification.
	if e.HookEventName == "PermissionRequest" {
		n.Kind = KindPermission
		return n
	}

	// A guard event is Tell-Tale's own record of a warning, not agent work.
	if e.HookEventName == GuardEventName {
		n.Kind = KindGuard
		return n
	}

	var input map[string]any
	if e.ToolInputJSON != nil {
		_ = json.Unmarshal([]byte(*e.ToolInputJSON), &input)
	}

	if e.ToolName != nil {
		switch name := *e.ToolName; {
		case IsEdit(name):
			n.Classification = ClassEdit
		case IsCommand(name):
			n.Classification = ClassCommand
		case name == "read_file":
			n.Classification = ClassRead
		}
	}

	if n.Classification == ClassCommand {
		n.Command = stringField(input, "command")
		if n.Command == nil {
			n.Command = stringField(input, "cmd")
		}
		if n.Command != nil {
			n.IsTestRun = IsTestRun(StripHeredocs(*n.Command), DefaultTestPatterns)
			if l := Label(*n.Command); l != "" {
				n.Label = &l
			}
		}
		if e.ToolResponse != nil {
			n.ExitCode = ExitCode(*e.ToolResponse)
			n.IsCached = n.IsTestRun && IsCached(*e.ToolResponse)
		}
		if n.IsTestRun && e.HookEventName == "PostToolUse" {
			resp := ""
			if e.ToolResponse != nil {
				resp = *e.ToolResponse
			}
			n.TestOutcome = DecideOutcome(*n.Command, resp, n.ExitCode)
		}
	}
	if n.Classification == ClassEdit || n.Classification == ClassRead {
		n.Path = stringField(input, "path")
	}
	if n.Classification == ClassEdit {
		n.Applied = IsApplied(e.HookEventName, e.ToolResponse)
	}

	n.Kind = kindOf(e.HookEventName, n)
	return n
}

func kindOf(hookEvent string, n NormEvent) Kind {
	switch hookEvent {
	case "UserPromptSubmit":
		return KindPrompt
	case "SessionStart":
		return KindSessionStart
	case "SessionEnd":
		return KindSessionEnd
	case "Stop":
		return KindStop
	case "PermissionRequest":
		return KindPermission
	}
	switch {
	case n.IsTestRun:
		return KindTestRun
	case n.Classification == ClassCommand:
		return KindCommand
	case n.Classification == ClassEdit:
		return KindEdit
	case n.Classification == ClassRead:
		return KindRead
	}
	return KindOther
}

func stringField(m map[string]any, key string) *string {
	if s, ok := m[key].(string); ok {
		return &s
	}
	return nil
}
