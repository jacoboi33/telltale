package export_test

import (
	"encoding/json"
	"os"
	"reflect"
	"regexp"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
)

// TestSchemaRoundTrip marshals a hand-constructed Export to JSON, unmarshals it,
// and asserts the result equals the original. This covers all new fields added
// in the 2026-12-02 spec amendment.
func TestSchemaRoundTrip(t *testing.T) {
	exitCode0 := 0
	exitCode1 := 1
	toolName := "execute_bash"
	toolResp := "Output:\nok  \texample.com/toy/mathx\t0.134s\n\n\nExit Code: 0"
	diff := "--- a/mathx/median.go\n+++ b/mathx/median.go\n@@ -1,3 +1,3 @@\n-old line\n+new line\n"
	rawInput := json.RawMessage(`{"command":"go test ./..."}`)
	rawPayload := json.RawMessage(`{"session_id":"sess_abc123","hook_event_name":"PostToolUse","cwd":"/work"}`)
	promptStr := "Fix the median bug"
	pathStr := "/work/mathx/median.go"
	cmdStr := "go test ./..."

	now := time.Date(2025, 1, 15, 10, 30, 0, 0, time.UTC)

	original := export.Export{
		SchemaVersion: 1,
		ExportedAt:    now,
		Tool:          export.ToolInfo{Name: "telltale", Version: "0.1.0"},
		Sanitized:     false,
		Redactions:    0,
		Session: export.SessionSummary{
			SessionID:  "sess_abc123",
			Cwd:        "/work/myproject",
			FirstSeen:  now.Add(-5 * time.Minute),
			LastSeen:   now,
			EventCount: 3,
		},
		Events: []export.ExportEvent{
			{
				Seq:            1,
				ArrivedAt:      now.Add(-4 * time.Minute),
				HookEventName:  "UserPromptSubmit",
				Kind:           export.KindPrompt,
				ToolName:       nil,
				ToolInput:      nil,
				ToolResponse:   nil,
				Classification: "other",
				Applied:        false,
				IsTestRun:      false,
				ExitCode:       nil,
				IsCached:       false,
				Diff:           nil,
				Prompt:         &promptStr,
				Reason:         nil, Path: nil,
				Command: nil,
				Payload: &rawPayload,
			},
			{
				Seq:            2,
				ArrivedAt:      now.Add(-3 * time.Minute),
				HookEventName:  "PostToolUse",
				Kind:           export.KindTestRun,
				ToolName:       &toolName,
				ToolInput:      &rawInput,
				ToolResponse:   &toolResp,
				Classification: "command",
				Applied:        false,
				IsTestRun:      true,
				ExitCode:       &exitCode1,
				IsCached:       false,
				Diff:           nil,
				Prompt:         nil,
				Reason:         nil,
				Path:           nil,
				Command:        &cmdStr,
				Payload:        &rawPayload,
			},
			{
				Seq:            3,
				ArrivedAt:      now.Add(-2 * time.Minute),
				HookEventName:  "PostToolUse",
				Kind:           export.KindEdit,
				ToolName:       &toolName,
				ToolInput:      &rawInput,
				ToolResponse:   &toolResp,
				Classification: "edit",
				Applied:        true,
				IsTestRun:      false,
				ExitCode:       &exitCode0,
				IsCached:       false,
				Diff:           &diff,
				Prompt:         nil,
				Reason:         nil,
				Path:           &pathStr,
				Command:        nil,
				Payload:        &rawPayload,
			},
		},
		Pairings: []export.Pairing{
			{PreSeq: 1, PostSeq: 2},
		},
		Verdict: export.Verdict{
			VerdictLabel: "VERIFIED",
			SessionID:    "sess_abc123",
			Summary:      "The last change was followed by a passing test run.",
			Findings:     []export.Finding{},
		},
	}

	data, err := json.Marshal(original)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}

	var got export.Export
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}

	// Top-level fields.
	if got.SchemaVersion != original.SchemaVersion {
		t.Errorf("SchemaVersion: got %d, want %d", got.SchemaVersion, original.SchemaVersion)
	}
	if !got.ExportedAt.Equal(original.ExportedAt) {
		t.Errorf("ExportedAt: got %v, want %v", got.ExportedAt, original.ExportedAt)
	}
	if got.Tool.Name != original.Tool.Name {
		t.Errorf("Tool.Name: got %q, want %q", got.Tool.Name, original.Tool.Name)
	}
	if got.Tool.Version != original.Tool.Version {
		t.Errorf("Tool.Version: got %q, want %q", got.Tool.Version, original.Tool.Version)
	}
	if got.Sanitized != original.Sanitized {
		t.Errorf("Sanitized: got %v, want %v", got.Sanitized, original.Sanitized)
	}
	if got.Redactions != original.Redactions {
		t.Errorf("Redactions: got %d, want %d", got.Redactions, original.Redactions)
	}

	// Session.
	if got.Session.SessionID != original.Session.SessionID {
		t.Errorf("Session.SessionID: got %q, want %q", got.Session.SessionID, original.Session.SessionID)
	}
	if got.Session.Cwd != original.Session.Cwd {
		t.Errorf("Session.Cwd: got %q, want %q", got.Session.Cwd, original.Session.Cwd)
	}
	if !got.Session.FirstSeen.Equal(original.Session.FirstSeen) {
		t.Errorf("Session.FirstSeen: got %v, want %v", got.Session.FirstSeen, original.Session.FirstSeen)
	}
	if !got.Session.LastSeen.Equal(original.Session.LastSeen) {
		t.Errorf("Session.LastSeen: got %v, want %v", got.Session.LastSeen, original.Session.LastSeen)
	}
	if got.Session.EventCount != original.Session.EventCount {
		t.Errorf("Session.EventCount: got %d, want %d", got.Session.EventCount, original.Session.EventCount)
	}

	// Events.
	if len(got.Events) != len(original.Events) {
		t.Fatalf("Events length: got %d, want %d", len(got.Events), len(original.Events))
	}
	for i, ev := range got.Events {
		orig := original.Events[i]
		if ev.Seq != orig.Seq {
			t.Errorf("Events[%d].Seq: got %d, want %d", i, ev.Seq, orig.Seq)
		}
		if !ev.ArrivedAt.Equal(orig.ArrivedAt) {
			t.Errorf("Events[%d].ArrivedAt: got %v, want %v", i, ev.ArrivedAt, orig.ArrivedAt)
		}
		if ev.HookEventName != orig.HookEventName {
			t.Errorf("Events[%d].HookEventName: got %q, want %q", i, ev.HookEventName, orig.HookEventName)
		}
		if ev.Kind != orig.Kind {
			t.Errorf("Events[%d].Kind: got %q, want %q", i, ev.Kind, orig.Kind)
		}
		if ev.Classification != orig.Classification {
			t.Errorf("Events[%d].Classification: got %q, want %q", i, ev.Classification, orig.Classification)
		}
		if ev.Applied != orig.Applied {
			t.Errorf("Events[%d].Applied: got %v, want %v", i, ev.Applied, orig.Applied)
		}
		if ev.IsTestRun != orig.IsTestRun {
			t.Errorf("Events[%d].IsTestRun: got %v, want %v", i, ev.IsTestRun, orig.IsTestRun)
		}
		if ev.IsCached != orig.IsCached {
			t.Errorf("Events[%d].IsCached: got %v, want %v", i, ev.IsCached, orig.IsCached)
		}
		if (ev.ExitCode == nil) != (orig.ExitCode == nil) {
			t.Errorf("Events[%d].ExitCode nil mismatch: got nil=%v, want nil=%v", i, ev.ExitCode == nil, orig.ExitCode == nil)
		} else if ev.ExitCode != nil && *ev.ExitCode != *orig.ExitCode {
			t.Errorf("Events[%d].ExitCode: got %d, want %d", i, *ev.ExitCode, *orig.ExitCode)
		}
		if (ev.Diff == nil) != (orig.Diff == nil) {
			t.Errorf("Events[%d].Diff nil mismatch", i)
		} else if ev.Diff != nil && *ev.Diff != *orig.Diff {
			t.Errorf("Events[%d].Diff: got %q, want %q", i, *ev.Diff, *orig.Diff)
		}
		if ptrStr(ev.Prompt) != ptrStr(orig.Prompt) {
			t.Errorf("Events[%d].Prompt: got %v, want %v", i, ptrStr(ev.Prompt), ptrStr(orig.Prompt))
		}
		if ptrStr(ev.Reason) != ptrStr(orig.Reason) {
			t.Errorf("Events[%d].Reason: got %v, want %v", i, ptrStr(ev.Reason), ptrStr(orig.Reason))
		}
		if ptrStr(ev.Path) != ptrStr(orig.Path) {
			t.Errorf("Events[%d].Path: got %v, want %v", i, ptrStr(ev.Path), ptrStr(orig.Path))
		}
		if ptrStr(ev.Command) != ptrStr(orig.Command) {
			t.Errorf("Events[%d].Command: got %v, want %v", i, ptrStr(ev.Command), ptrStr(orig.Command))
		}
		if (ev.Payload == nil) != (orig.Payload == nil) {
			t.Errorf("Events[%d].Payload nil mismatch", i)
		}
	}

	// Pairings.
	if len(got.Pairings) != len(original.Pairings) {
		t.Fatalf("Pairings length: got %d, want %d", len(got.Pairings), len(original.Pairings))
	}
	for i, p := range got.Pairings {
		orig := original.Pairings[i]
		if p.PreSeq != orig.PreSeq || p.PostSeq != orig.PostSeq {
			t.Errorf("Pairings[%d]: got {%d,%d}, want {%d,%d}", i, p.PreSeq, p.PostSeq, orig.PreSeq, orig.PostSeq)
		}
	}

	// Verdict.
	if got.Verdict.VerdictLabel != original.Verdict.VerdictLabel {
		t.Errorf("Verdict.VerdictLabel: got %q, want %q", got.Verdict.VerdictLabel, original.Verdict.VerdictLabel)
	}
	if got.Verdict.SessionID != original.Verdict.SessionID {
		t.Errorf("Verdict.SessionID: got %q, want %q", got.Verdict.SessionID, original.Verdict.SessionID)
	}
	if got.Verdict.Summary != original.Verdict.Summary {
		t.Errorf("Verdict.Summary: got %q, want %q", got.Verdict.Summary, original.Verdict.Summary)
	}
	if len(got.Verdict.Findings) != len(original.Verdict.Findings) {
		t.Errorf("Verdict.Findings length: got %d, want %d", len(got.Verdict.Findings), len(original.Verdict.Findings))
	}
}

