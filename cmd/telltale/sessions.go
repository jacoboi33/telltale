package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
)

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
