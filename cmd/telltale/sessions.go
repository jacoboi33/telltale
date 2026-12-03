package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/jacoboi33/telltale/internal/store"
)

// sessionListing is one session in the `sessions --json` array.
type sessionListing struct {
	SessionID  string `json:"session_id"`
	StartTime  string `json:"start_time"`
	EventCount int    `json:"event_count"`
	Verdict    string `json:"verdict"`
}

// verdictUnknown labels a session that has no events to rule on.
const verdictUnknown = "UNKNOWN"

// runSessions implements `telltale sessions [--json]`: one line per session,
// newest first. A project with no database has no sessions and prints nothing.
func runSessions(args []string, stdout, stderr io.Writer, projectDir string) int {
	fs := flag.NewFlagSet("sessions", flag.ContinueOnError)
	fs.SetOutput(stderr)
	asJSON := fs.Bool("json", false, "print a JSON array instead of text")
	if err := fs.Parse(args); err != nil {
		return 1
	}
	listing, err := listSessions(projectDir)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	if *asJSON {
		b, err := json.MarshalIndent(listing, "", "  ")
		if err != nil {
			fmt.Fprintf(stderr, "telltale: %v\n", err)
			return 1
		}
		fmt.Fprintf(stdout, "%s\n", b)
		return 0
	}
	for _, s := range listing {
		fmt.Fprintf(stdout, "%s  %s  %d  %s\n", s.SessionID, s.StartTime, s.EventCount, s.Verdict)
	}
	return 0
}

func listSessions(projectDir string) ([]sessionListing, error) {
	listing := []sessionListing{}
	path := dbPath(projectDir)
	if _, err := os.Stat(path); err != nil {
		return listing, nil
	}
	st, err := store.Open(path)
	if err != nil {
		return nil, err
	}
	rows, err := st.GetSessions()
	st.Close()
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		label := verdictUnknown
		if r.EventCount > 0 {
			l, err := loadSession(projectDir, r.SessionID)
			if err != nil {
				return nil, err
			}
			label = string(l.verdict.Label)
		}
		listing = append(listing, sessionListing{
			SessionID:  r.SessionID,
			StartTime:  r.FirstSeen.UTC().Format("2006-01-02T15:04:05.000000Z"),
			EventCount: r.EventCount,
			Verdict:    label,
		})
	}
	return listing, nil
}
