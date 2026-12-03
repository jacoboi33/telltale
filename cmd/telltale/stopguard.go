package main

import (
	"encoding/json"
	"fmt"
	"io"

	"github.com/jacoboi33/telltale/internal/hook"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

// maxWarnings is how many times one session is blocked.
const maxWarnings = 3

// runStopGuard implements `telltale stop-guard`. It records the Stop event,
// computes the verdict, and returns 1 (Kiro continues the turn) only when the
// session is UNVERIFIED, its edit state has advanced since the last warning,
// and fewer than maxWarnings warnings were issued. Otherwise it is silent and
// returns 0. It never returns 2: Kiro stops without continuing on exit 2.
//
// A database failure returns 0 with a message on stderr. Returning 1 there
// would send Kiro back to work with nothing recorded to ever end the loop.
func runStopGuard(stdin io.Reader, stderr io.Writer, fallbackDir string) int {
	rec, err := ingest(stdin, fallbackDir)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 0
	}
	if rec == nil {
		return 0
	}
	defer rec.st.Close()

	w, err := guard(rec.st, rec.payload.SessionID)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 0
	}
	if w == nil {
		return 0
	}
	fmt.Fprintln(stderr, w.Message)
	if err := recordGuardEvent(rec.st, rec.payload, w, rec.tree); err != nil {
		// The warning matters more than its trace: still exit 1.
		fmt.Fprintf(stderr, "telltale: could not record the warning: %v\n", err)
	}
	return 1
}

// guardWarning is a warning the guard decided to show.
type guardWarning struct {
	Message  string   // the text written to stderr, without the newline
	Findings []string // rule IDs of the verdict's error findings
}

// recordGuardEvent stores the warning as a TelltaleGuard event in the Stop
// payload's session, through the normal store path so it gets the next seq. It
// carries the Stop's snapshot: both are taken within the same moment, and git
// is not run twice inside a hook.
func recordGuardEvent(st *store.Store, stop hook.Payload, w *guardWarning, treeState *string) error {
	findings := w.Findings
	if findings == nil {
		findings = []string{}
	}
	raw, err := json.Marshal(struct {
		HookEventName string   `json:"hook_event_name"`
		SessionID     string   `json:"session_id"`
		Cwd           string   `json:"cwd"`
		Message       string   `json:"message"`
		Findings      []string `json:"findings"`
		Verdict       string   `json:"verdict"`
	}{norm.GuardEventName, stop.SessionID, stop.Cwd, w.Message, findings, string(rules.Unverified)})
	if err != nil {
		return err
	}
	p, err := hook.ParsePayload(raw)
	if err != nil {
		return err
	}
	_, err = st.RecordEventWithTree(p, raw, treeState)
	return err
}

// guard returns the warning to show, or nil when the agent may stop. When it
// returns a warning it has already recorded it in stop_guards.
func guard(st *store.Store, sessionID string) (*guardWarning, error) {
	events, err := st.GetEvents(sessionID)
	if err != nil {
		return nil, err
	}
	norms := norm.ClassifySession(events)
	maxEdit := 0
	for _, n := range norms {
		if norm.IsChange(n) && n.Seq > maxEdit {
			maxEdit = n.Seq
		}
	}
	project := ""
	sessions, err := st.GetSessions()
	if err != nil {
		return nil, err
	}
	for _, r := range sessions {
		if r.SessionID == sessionID {
			project = r.Cwd
		}
	}
	v := rules.RunVerdictIn(sessionID, project, norms, norm.PairEvents(events))
	if v.Label != rules.Unverified {
		return nil, nil
	}
	// Check and write are one transaction: of two Stop hooks at the same moment, one speaks.
	won, err := st.ClaimStopGuard(sessionID, maxEdit, maxWarnings)
	if err != nil {
		return nil, err
	}
	if !won {
		return nil, nil
	}
	message, ids := guardMessage(v)
	return &guardWarning{Message: message, Findings: ids}, nil
}

// guardMessage is the text the guard writes to stderr and the rule IDs of the verdict's error
// findings. It is the first error finding's sentence, not the summary: once the guard has
// spoken, the summary also says "Tell-Tale said so ...", which is not news to the agent. An
// UNVERIFIED verdict with no error finding falls back to the summary.
func guardMessage(v rules.Verdict) (string, []string) {
	var ids []string
	first := ""
	for _, f := range v.Findings {
		if f.Severity == rules.SeverityError {
			if first == "" {
				first = f.Explanation
			}
			ids = append(ids, f.RuleID)
		}
	}
	if first == "" {
		first = v.Summary
	}
	return "telltale: " + first + " Run the tests before you finish.", ids
}
