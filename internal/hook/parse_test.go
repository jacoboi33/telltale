package hook

import "testing"

func TestParsePayload(t *testing.T) {
	p, err := ParsePayload([]byte(`{"session_id":"s1","hook_event_name":"PostToolUse","cwd":"/w","tool_name":"execute_bash","tool_input":{"command":"ls"},"tool_response":""}`))
	if err != nil {
		t.Fatal(err)
	}
	if p.SessionID != "s1" || p.HookEventName != "PostToolUse" || p.Cwd != "/w" {
		t.Errorf("common fields wrong: %+v", p)
	}
	if p.ToolName == nil || *p.ToolName != "execute_bash" {
		t.Errorf("tool_name = %v", p.ToolName)
	}
	if p.ToolResponse == nil || *p.ToolResponse != "" {
		t.Errorf("an empty tool_response must stay present, got %v", p.ToolResponse)
	}
	if p.Prompt != nil || p.Reason != nil || p.Permission != nil {
		t.Errorf("absent fields must stay absent: %+v", p)
	}
}

func TestParsePayloadErrors(t *testing.T) {
	for name, in := range map[string]string{
		"empty":         "",
		"garbage":       "\x00\x01not json",
		"truncated":     `{"session_id":"s1",`,
		"array":         `[]`,
		"null":          `null`,
		"no session_id": `{"hook_event_name":"Stop"}`,
		"no event name": `{"session_id":"s1"}`,
	} {
		if _, err := ParsePayload([]byte(in)); err == nil {
			t.Errorf("%s: want error", name)
		}
	}
}
