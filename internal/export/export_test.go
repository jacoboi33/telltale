package export_test

import (
	"bufio"
	"bytes"
	"encoding/json"
	"math"
	"os"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

// loadFixture turns a captured .hooks.jsonl file into stored events the way
// the recorder would: seq by line order, payload kept verbatim.
func loadFixture(t testing.TB, path string) (store.SessionRow, []store.Event) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()

	var events []store.Event
	var row store.SessionRow
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<24)
	for sc.Scan() {
		var line struct {
			ReceivedAt float64         `json:"received_at"`
			Payload    json.RawMessage `json:"payload"`
		}
		if err := json.Unmarshal(sc.Bytes(), &line); err != nil {
			t.Fatal(err)
		}
		var p struct {
			SessionID     string          `json:"session_id"`
			HookEventName string          `json:"hook_event_name"`
			Cwd           string          `json:"cwd"`
			ToolName      *string         `json:"tool_name"`
			ToolInput     json.RawMessage `json:"tool_input"`
			ToolResponse  *string         `json:"tool_response"`
			TreeState     json.RawMessage `json:"telltale_tree_state"`
		}
		if err := json.Unmarshal(line.Payload, &p); err != nil {
			t.Fatal(err)
		}
		at := time.UnixMicro(int64(math.Round(line.ReceivedAt * 1e6))).UTC()
		e := store.Event{
			SessionID: p.SessionID, Seq: len(events) + 1, ArrivedAt: at,
			HookEventName: p.HookEventName, ToolName: p.ToolName,
			ToolResponse: p.ToolResponse, RawPayload: []byte(line.Payload),
		}
		if len(p.ToolInput) > 0 {
			s := string(p.ToolInput)
			e.ToolInputJSON = &s
		}
		if len(p.TreeState) > 0 && string(p.TreeState) != "null" {
			s := string(p.TreeState)
			e.TreeState = &s
		}
		if len(events) == 0 {
			row = store.SessionRow{SessionID: p.SessionID, FirstSeen: at, Cwd: p.Cwd}
		}
		events = append(events, e)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	row.EventCount = len(events)
	return row, events
}

func buildFrom(row store.SessionRow, events []store.Event) export.Export {
	norms := norm.ClassifySession(events)
	pairs := norm.PairEvents(events)
	v := rules.RunVerdict(row.SessionID, norms, pairs)
	return export.BuildExport(row, norms, pairs, v)
}

func TestBuildExportMatchesGolden(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/median-fix.hooks.jsonl")
	got := buildFrom(row, events)

	raw, err := os.ReadFile("../../testdata/export/median-fix.export.json")
	if err != nil {
		t.Fatal(err)
	}
	var want export.Export
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}

	if got.ExportedAt.IsZero() || time.Since(got.ExportedAt) > time.Minute {
		t.Errorf("ExportedAt should be stamped at build time, got %v", got.ExportedAt)
	}
	got.ExportedAt = want.ExportedAt

	gb, _ := json.MarshalIndent(got, "", " ")
	wb, _ := json.MarshalIndent(want, "", " ")
	if !bytes.Equal(gb, wb) {
		t.Errorf("export differs from golden.\n got: %s\nwant: %s", gb, wb)
	}
}

func TestBuildExportEmptySessionHasEmptyArrays(t *testing.T) {
	row := store.SessionRow{SessionID: "s", FirstSeen: time.Unix(0, 0).UTC(), Cwd: "/w"}
	e := export.BuildExport(row, nil, nil, rules.Verdict{SessionID: "s", Label: rules.NoChanges})
	b, _ := json.Marshal(e)
	for _, k := range []string{`"events":[]`, `"pairings":[]`, `"findings":[]`} {
		if !strings.Contains(string(b), k) {
			t.Errorf("want %s in %s", k, b)
		}
	}
}