// TestFindingSeverities verifies that the three severity levels ("error", "warning",
// "note") round-trip through JSON correctly.
func TestFindingSeverities(t *testing.T) {
	findings := []export.Finding{
		{RuleID: "EDIT_AFTER_LAST_TEST", Explanation: "edited after tests", Severity: "error", Evidence: []int{10}},
		{RuleID: "FAILED_COMMAND_NOT_RERUN", Explanation: "command failed", Severity: "warning", Evidence: []int{5}},
		{RuleID: "CACHED_TEST_RESULT", Explanation: "cached pass", Severity: "note", Evidence: []int{13}},
	}

	data, err := json.Marshal(findings)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}

	var got []export.Finding
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}

	for i, f := range got {
		if f.Severity != findings[i].Severity {
			t.Errorf("Finding[%d].Severity: got %q, want %q", i, f.Severity, findings[i].Severity)
		}
	}
}

// TestFixtureRoundTrip verifies the committed median-fix.export.json is valid JSON
// that round-trips through the Go structs without loss.
func TestFixtureRoundTrip(t *testing.T) {
	data, err := os.ReadFile("../../testdata/export/median-fix.export.json")
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}

	var e export.Export
	if err := json.Unmarshal(data, &e); err != nil {
		t.Fatalf("unmarshal fixture: %v", err)
	}

	data2, err := json.Marshal(e)
	if err != nil {
		t.Fatalf("re-marshal: %v", err)
	}

	var e2 export.Export
	if err := json.Unmarshal(data2, &e2); err != nil {
		t.Fatalf("unmarshal re-marshalled: %v", err)
	}

	// Spot-check key fields.
	if e2.SchemaVersion != 1 {
		t.Errorf("SchemaVersion: got %d, want 1", e2.SchemaVersion)
	}
	if e2.Tool.Name != "telltale" {
		t.Errorf("Tool.Name: got %q, want telltale", e2.Tool.Name)
	}
	if e2.Session.SessionID != "sess_bb0504ed-2ad3-411d-8b1f-5a0d25ba9221" {
		t.Errorf("Session.SessionID: got %q", e2.Session.SessionID)
	}
	if e2.Session.EventCount != 15 {
		t.Errorf("Session.EventCount: got %d, want 15", e2.Session.EventCount)
	}
	if len(e2.Events) != 15 {
		t.Errorf("Events count: got %d, want 15", len(e2.Events))
	}
	if e2.Verdict.VerdictLabel != "VERIFIED" {
		t.Errorf("Verdict: got %q, want VERIFIED", e2.Verdict.VerdictLabel)
	}
	if e2.Verdict.Summary == "" {
		t.Errorf("Verdict.Summary must not be empty")
	}

	// Verify that the edit event (seq 10) has Kind = "edit" and Path non-nil.
	var editEvent *export.ExportEvent
	for i := range e2.Events {
		if e2.Events[i].Seq == 10 {
			editEvent = &e2.Events[i]
			break
		}
	}
	if editEvent == nil {
		t.Fatal("could not find event with seq=10")
	}
	if editEvent.Kind != export.KindEdit {
		t.Errorf("seq=10 Kind: got %q, want %q", editEvent.Kind, export.KindEdit)
	}
	if editEvent.Path == nil {
		t.Errorf("seq=10 Path: got nil, want non-nil")
	}
}

