// Package hook holds the Kiro hook payload types.
package hook

import "encoding/json"

// Payload is one Kiro hook event. A pointer or nil RawMessage means Kiro did
// not send the field; nothing is defaulted.
type Payload struct {
	SessionID     string          `json:"session_id"`
	HookEventName string          `json:"hook_event_name"`
	Cwd           string          `json:"cwd"`
	ToolName      *string         `json:"tool_name"`
	ToolInput     json.RawMessage `json:"tool_input"`
	ToolResponse  *string         `json:"tool_response"`
	Prompt        *string         `json:"prompt"`
	Reason        *string         `json:"reason"`
	Permission    json.RawMessage `json:"permission"`
	// TreeState is a test hook: a working-tree snapshot that `telltale record`
	// uses instead of running git. Kiro never sends it. nil means absent.
	TreeState json.RawMessage `json:"telltale_tree_state"`
}
