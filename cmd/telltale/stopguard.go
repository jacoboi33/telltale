package main

import (
	"fmt"
	"io"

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

	msg, err := guard(rec.st, rec.payload.SessionID)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 0
	}
	if msg == "" {
		return 0
	}
	fmt.Fprintln(stderr, msg)
	return 1
}

// guard returns the warning to show, or "" when the agent may stop. When it
// returns a warning it has already recorded it in stop_guards.
func guard(st *store.Store, sessionID string) (string, error) {
	events, err := st.GetEvents(sessionID)
	if err != nil {
		return "", err
	}
	norms := make([]norm.NormEvent, len(events))
	maxEdit := 0
	for i, e := range events {
		norms[i] = norm.ClassifyEvent(e)
		if norms[i].Classification == norm.ClassEdit && norms[i].Applied && e.Seq > maxEdit {
			maxEdit = e.Seq
		}
	}
	v := rules.RunVerdict(sessionID, norms, norm.PairEvents(events))
	if v.Label != rules.Unverified {
		return "", nil
	}
	g, err := st.GetStopGuard(sessionID)
	if err != nil {
		return "", err
	}
	if g != nil && (g.WarnCount >= maxWarnings || maxEdit <= g.LastWarnedEditSeq) {
		return "", nil
	}
	if err := st.UpsertStopGuard(sessionID, maxEdit); err != nil {
		return "", err
	}
	return "telltale: " + v.Summary + " Run the tests before you finish.", nil
}
