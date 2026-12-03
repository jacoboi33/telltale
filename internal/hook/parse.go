package hook

import (
	"encoding/json"
	"errors"
	"fmt"
)

// ParsePayload parses raw stdin bytes into a Payload. It returns an error for
// empty input, input that is not a JSON object, and an object that lacks
// session_id or hook_event_name, because such an event cannot be filed under a
// session. Every other field stays absent when Kiro did not send it.
func ParsePayload(raw []byte) (Payload, error) {
	var p Payload
	if len(raw) == 0 {
		return p, errors.New("empty input")
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return Payload{}, fmt.Errorf("invalid JSON payload: %w", err)
	}
	if p.SessionID == "" {
		return Payload{}, errors.New("payload has no session_id")
	}
	if p.HookEventName == "" {
		return Payload{}, errors.New("payload has no hook_event_name")
	}
	return p, nil
}