func TestBuildExportDiffOnlyForAppliedEdits(t *testing.T) {
	in := `{"path":"/w/a.go","oldStr":"x","newStr":"y"}`
	mk := func(seq int, hook string, resp *string) store.Event {
		name := "str_replace"
		return store.Event{SessionID: "s", Seq: seq, HookEventName: hook, ToolName: &name,
			ToolInputJSON: &in, ToolResponse: resp, RawPayload: []byte(`{}`)}
	}
	cancelled, done := "The tool call was cancelled", "Replaced text in /w/a.go"
	events := []store.Event{
		mk(1, "PreToolUse", nil),
		mk(2, "PostToolUse", &cancelled),
		mk(3, "PostToolUse", &done),
	}
	got := buildFrom(store.SessionRow{SessionID: "s", Cwd: "/w"}, events)
	for i, wantDiff := range []bool{false, false, true} {
		if (got.Events[i].Diff != nil) != wantDiff {
			t.Errorf("event %d: diff present = %v, want %v", i+1, got.Events[i].Diff != nil, wantDiff)
		}
	}
	if d := got.Events[2].Diff; d != nil && !strings.HasPrefix(*d, "--- a/a.go\n+++ b/a.go\n") {
		t.Errorf("diff path should be relative to cwd: %q", *d)
	}
}

func TestBuildExportPromptAndReasonFromPayload(t *testing.T) {
	events := []store.Event{
		{SessionID: "s", Seq: 1, HookEventName: "UserPromptSubmit", RawPayload: []byte(`{"prompt":"hi"}`)},
		{SessionID: "s", Seq: 2, HookEventName: "SessionEnd", RawPayload: []byte(`{"reason":"exit"}`)},
		{SessionID: "s", Seq: 3, HookEventName: "Stop", RawPayload: []byte(`not json`)},
	}
	got := buildFrom(store.SessionRow{SessionID: "s"}, events)
	if p := got.Events[0].Prompt; p == nil || *p != "hi" {
		t.Errorf("prompt = %v", p)
	}
	if r := got.Events[1].Reason; r == nil || *r != "exit" {
		t.Errorf("reason = %v", r)
	}
	if got.Events[2].Prompt != nil || got.Events[2].Reason != nil {
		t.Errorf("unparseable payload: prompt and reason must be nil: %+v", got.Events[2])
	}
	if _, err := json.Marshal(got); err != nil {
		t.Errorf("export with a non-JSON payload must still marshal: %v", err)
	}
}

func TestSanitizeReplacesHomeAndProject(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/median-fix.hooks.jsonl")
	e := buildFrom(row, events)
	got, n := export.Sanitize(e, "/opt/homebrew", "/work/toy-go")
	b, _ := json.Marshal(got)
	if bytes.Contains(b, []byte("/work/toy-go")) || bytes.Contains(b, []byte("/opt/homebrew")) {
		t.Errorf("paths survived sanitising")
	}
	if !bytes.Contains(b, []byte("$PROJECT/mathx/median.go")) || !bytes.Contains(b, []byte("$HOME/Cellar")) {
		t.Errorf("placeholders missing: %s", b)
	}
	if !got.Sanitized || got.Redactions != n {
		t.Errorf("Sanitized=%v Redactions=%d n=%d", got.Sanitized, got.Redactions, n)
	}
	if e.Sanitized || strings.Contains(*e.Events[2].Command, "$PROJECT") {
		t.Errorf("Sanitize modified its input")
	}
}

func TestSanitizeReplacesHomeDirectory(t *testing.T) {
	cmd := "ls /Users/somebody/src"
	e := export.Export{Session: export.SessionSummary{Cwd: "/Users/somebody/src/app"},
		Events: []export.ExportEvent{{Command: &cmd}}}
	got, _ := export.Sanitize(e, "/Users/somebody", "/Users/somebody/src/app")
	if got.Session.Cwd != "$PROJECT" {
		t.Errorf("cwd = %q", got.Session.Cwd)
	}
	if *got.Events[0].Command != "ls $HOME/src" {
		t.Errorf("command = %q", *got.Events[0].Command)
	}
}

