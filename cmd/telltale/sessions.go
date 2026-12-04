package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
)

// runSessions implements `telltale sessions [--json]`: one line per session,
// newest first, with its step count as the export counts steps. A project with nothing recorded prints no session, and says why on stderr (exit code 0).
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
	if len(listing) == 0 {
		// Exit code and stdout stay as they were (nothing, or `[]` with --json); the reason goes to stderr.
		fmt.Fprintf(stderr, "telltale: %v\n", nothingRecorded(projectDir))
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
		word := "steps"
		if s.Steps == 1 {
			word = "step"
		}
		fmt.Fprintf(stdout, "%s  %s  %d %s  %s\n", s.SessionID, s.StartTime, s.Steps, word, s.Verdict)
	}
	return 0
}
