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
	// TreeState is the working-tree snapshot JSON taken with the event; nil
	// when none was available.
	TreeState *string
}

// SessionRow is one session as read back from the database.
type SessionRow struct {
	SessionID  string
	FirstSeen  time.Time
	Cwd        string
	EventCount int
}

// StopGuardRow holds the stop-guard state for one session.
type StopGuardRow struct {
	SessionID         string
	WarnedAt          time.Time
	LastWarnedEditSeq int
	WarnCount         int
}

// SessionState is a session's id and how many events it holds. It is what the page polls: a number
// that grows with every event, read without building the session.
type SessionState struct {
	SessionID string
	Events    int
}
