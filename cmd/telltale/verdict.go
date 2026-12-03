package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

// exitUnverified is the exit code for an UNVERIFIED session.
const exitUnverified = 3

// verdictFinding and verdictOutput are the --json shape.
type verdictFinding struct {
	RuleID      string `json:"rule_id"`
	Explanation string `json:"explanation"`
	Severity    string `json:"severity"`
	Evidence    []int  `json:"evidence"`
}

type verdictOutput struct {
	Verdict   string           `json:"verdict"`
	SessionID string           `json:"session_id"`
	Summary   string           `json:"summary"`
	Findings  []verdictFinding `json:"findings"`
	ExitCode  int              `json:"exit_code"`
}

// runVerdict implements `telltale verdict [--session ID] [--json]`. The
// project is the one at projectDir. It returns 0 for VERIFIED and NO_CHANGES,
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
		out := verdictOutput{Verdict: string(v.Label), SessionID: v.SessionID, Summary: v.Summary,
			Findings: []verdictFinding{}, ExitCode: code}
		for _, f := range v.Findings {
			ev := f.Evidence
			if ev == nil {
				ev = []int{}
			}
			out.Findings = append(out.Findings, verdictFinding{f.RuleID, f.Explanation, string(f.Severity), ev})
		}
		b, err := json.MarshalIndent(out, "", "  ")
		if err != nil {
			fmt.Fprintf(stderr, "telltale: %v\n", err)
			return 1
		}
		fmt.Fprintf(stdout, "%s\n", b)
		return code
	}
	fmt.Fprintf(stdout, "%s\n%s\n", v.Label, v.Summary)
	for _, f := range v.Findings {
		fmt.Fprintf(stdout, "[%s] %s (events: %s)\n", f.RuleID, f.Explanation, joinInts(f.Evidence))
	}
	return code
}

// computeVerdict loads a session from the project's database and rules on it.
// An empty sessionID selects the most recent session.
func computeVerdict(projectDir, sessionID string) (rules.Verdict, error) {
	l, err := loadSession(projectDir, sessionID)
	return l.verdict, err
}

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
		return loadedSession{}, fmt.Errorf("no session with ID %q", sessionID)
	}
	events, err := st.GetEvents(sessionID)
	if err != nil {
		return loadedSession{}, err
	}
	l.events = make([]norm.NormEvent, len(events))
	for i, e := range events {
		l.events[i] = norm.ClassifyEvent(e)
	}
	l.pairings = norm.PairEvents(events)
	l.verdict = rules.RunVerdictIn(sessionID, l.row.Cwd, l.events, l.pairings)
	return l, nil
}

func joinInts(n []int) string {
	s := ""
	for i, v := range n {
		if i > 0 {
			s += ", "
		}
		s += fmt.Sprint(v)
	}
	return s
}