// ptrStr returns the string a pointer points to, or "<nil>".
func ptrStr(s *string) interface{} {
	if s == nil {
		return nil
	}
	return *s
}

// changed_files and test_outcome are members of every event, null when unknown,
// and schema_version stays 1.
func TestEventHasChangedFilesAndTestOutcomeMembers(t *testing.T) {
	failed := "failed"
	events := []export.ExportEvent{
		{Seq: 1},
		{Seq: 2, ChangedFiles: []string{}, TestOutcome: &failed},
		{Seq: 3, ChangedFiles: []string{"mathx/median.go", "a b.go"}},
	}
	b, err := json.Marshal(export.Export{SchemaVersion: 1, Events: events})
	if err != nil {
		t.Fatal(err)
	}
	var back struct {
		SchemaVersion int `json:"schema_version"`
		Events        []map[string]json.RawMessage
	}
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	if back.SchemaVersion != 1 {
		t.Errorf("schema_version = %d", back.SchemaVersion)
	}
	want := []struct{ files, outcome string }{
		{"null", "null"}, {"[]", `"failed"`}, {`["mathx/median.go","a b.go"]`, "null"},
	}
	for i, w := range want {
		files, okF := back.Events[i]["changed_files"]
		outcome, okO := back.Events[i]["test_outcome"]
		if !okF || !okO || string(files) != w.files || string(outcome) != w.outcome {
			t.Errorf("event %d: changed_files %s (present %v), test_outcome %s (present %v); want %s and %s",
				i+1, files, okF, outcome, okO, w.files, w.outcome)
		}
	}
	var again []export.ExportEvent
	raw, _ := json.Marshal(events)
	if err := json.Unmarshal(raw, &again); err != nil || !reflect.DeepEqual(again, events) {
		t.Errorf("round trip: %+v, %v", again, err)
	}
}

