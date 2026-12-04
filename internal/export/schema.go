// Package export defines the JSON export schema for Tell-Tale session data.
// The schema is consumed by the browser viewer.
//
// Null in JSON means "Kiro did not send this field"; the viewer shows it as
// "unavailable". A null is never a guessed or defaulted value.
package export

import (
	"encoding/json"
	"time"
)

// Export is the top-level structure written to the export JSON file.
type Export struct {
	SchemaVersion int            `json:"schema_version"`
	ExportedAt    time.Time      `json:"exported_at"`
	Tool          ToolInfo       `json:"tool"`
	Sanitized     bool           `json:"sanitized"`
	Redactions    int            `json:"redactions"`
	Session       SessionSummary `json:"session"`
	Events        []ExportEvent  `json:"events"`
	Pairings      []Pairing      `json:"pairings"`
	Verdict       Verdict        `json:"verdict"`
}

// ToolInfo identifies the tool that produced the export.
type ToolInfo struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// SessionSummary holds the session-level metadata included in an export.
type SessionSummary struct {
	SessionID string `json:"session_id"`
	Cwd       string `json:"cwd"`
	// ProjectName is the last path segment of Cwd. It stays in a sanitized
	// export, so the viewer can name the project without showing where it
	// lives. null: Cwd is empty or has no last segment.
	ProjectName *string   `json:"project_name"`
	FirstSeen   time.Time `json:"first_seen"`
	LastSeen    time.Time `json:"last_seen"`
	EventCount  int       `json:"event_count"`
}

// EventKind is the viewer-facing classification of one event.
// It is a single value the viewer can switch on; it never needs re-derivation.
type EventKind string

const (
	KindPrompt       EventKind = "prompt"
	KindSessionStart EventKind = "session_start"
	KindSessionEnd   EventKind = "session_end"
	KindStop         EventKind = "stop"
	KindGuard        EventKind = "guard"
	KindPermission   EventKind = "permission"
	KindCommand      EventKind = "command"
	KindTestRun      EventKind = "test_run"
	KindEdit         EventKind = "edit"
	KindRead         EventKind = "read"
	KindOther        EventKind = "other"
)

// ExportEvent is a normalised, export-ready representation of one hook event.
//
// Fields that Kiro did not send are JSON null and shown as "unavailable" in
// the viewer. No field is guessed or defaulted.
type ExportEvent struct {
	Seq int `json:"seq"`
	// Step is the number people read: events in seq order, a paired PreToolUse and
	// PostToolUse share one step, every other event is its own step, from 1 (norm.Steps).
	Step           int              `json:"step"`
	ArrivedAt      time.Time        `json:"arrived_at"`
	HookEventName  string           `json:"hook_event_name"`
	Kind           EventKind        `json:"kind"`
	ToolName       *string          `json:"tool_name"`
	ToolInput      *json.RawMessage `json:"tool_input"`
	ToolResponse   *string          `json:"tool_response"`
	Classification string           `json:"classification"`
	Applied        bool             `json:"applied"`
	IsTestRun      bool             `json:"is_test_run"`
	ExitCode       *int             `json:"exit_code"`
	IsCached       bool             `json:"is_cached"`
	// TestOutcome is "passed" or "failed" for a finished test run, read from its
	// output as well as its exit code. null: not a finished test run, or the
	// result cannot be read.
	TestOutcome *string `json:"test_outcome"`
	// ChangedFiles lists the project-relative files the working-tree snapshot
	// of this event shows as changed since the previous snapshot. null: cannot
	// be known (no snapshot, or nothing earlier to compare with). []: nothing changed.
	ChangedFiles []string `json:"changed_files"`
	// CountsAsChange is true for a command or test run that the recorder counted
	// as a change to the project. Edit-tool edits are false here; see Applied.
	CountsAsChange bool    `json:"counts_as_change"`
	Diff           *string `json:"diff"`
	// Viewer convenience fields — null when not applicable.
	Prompt  *string `json:"prompt"`  // from UserPromptSubmit
	Reason  *string `json:"reason"`  // from SessionEnd
	Path    *string `json:"path"`    // file touched by an edit or read
	Command *string `json:"command"` // command string for command events
	// Label is a short name for Command, at most 72 characters and one line, for
	// every sentence and row a person reads (norm.Label). null: not a command event.
	Label   *string          `json:"label"`
	Message *string          `json:"message"` // text the stop guard showed the agent; guard events only
	Payload *json.RawMessage `json:"payload"` // full recorded payload (sanitised when --sanitize)
}

// Pairing records that a PreToolUse at PreSeq was matched to a PostToolUse at PostSeq.
type Pairing struct {
	PreSeq  int `json:"pre_seq"`
	PostSeq int `json:"post_seq"`
}

// Verdict holds the outcome of running the verdict rules over a session.
type Verdict struct {
	VerdictLabel string    `json:"verdict"`
	SessionID    string    `json:"session_id"`
	Summary      string    `json:"summary"`
	Findings     []Finding `json:"findings"`
	// Guard tells the story of a session in which the stop guard spoke. null: the guard never
	// spoke, or there was no change to speak about.
	Guard *Guard `json:"guard"`
}

// Guard is the story of a session in which `telltale stop-guard` spoke. Every number is a
// step number (norm.Steps), the one the viewer shows.
type Guard struct {
	SpokeAtStep int `json:"spoke_at_step"` // the first time the guard spoke
	Times       int `json:"times"`         // how many times it spoke
	ChangeStep  int `json:"change_step"`   // the last change made before it first spoke
	// AnsweredByStep is the guard's answer, when it passed: the first test run after the guard's
	// last message and before the person's next prompt, in a VERIFIED session, covering the last
	// change. null in every other case, so it is also the "caught at the door" flag.
	AnsweredByStep *int `json:"answered_by_step"`
	// LastSpokeStep is the last time the guard spoke (the same as spoke_at_step when times is 1).
	LastSpokeStep int `json:"last_spoke_step"`
	// TestedByStep is the guard's answer whatever it showed (the same run as answered_by_step
	// when that is set), and TestResult is what it showed: "passed", "failed" or "unknown". Both
	// null: no test run followed before the person's next prompt. A guard whose answer failed has
	// answered_by_step null and test_result "failed": it was not caught.
	TestedByStep *int    `json:"tested_by_step"`
	TestResult   *string `json:"test_result"`
	// Ended: a Stop or a session end was recorded after the guard's last message and before the
	// person's next prompt.
	Ended bool `json:"ended"`
}

// Finding is one rule that fired during the verdict computation.
type Finding struct {
	RuleID      string `json:"rule_id"`
	Explanation string `json:"explanation"`
	Severity    string `json:"severity"` // "error", "warning", or "note"
	Evidence    []int  `json:"evidence"` // seq numbers
	// EvidenceSteps names the same events by step number, sorted and without repeats.
	EvidenceSteps []int `json:"evidence_steps"`
}