func TestSanitizeRedactsSecrets(t *testing.T) {
	tests := []struct{ name, in, notWant string }{
		{"bearer", "curl -H 'Authorization: Bearer abc.def-123' x", "abc.def-123"},
		{"github", "echo ghp_AbC123xyz", "ghp_AbC123xyz"},
		{"openai", "export K=sk-live0123", "sk-live0123"},
		{"password", "mysql password = hunter2", "hunter2"},
		{"token", "run --token=zzz999", "zzz999"},
		{"key", "aws key = AKIA0000", "AKIA0000"},
		{"env", "DB_URL=postgres://u:p@h/db go test", "postgres://u:p@h/db"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			in := tc.in
			e := export.Export{Events: []export.ExportEvent{{Command: &in}}}
			got, n := export.Sanitize(e, "", "")
			out := *got.Events[0].Command
			if n < 1 || got.Redactions != n {
				t.Errorf("redactions = %d (field %d)", n, got.Redactions)
			}
			if strings.Contains(out, tc.notWant) || !strings.Contains(out, "[REDACTED]") {
				t.Errorf("out = %q", out)
			}
		})
	}
}

func TestSanitizeReachesInsideJSONFields(t *testing.T) {
	in := json.RawMessage(`{"command":"TOKEN=abc /home/somebody/p/run.sh","nested":["/home/somebody/p/x"]}`)
	payload := json.RawMessage(`{"cwd":"/home/somebody/p"}`)
	e := export.Export{Events: []export.ExportEvent{{ToolInput: &in, Payload: &payload}}}
	got, n := export.Sanitize(e, "/home/somebody", "/home/somebody/p")
	b, _ := json.Marshal(got)
	if strings.Contains(string(b), "/home/somebody") || strings.Contains(string(b), "abc") {
		t.Errorf("leak: %s", b)
	}
	if n < 1 {
		t.Errorf("redactions = %d", n)
	}
}

func TestSanitizeNoOpWithoutPatterns(t *testing.T) {
	s := "plain text"
	got, n := export.Sanitize(export.Export{Events: []export.ExportEvent{{Prompt: &s}}}, "", "")
	if n != 0 || *got.Events[0].Prompt != s {
		t.Errorf("n=%d prompt=%q", n, *got.Events[0].Prompt)
	}
}

func TestBuildExportGuardEventHasKindAndMessage(t *testing.T) {
	guard := `{"hook_event_name":"TelltaleGuard","session_id":"s","cwd":"/w","message":"telltale: run the tests","findings":["NO_TEST_RUN"],"verdict":"UNVERIFIED"}`
	events := []store.Event{
		{SessionID: "s", Seq: 1, HookEventName: "UserPromptSubmit", RawPayload: []byte(`{"prompt":"hi","message":"not a guard message"}`)},
		{SessionID: "s", Seq: 2, HookEventName: "Stop", RawPayload: []byte(`{"message":"also not"}`)},
		{SessionID: "s", Seq: 3, HookEventName: "TelltaleGuard", RawPayload: []byte(guard)},
		{SessionID: "s", Seq: 4, HookEventName: "TelltaleGuard", RawPayload: []byte(`{"hook_event_name":"TelltaleGuard"}`)},
	}
	got := buildFrom(store.SessionRow{SessionID: "s", Cwd: "/w"}, events)
	for _, i := range []int{0, 1} {
		if got.Events[i].Message != nil {
			t.Errorf("event %d (%s): message = %q, want null", i+1, got.Events[i].Kind, *got.Events[i].Message)
		}
	}
	g := got.Events[2]
	if g.Kind != export.KindGuard || g.Message == nil || *g.Message != "telltale: run the tests" {
		t.Errorf("guard event: kind=%q message=%v", g.Kind, g.Message)
	}
	if got.Events[3].Kind != export.KindGuard || got.Events[3].Message != nil {
		t.Errorf("guard event without a message must not guess one: %+v", got.Events[3])
	}
	b, _ := json.Marshal(got.Events[0])
	if !strings.Contains(string(b), `"message":null`) {
		t.Errorf("message member must be present and null: %s", b)
	}
}

func TestSanitizeCoversGuardMessage(t *testing.T) {
	m := "telltale: /home/somebody/proj/a.go was edited; see /home/somebody/x"
	e := export.Export{Events: []export.ExportEvent{{Seq: 1, Kind: export.KindGuard, Message: &m}}}
	got, n := export.Sanitize(e, "/home/somebody", "/home/somebody/proj")
	if want := "telltale: $PROJECT/a.go was edited; see $HOME/x"; got.Events[0].Message == nil || *got.Events[0].Message != want {
		t.Fatalf("message = %v, want %q (n=%d)", got.Events[0].Message, want, n)
	}
	if m != "telltale: /home/somebody/proj/a.go was edited; see /home/somebody/x" {
		t.Fatal("Sanitize modified its input")
	}
}