// Every event of the committed sample export has both members.
func TestGoldenExportEventsHaveTheNewMembers(t *testing.T) {
	raw, err := os.ReadFile("../../testdata/export/median-fix.export.json")
	if err != nil {
		t.Fatal(err)
	}
	var e struct {
		SchemaVersion int                          `json:"schema_version"`
		Events        []map[string]json.RawMessage `json:"events"`
	}
	if err := json.Unmarshal(raw, &e); err != nil {
		t.Fatal(err)
	}
	if e.SchemaVersion != 1 || len(e.Events) != 15 {
		t.Fatalf("schema_version %d, %d events", e.SchemaVersion, len(e.Events))
	}
	for i, ev := range e.Events {
		if _, ok := ev["changed_files"]; !ok {
			t.Errorf("event %d lacks changed_files", i+1)
		}
		if _, ok := ev["test_outcome"]; !ok {
			t.Errorf("event %d lacks test_outcome", i+1)
		}
		if v, ok := ev["step"]; !ok || !regexp.MustCompile(`^[1-9][0-9]*$`).Match(v) {
			t.Errorf("event %d: step = %s (present %v), want an integer from 1", i+1, v, ok)
		}
		if v, ok := ev["counts_as_change"]; !ok || string(v) != "false" {
			t.Errorf("event %d: counts_as_change = %s (present %v), want false", i+1, v, ok)
		}
	}
}

// The golden export has no guard event, so its verdict says "guard": null.
func TestGoldenVerdictHasGuardMember(t *testing.T) {
	raw, err := os.ReadFile("../../testdata/export/median-fix.export.json")
	if err != nil {
		t.Fatal(err)
	}
	var e struct {
		Verdict map[string]json.RawMessage `json:"verdict"`
	}
	if err := json.Unmarshal(raw, &e); err != nil {
		t.Fatal(err)
	}
	if g, ok := e.Verdict["guard"]; !ok || string(g) != "null" {
		t.Errorf("verdict.guard = %s (present %v), want null", g, ok)
	}
}
