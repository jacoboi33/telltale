package export

import (
	"encoding/json"
	"path"
	"sort"
	"strings"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

// SchemaVersion is the export format version.
const SchemaVersion = 1

// ToolVersion is the telltale version, printed by `telltale version` and written
// to the export's tool field. Override it at build time with
// -ldflags "-X github.com/jacoboi33/telltale/internal/export.ToolVersion=1.2.3".
var ToolVersion = "0.1.0"

// BuildExport assembles the export for one session from already normalised
// events. ExportedAt is set to the current time; callers that need a fixed
// value overwrite it. Events are sorted by seq. Fields Kiro did not send are
// nil, never defaulted.
func BuildExport(session store.SessionRow, events []norm.NormEvent, pairings []norm.Pairing, verdict rules.Verdict) Export {
	sorted := make([]norm.NormEvent, len(events))
	copy(sorted, events)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Seq < sorted[j].Seq })

	out := Export{
		SchemaVersion: SchemaVersion,
		ExportedAt:    time.Now().UTC().Truncate(time.Microsecond),
		Tool:          ToolInfo{Name: "telltale", Version: ToolVersion},
		Session: SessionSummary{
			SessionID:  session.SessionID,
			Cwd:        session.Cwd,
			FirstSeen:  session.FirstSeen,
			LastSeen:   session.FirstSeen,
			EventCount: len(sorted),
		},
		Events:   make([]ExportEvent, 0, len(sorted)),
		Pairings: make([]Pairing, 0, len(pairings)),
		Verdict:  ConvertVerdict(verdict),
	}
	if name := path.Base(strings.TrimRight(session.Cwd, "/")); session.Cwd != "" && name != "/" && name != "." {
		out.Session.ProjectName = &name
	}
	if n := len(sorted); n > 0 {
		out.Session.LastSeen = sorted[n-1].ArrivedAt
	}
	steps := norm.Steps(sorted, pairings)
	for _, n := range sorted {
		ev := convertEvent(n, session.Cwd)
		ev.Step = steps[n.Seq]
		out.Events = append(out.Events, ev)
	}
	for _, p := range pairings {
		out.Pairings = append(out.Pairings, Pairing{PreSeq: p.PreSeq, PostSeq: p.PostSeq})
	}
	return out
}

// ConvertVerdict gives the export form of a verdict. `telltale verdict --json`
// prints it as is, so it has the shape of the export's "verdict" member.
func ConvertVerdict(v rules.Verdict) Verdict {
	out := Verdict{
		VerdictLabel: string(v.Label),
		SessionID:    v.SessionID,
		Summary:      v.Summary,
		Findings:     make([]Finding, 0, len(v.Findings)),
	}
	for _, f := range v.Findings {
		out.Findings = append(out.Findings, Finding{
			RuleID:        f.RuleID,
			Explanation:   f.Explanation,
			Severity:      string(f.Severity),
			Evidence:      append([]int{}, f.Evidence...),
			EvidenceSteps: append([]int{}, f.EvidenceSteps...),
		})
	}
	if g := v.Guard; g != nil {
		out.Guard = &Guard{SpokeAtStep: g.SpokeAtStep, LastSpokeStep: g.LastSpokeStep, Times: g.Times, ChangeStep: g.ChangeStep, Ended: g.Ended}
		if g.AnsweredByStep != nil {
			n := *g.AnsweredByStep
			out.Guard.AnsweredByStep = &n
		}
		if g.TestedByStep != nil {
			n := *g.TestedByStep
			out.Guard.TestedByStep = &n
		}
		if g.TestResult != "" {
			r := g.TestResult
			out.Guard.TestResult = &r
		}
	}
	return out
}

func convertEvent(n norm.NormEvent, cwd string) ExportEvent {
	ev := ExportEvent{
		Seq:            n.Seq,
		ArrivedAt:      n.ArrivedAt,
		HookEventName:  n.HookEventName,
		Kind:           EventKind(n.Kind),
		ToolName:       n.ToolName,
		ToolResponse:   n.ToolResponse,
		Classification: string(n.Classification),
		Applied:        n.Applied,
		IsTestRun:      n.IsTestRun,
		ExitCode:       n.ExitCode,
		IsCached:       n.IsCached,
		TestOutcome:    outcomePtr(n.TestOutcome),
		ChangedFiles:   copyStrings(n.ChangedFiles),
		CountsAsChange: n.CountsAsChange,
		Path:           n.Path,
		Command:        n.Command,
		Label:          n.Label,
	}
	if n.ToolInputJSON != nil {
		ev.ToolInput = canonicalRaw([]byte(*n.ToolInputJSON))
	}
	if len(n.RawPayload) > 0 {
		ev.Payload = canonicalRaw(n.RawPayload)
		var p hook.Payload
		if json.Unmarshal(n.RawPayload, &p) == nil {
			ev.Prompt, ev.Reason = p.Prompt, p.Reason
		}
		if n.Kind == norm.KindGuard {
			var g struct {
				Message *string `json:"message"`
			}
			if json.Unmarshal(n.RawPayload, &g) == nil {
				ev.Message = g.Message
			}
		}
	}
	if n.Applied {
		ev.Diff = editDiff(n, cwd)
	}
	return ev
}

// editDiff returns a unified diff when the edit's input carries both oldStr
// and newStr. Edits that only carry new content (fs_write) have no "before"
// to diff against, so they get nil rather than a guessed diff.
func editDiff(n norm.NormEvent, cwd string) *string {
	if n.ToolInputJSON == nil {
		return nil
	}
	var in struct {
		Path   string  `json:"path"`
		OldStr *string `json:"oldStr"`
		NewStr *string `json:"newStr"`
	}
	if json.Unmarshal([]byte(*n.ToolInputJSON), &in) != nil || in.OldStr == nil || in.NewStr == nil {
		return nil
	}
	path := in.Path
	if cwd != "" {
		path = strings.TrimPrefix(path, strings.TrimSuffix(cwd, "/")+"/")
	}
	d := UnifiedDiff(path, *in.OldStr, *in.NewStr)
	if d == "" {
		return nil
	}
	return &d
}

// canonicalRaw returns b in the form json.Marshal would write it (compact,
// HTML-escaped), so marshalling an Export and reading it back is lossless.
// Input that is not valid JSON is kept as a JSON string of its text.
func canonicalRaw(b []byte) *json.RawMessage {
	c, err := json.Marshal(json.RawMessage(b))
	if err != nil {
		c, _ = json.Marshal(string(b))
	}
	r := json.RawMessage(c)
	return &r
}

// copyStrings copies a slice, keeping nil (unknown) apart from empty (none).
func copyStrings(in []string) []string {
	if in == nil {
		return nil
	}
	return append([]string{}, in...)
}

func outcomePtr(o norm.Outcome) *string {
	if o == norm.Unavailable {
		return nil
	}
	s := string(o)
	return &s
}

// StepCount is the number of steps of the session: the distinct `step` values of its events. A
// paired before/after counts once, and a permission request counts with the step it belongs to.
// The session listing uses it, so the menu and the page count the same thing.
func (e Export) StepCount() int {
	seen := make(map[int]struct{}, len(e.Events))
	for _, ev := range e.Events {
		seen[ev.Step] = struct{}{}
	}
	return len(seen)
}