func TestBuildExportChangedFiles(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl")
	got := buildFrom(row, events)
	want := map[int]string{1: "null", 2: "[]", 3: "null", 4: "[]", 5: "null", 6: `["mathx/median.go"]`, 7: "[]", 8: "null"}
	for _, e := range got.Events {
		b, _ := json.Marshal(e.ChangedFiles)
		if string(b) != want[e.Seq] {
			t.Errorf("seq %d: changed_files = %s, want %s", e.Seq, b, want[e.Seq])
		}
	}
	b, _ := json.Marshal(got.Events[5])
	if !strings.Contains(string(b), `"changed_files":["mathx/median.go"]`) {
		t.Errorf("event 6 JSON lacks changed_files: %s", b)
	}
	// A recording without snapshots says null, never [].
	row, events = loadFixture(t, "../../testdata/kiro-3.8.1/median-fix.hooks.jsonl")
	for _, e := range buildFrom(row, events).Events {
		if e.ChangedFiles != nil {
			t.Errorf("seq %d: changed_files = %v, want null when no snapshot exists", e.Seq, e.ChangedFiles)
		}
	}
}

func TestSanitizeCoversChangedFiles(t *testing.T) {
	e := export.Export{Events: []export.ExportEvent{
		{Seq: 1, ChangedFiles: []string{"/home/somebody/proj/a.go", "x/token=abc123"}},
		{Seq: 2, ChangedFiles: []string{}},
		{Seq: 3},
	}}
	got, n := export.Sanitize(e, "/home/somebody", "/home/somebody/proj")
	if files := got.Events[0].ChangedFiles; len(files) != 2 || files[0] != "$PROJECT/a.go" || files[1] != "x/[REDACTED]" {
		t.Errorf("changed_files = %v", files)
	}
	if n != 1 {
		t.Errorf("redactions = %d, want 1", n)
	}
	if got.Events[1].ChangedFiles == nil || len(got.Events[1].ChangedFiles) != 0 || got.Events[2].ChangedFiles != nil {
		t.Errorf("empty and null must stay apart: %#v %#v", got.Events[1].ChangedFiles, got.Events[2].ChangedFiles)
	}
	if e.Events[0].ChangedFiles[0] != "/home/somebody/proj/a.go" {
		t.Error("Sanitize modified its input")
	}
}

func TestBuildExportTestOutcome(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl")
	got := buildFrom(row, events)
	want := map[int]string{4: `"failed"`, 6: `"passed"`}
	for _, e := range got.Events {
		b, _ := json.Marshal(e.TestOutcome)
		w, ok := want[e.Seq]
		if !ok {
			w = "null"
		}
		if string(b) != w {
			t.Errorf("seq %d (%s): test_outcome = %s, want %s", e.Seq, e.HookEventName, b, w)
		}
	}
	// The masked exit code is still shown as it was recorded.
	if got.Events[3].ExitCode == nil || *got.Events[3].ExitCode != 0 {
		t.Errorf("exit_code of the masked failure = %v, want 0 as recorded", got.Events[3].ExitCode)
	}
}

func TestSanitizeKeepsTestOutcome(t *testing.T) {
	o := "failed"
	got, _ := export.Sanitize(export.Export{Events: []export.ExportEvent{{Seq: 1, TestOutcome: &o}, {Seq: 2}}}, "/h", "/p")
	if got.Events[0].TestOutcome == nil || *got.Events[0].TestOutcome != "failed" || got.Events[1].TestOutcome != nil {
		t.Errorf("test_outcome = %v / %v", got.Events[0].TestOutcome, got.Events[1].TestOutcome)
	}
}

func TestBuildExportCountsAsChange(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl")
	got := buildFrom(row, events)
	for _, e := range got.Events {
		if want := e.Seq == 6; e.CountsAsChange != want {
			t.Errorf("seq %d: counts_as_change = %v, want %v", e.Seq, e.CountsAsChange, want)
		}
	}
	b, _ := json.Marshal(got.Events[5])
	if !strings.Contains(string(b), `"counts_as_change":true`) || !strings.Contains(string(b), `"changed_files":["mathx/median.go"]`) {
		t.Errorf("event 6 JSON: %s", b)
	}
	// Edit-tool edits keep "applied" and are not counted as command changes.
	row, events = loadFixture(t, "../../testdata/kiro-3.8.1/median-fix.hooks.jsonl")
	for _, e := range buildFrom(row, events).Events {
		if e.Applied && e.CountsAsChange {
			t.Errorf("seq %d: an applied edit must not set counts_as_change", e.Seq)
		}
	}
}

