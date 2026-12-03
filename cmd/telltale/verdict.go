package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

// exitUnverified is the exit code for an UNVERIFIED session.
const exitUnverified = 3

// runVerdict implements `telltale verdict [--session ID] [--json]`. The
// project is the one at projectDir. With --json, stdout is the verdict object
// of the export (see export.ConvertVerdict) and nothing else. It returns 0 for VERIFIED and NO_CHANGES,
// 3 for UNVERIFIED, and 1 for an unknown session or any other error.
func runVerdict(args []string, stdout, stderr io.Writer, projectDir string) int {
	fs := flag.NewFlagSet("verdict", flag.ContinueOnError)
	fs.SetOutput(stderr)
	sessionID := fs.String("session", "", "session ID (default: most recent session)")
	asJSON := fs.Bool("json", false, "print one JSON object instead of text")
	if err := fs.Parse(args); err != nil {
		return 1
	}
	v, err := computeVerdict(projectDir, *sessionID)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	code := 0
	if v.Label == rules.Unverified {
		code = exitUnverified
	}
	if *asJSON {
		b, err := json.MarshalIndent(export.ConvertVerdict(v), "", "  ")
		if err != nil {
			fmt.Fprintf(stderr, "telltale: %v\n", err)
			return 1
		}
		fmt.Fprintf(stdout, "%s\n", b)
		return code
	}
	fmt.Fprintf(stdout, "%s\n%s\n", v.Label, v.Summary)
	for _, f := range v.Findings {
		fmt.Fprintf(stdout, "[%s] %s%s\n", f.RuleID, f.Explanation, evidenceNote(f.EvidenceSteps))
	}
	return code
}

// computeVerdict loads a session from the project's database and rules on it.
// An empty sessionID selects the most recent session.
func computeVerdict(projectDir, sessionID string) (rules.Verdict, error) {
	l, err := loadSession(projectDir, sessionID)
	return l.verdict, err
}

// errNoSuchSession is wrapped by the error loadSession returns for an ID that was never recorded.
var errNoSuchSession = errors.New("no session")

// loadedSession is everything derived from one session's stored events.
type loadedSession struct {
	row      store.SessionRow
	events   []norm.NormEvent
	pairings []norm.Pairing
	verdict  rules.Verdict
}

// loadSession reads one session from the project's database and normalises
// it. An empty sessionID selects the most recent session.
func loadSession(projectDir, sessionID string) (loadedSession, error) {
	path := dbPath(projectDir)
	if _, err := os.Stat(path); err != nil {
		return loadedSession{}, fmt.Errorf("no recordings found at %s", path)
	}
	st, err := store.Open(path)
	if err != nil {
		return loadedSession{}, err
	}
	defer st.Close()
	sessions, err := st.GetSessions()
	if err != nil {
		return loadedSession{}, err
	}
	var l loadedSession
	found := false
	for i, s := range sessions {
		if sessionID == "" && i == 0 {
			sessionID = s.SessionID
		}
		if s.SessionID == sessionID {
			l.row, found = s, true
		}
	}
	if !found {
		if sessionID == "" {
			return loadedSession{}, fmt.Errorf("no sessions recorded in %s", path)
		}
		return loadedSession{}, fmt.Errorf("%w with ID %q", errNoSuchSession, sessionID)
	}
	events, err := st.GetEvents(sessionID)
	if err != nil {
		return loadedSession{}, err
	}
	l.events = norm.ClassifySession(events)
	l.pairings = norm.PairEvents(events)
	l.verdict = rules.RunVerdictIn(sessionID, l.row.Cwd, l.events, l.pairings)
	return l, nil
}

// evidenceNote names the steps a finding rests on: " (step 4)", " (steps 4, 7)",
// and nothing for a finding with no evidence.
func evidenceNote(steps []int) string {
	switch len(steps) {
	case 0:
		return ""
	case 1:
		return fmt.Sprintf(" (step %d)", steps[0])
	}
	parts := make([]string, len(steps))
	for i, n := range steps {
		parts[i] = fmt.Sprint(n)
	}
	return " (steps " + strings.Join(parts, ", ") + ")"
}
