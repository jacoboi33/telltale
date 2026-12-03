package main

import (
	"encoding/json"
	"fmt"
	"io"
	"path/filepath"

	"github.com/jacoboi33/telltale/internal/hook"
	"github.com/jacoboi33/telltale/internal/store"
)

// unavailable is stored as the cwd when Kiro sent none.
const unavailable = "unavailable"

// recorded is the outcome of storing one payload.
type recorded struct {
	st      *store.Store
	payload hook.Payload
	seq     int
}

// dbPath is where a project's recordings live.
func dbPath(projectRoot string) string {
	return filepath.Join(projectRoot, ".telltale", "telltale.db")
}

// ingest reads one hook payload from stdin and stores it. The project root
// comes from the payload's cwd; fallbackDir is used only when the payload
// carries none or cannot be parsed. Bad input becomes a reject row and
// (nil, nil) is returned. A non-nil error means the database could not be
// opened or written. On success the caller must close rec.st.
func ingest(stdin io.Reader, fallbackDir string) (*recorded, error) {
	raw, err := io.ReadAll(stdin)
	if err != nil {
		return nil, fmt.Errorf("read stdin: %w", err)
	}
	p, perr := hook.ParsePayload(raw)
	root := fallbackDir
	if p.Cwd != "" {
		root = p.Cwd
	} else if perr == nil {
		p.Cwd = unavailable
	}
	if perr != nil {
		// A payload that is valid JSON but incomplete may still name a project.
		var partial struct {
			Cwd string `json:"cwd"`
		}
		if json.Unmarshal(raw, &partial) == nil && partial.Cwd != "" {
			root = partial.Cwd
		}
	}
	st, err := store.Open(dbPath(root))
	if err != nil {
		return nil, err
	}
	if perr != nil {
		defer st.Close()
		return nil, st.RecordReject(raw, perr.Error())
	}
	seq, err := st.RecordEvent(p, raw)
	if err != nil {
		st.Close()
		return nil, err
	}
	return &recorded{st: st, payload: p, seq: seq}, nil
}

// runRecord implements `telltale record`. It prints nothing to stdout, and to
// stderr only when the database cannot be opened or written (exit 1). Bad
// input is stored as a reject and exits 0 so a hook never breaks the agent.
func runRecord(stdin io.Reader, stderr io.Writer, fallbackDir string) int {
	rec, err := ingest(stdin, fallbackDir)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	if rec != nil {
		rec.st.Close()
	}
	return 0
}