func TestSanitizeKeepsCountsAsChange(t *testing.T) {
	e := export.Export{Events: []export.ExportEvent{{Seq: 1, CountsAsChange: true}, {Seq: 2}}}
	got, _ := export.Sanitize(e, "/home/somebody", "/home/somebody/p")
	if !got.Events[0].CountsAsChange || got.Events[1].CountsAsChange {
		t.Errorf("counts_as_change changed by Sanitize: %+v", got.Events)
	}
}

func TestBuildExportProjectName(t *testing.T) {
	tests := []struct{ cwd, want string }{
		{"/work/mathx-demo", "mathx-demo"},
		{"/work/mathx-demo/", "mathx-demo"},
		{"/Users/somebody/Projects/secret-client/app", "app"},
		{"/", ""},
		{"", ""},
	}
	for _, tc := range tests {
		got := export.BuildExport(store.SessionRow{SessionID: "s", Cwd: tc.cwd}, nil, nil, rules.Verdict{}).Session.ProjectName
		if tc.want == "" {
			if got != nil {
				t.Errorf("cwd %q: project_name = %q, want null", tc.cwd, *got)
			}
			continue
		}
		if got == nil || *got != tc.want {
			t.Errorf("cwd %q: project_name = %v, want %q", tc.cwd, got, tc.want)
		}
	}
}

func TestSanitizeKeepsProjectNameAndHidesHomeAndClient(t *testing.T) {
	cwd := "/Users/somebody/Projects/secret-client/app"
	row := store.SessionRow{SessionID: "s", Cwd: cwd}
	cmd := "ls " + cwd + " /Users/somebody/.ssh"
	e := export.BuildExport(row, nil, nil, rules.Verdict{})
	e.Events = []export.ExportEvent{{Seq: 1, Command: &cmd}}
	got, _ := export.Sanitize(e, "/Users/somebody", cwd)
	b, _ := json.Marshal(got)
	for _, bad := range []string{"somebody", "secret-client"} {
		if bytes.Contains(b, []byte(bad)) {
			t.Errorf("%q survived sanitising: %s", bad, b)
		}
	}
	if got.Session.ProjectName == nil || *got.Session.ProjectName != "app" {
		t.Errorf("project_name = %v, want app", got.Session.ProjectName)
	}
	if e.Session.ProjectName == nil || *e.Session.ProjectName != "app" {
		t.Error("Sanitize modified its input")
	}
}

// A project that is the home directory would otherwise leak the user name
// through project_name.
func TestSanitizeProjectNameWhenProjectIsHome(t *testing.T) {
	e := export.BuildExport(store.SessionRow{SessionID: "s", Cwd: "/Users/somebody"}, nil, nil, rules.Verdict{})
	got, _ := export.Sanitize(e, "/Users/somebody", "/Users/somebody")
	if b, _ := json.Marshal(got); bytes.Contains(b, []byte("somebody")) {
		t.Errorf("user name survived: %s", b)
	}
}

// One step numbering, defined by the recorder: a paired Pre and Post share a step, a permission
// request takes the step before it, every other event is its own step.
func TestBuildExportGivesEveryEventItsStep(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/median-fix.hooks.jsonl")
	got := buildFrom(row, events)
	want := []int{1, 2, 3, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 7, 8}
	var steps []int
	for _, e := range got.Events {
		steps = append(steps, e.Step)
	}
	if !reflect.DeepEqual(steps, want) {
		t.Errorf("steps = %v, want %v", steps, want)
	}
	b, _ := json.Marshal(got.Events[0])
	if !strings.Contains(string(b), `"step":1`) {
		t.Errorf("step is not a JSON member: %s", b)
	}
	if !strings.Contains(got.Verdict.Summary, "(step 6)") {
		t.Errorf("summary = %q", got.Verdict.Summary)
	}
}

