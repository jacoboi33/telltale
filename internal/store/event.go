package store

import "time"

// Event is one stored hook event as read back from the database. A nil
// pointer means Kiro did not send the field.
type Event struct {
	ID            int64
	SessionID     string
	Seq           int
	ArrivedAt     time.Time
	HookEventName string
	ToolName      *string
	ToolInputJSON *string
	ToolResponse  *string
	RawPayload    []byte
}

// SessionRow is one session as read back from the database.
type SessionRow struct {
	SessionID  string
	FirstSeen  time.Time
	Cwd        string
	EventCount int
}