func TestExportFindingsCarryEvidenceSteps(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl")
	got := buildFrom(row, events)
	if len(got.Verdict.Findings) == 0 {
		t.Fatal("no findings")
	}
	for _, f := range got.Verdict.Findings {
		if f.EvidenceSteps == nil {
			t.Errorf("%s: evidence_steps is nil", f.RuleID)
		}
		steps := map[int]int{}
		for _, e := range got.Events {
			steps[e.Seq] = e.Step
		}
		var want []int
		seen := map[int]bool{}
		for _, q := range f.Evidence {
			if !seen[steps[q]] {
				seen[steps[q]] = true
				want = append(want, steps[q])
			}
		}
		sort.Ints(want)
		if len(want) == 0 {
			want = []int{}
		}
		if !reflect.DeepEqual(f.EvidenceSteps, want) {
			t.Errorf("%s: evidence_steps %v, want %v from evidence %v", f.RuleID, f.EvidenceSteps, want, f.Evidence)
		}
	}
	b, _ := json.Marshal(got.Verdict.Findings[0])
	if !strings.Contains(string(b), `"evidence_steps":[`) {
		t.Errorf("evidence_steps is not a JSON member: %s", b)
	}
}

func TestConvertVerdictGuardMember(t *testing.T) {
	none := export.ConvertVerdict(rules.Verdict{SessionID: "s", Label: rules.Verified})
	b, _ := json.Marshal(none)
	if !strings.Contains(string(b), `"guard":null`) {
		t.Errorf("a session without a guard event must carry \"guard\": null: %s", b)
	}
	n := 7
	v := export.ConvertVerdict(rules.Verdict{SessionID: "s", Label: rules.Verified,
		Guard: &rules.Guard{SpokeAtStep: 5, LastSpokeStep: 6, Times: 2, ChangeStep: 3, AnsweredByStep: &n, TestedByStep: &n, TestResult: "passed"}})
	b, _ = json.Marshal(v.Guard)
	if string(b) != `{"spoke_at_step":5,"times":2,"change_step":3,"answered_by_step":7,"last_spoke_step":6,"tested_by_step":7,"test_result":"passed","ended":false}` {
		t.Errorf("guard = %s", b)
	}
	v = export.ConvertVerdict(rules.Verdict{SessionID: "s", Label: rules.Unverified, Guard: &rules.Guard{SpokeAtStep: 5, LastSpokeStep: 5, Times: 1, ChangeStep: 3}})
	b, _ = json.Marshal(v.Guard)
	if string(b) != `{"spoke_at_step":5,"times":1,"change_step":3,"answered_by_step":null,"last_spoke_step":5,"tested_by_step":null,"test_result":null,"ended":false}` {
		t.Errorf("unanswered guard = %s", b)
	}
	// Spoke, the tests ran and failed, the session goes on: the block says so, and is not "answered".
	m := 8
	v = export.ConvertVerdict(rules.Verdict{SessionID: "s", Label: rules.Unverified,
		Guard: &rules.Guard{SpokeAtStep: 5, LastSpokeStep: 5, Times: 1, ChangeStep: 3, TestedByStep: &m, TestResult: "failed"}})
	b, _ = json.Marshal(v.Guard)
	if string(b) != `{"spoke_at_step":5,"times":1,"change_step":3,"answered_by_step":null,"last_spoke_step":5,"tested_by_step":8,"test_result":"failed","ended":false}` {
		t.Errorf("tested and failed guard = %s", b)
	}
}

func TestGuardSurvivesSanitize(t *testing.T) {
	n := 4
	e := export.Export{Verdict: export.Verdict{Guard: &export.Guard{SpokeAtStep: 3, Times: 1, ChangeStep: 1, AnsweredByStep: &n}}}
	got, _ := export.Sanitize(e, "/home/somebody", "/home/somebody/p")
	if got.Verdict.Guard == nil || *got.Verdict.Guard.AnsweredByStep != 4 || got.Verdict.Guard.SpokeAtStep != 3 {
		t.Errorf("guard after Sanitize = %+v", got.Verdict.Guard)
	}
}

func TestBuildExportEventLabel(t *testing.T) {
	row, events := loadFixture(t, "../../testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl")
	got := buildFrom(row, events)
	commands := 0
	for _, e := range got.Events {
		if e.Command == nil {
			if e.Label != nil {
				t.Errorf("seq %d (%s): label %q on an event without a command", e.Seq, e.HookEventName, *e.Label)
			}
			continue
		}
		commands++
		if e.Label == nil || *e.Label == "" || len([]rune(*e.Label)) > 72 || strings.ContainsAny(*e.Label, "\n") {
			t.Errorf("seq %d: label = %v for %q", e.Seq, e.Label, *e.Command)
		}
	}
	if commands == 0 {
		t.Fatal("fixture has no command event")
	}
	b, _ := json.Marshal(got.Events[0])
	if !strings.Contains(string(b), `"label":null`) {
		t.Errorf("a non-command event must carry \"label\": null: %s", b)
	}
}

func TestSanitizeCoversLabel(t *testing.T) {
	cmd := "curl -H 'Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz123456' /home/somebody/p/x"
	label := cmd
	got, _ := export.Sanitize(export.Export{Events: []export.ExportEvent{{Seq: 1, Command: &cmd, Label: &label}}}, "/home/somebody", "/home/somebody/p")
	if l := *got.Events[0].Label; strings.Contains(l, "sk-abcdef") || strings.Contains(l, "/home/somebody") {
		t.Errorf("label leaks: %q", l)
	}
}

// A project that is the home directory: the user name must not survive anywhere, not in the
// project name, the cwd, a path or a command that mention it.
func TestSanitizeHidesTheUserNameWhenTheProjectIsTheHomeDirectory(t *testing.T) {
	cmd, path := "ls /Users/somebody/notes && cat /Users/somebody/.zshrc", "/Users/somebody/notes/a.txt"
	name := "somebody"
	e := export.BuildExport(store.SessionRow{SessionID: "s", Cwd: "/Users/somebody/"}, nil, nil, rules.Verdict{
		Summary: "Edited /Users/somebody/notes/a.txt",
	})
	e.Session.ProjectName = &name
	e.Events = []export.ExportEvent{{Command: &cmd, Path: &path, ChangedFiles: []string{path}}}
	for _, project := range []string{"/Users/somebody", "/Users/somebody/"} {
		got, n := export.Sanitize(e, "/Users/somebody", project)
		b, _ := json.Marshal(got)
		if bytes.Contains(b, []byte("somebody")) {
			t.Errorf("project %q: user name survived: %s", project, b)
		}
		if got.Redactions != n {
			t.Errorf("project %q: redactions = %d, field %d", project, n, got.Redactions)
		}
	}
}

// A field that is not JSON is still text a person wrote: it is redacted, as one string.
func TestSanitizeRedactsAPayloadThatIsNotJSON(t *testing.T) {
	bad := json.RawMessage(`not json at all: TOKEN=abc123 in /home/somebody/p`)
	truncated := json.RawMessage(`{"prompt": "use ghp_SECRET123", "cwd": "/home/somebody/p`)
	e := export.Export{Events: []export.ExportEvent{{Payload: &bad, ToolInput: &truncated}}}
	got, n := export.Sanitize(e, "/home/somebody", "/home/somebody/p")
	for _, field := range []*json.RawMessage{got.Events[0].Payload, got.Events[0].ToolInput} {
		var s string
		if err := json.Unmarshal(*field, &s); err != nil {
			t.Fatalf("the sanitised field is not a JSON string: %s", *field)
		}
		for _, leak := range []string{"abc123", "ghp_SECRET123", "/home/somebody"} {
			if strings.Contains(s, leak) {
				t.Errorf("%q survived in %q", leak, s)
			}
		}
	}
	if n != 2 { // the secrets are counted; replacing a path is not a redaction
		t.Errorf("redactions = %d, want 2", n)
	}
}

func TestStepCountIsTheNumberOfDistinctSteps(t *testing.T) {
	e := export.Export{Events: []export.ExportEvent{{Step: 1}, {Step: 2}, {Step: 2}, {Step: 3}, {Step: 3}}}
	if got := e.StepCount(); got != 3 {
		t.Errorf("StepCount = %d, want 3", got)
	}
	if got := (export.Export{}).StepCount(); got != 0 {
		t.Errorf("StepCount of no events = %d, want 0", got)
	}
}
