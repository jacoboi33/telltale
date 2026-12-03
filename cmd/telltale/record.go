package main

import (
	"encoding/json"
	"fmt"
	"io"
	"path/filepath"
	"time"

	"github.com/jacoboi33/telltale/internal/hook"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/store"
	"github.com/jacoboi33/telltale/internal/tree"
)

// treeTimeout is the hard limit on taking a working-tree snapshot.
const treeTimeout = 1500 * time.Millisecond

// captureTree takes the snapshot of the git work tree containing dir, or
// returns nil when it is unavailable. Tests replace it.
var captureTree = func(dir string) *tree.Snapshot { return tree.Capture(dir, treeTimeout) }

// unavailable is stored as the cwd when Kiro sent none.
const unavailable = "unavailable"

// recorded is the outcome of storing one payload.
type recorded struct {
	st      *store.Store
	payload hook.Payload
	seq     int
	tree    *string // the snapshot stored with the event; nil when unavailable
}

// dbPath is where a project's recordings live.
func dbPath(projectRoot string) string {
	return filepath.Join(projectRoot, ".telltale", "telltale.db")
}

// ingest reads one hook payload from stdin and stores it. The project root
// comes from the payload's cwd when that is an absolute path; fallbackDir is
// used when the payload carries none, a relative one, or cannot be parsed. Bad input becomes a reject row and
// (nil, nil) is returned. A non-nil error means the database could not be
// opened or written. On success the caller must close rec.st.
func ingest(stdin io.Reader, fallbackDir string) (*recorded, error) {
	raw, err := io.ReadAll(stdin)
	if err != nil {
		return nil, fmt.Errorf("read stdin: %w", err)
	}
	p, perr := hook.ParsePayload(raw)
	root := fallbackDir
	// Only an absolute cwd names a project; a relative one would resolve against wherever the hook
	// runs, so it is treated like a missing one (and stored as sent).
	if filepath.IsAbs(p.Cwd) {
		root = p.Cwd
	} else if p.Cwd == "" && perr == nil {
		p.Cwd = unavailable
	}
	if perr != nil {
		// A payload that is valid JSON but incomplete may still name a project.
		var partial struct {
			Cwd string `json:"cwd"`
		}
		if json.Unmarshal(raw, &partial) == nil && filepath.IsAbs(partial.Cwd) {
			root = partial.Cwd
		}
	}
	// git runs while the database opens; the longer of the two is the wall time.
	var snapshot func() *string
	if perr == nil {
		snapshot = startSnapshot(p)
	}
	st, err := store.Open(dbPath(root))
	if err != nil {
		return nil, err
	}
	if perr != nil {
		defer st.Close()
		return nil, st.RecordReject(raw, perr.Error())
	}
	treeState := snapshot()
	seq, err := st.RecordEventWithTree(p, raw, treeState)
	if err != nil {
		st.Close()
		return nil, err
	}
	return &recorded{st: st, payload: p, seq: seq, tree: treeState}, nil
}

// startSnapshot decides the working-tree snapshot for an event and returns a
// function that waits for it. Events that take none, and events whose cwd is
// unknown, give nil (unavailable). A telltale_tree_state member in the payload,
// a test hook Kiro never sends, is used instead of running git; a value that
// is not a snapshot gives nil.
func startSnapshot(p hook.Payload) func() *string {
	none := func() *string { return nil }
	if !norm.TakesSnapshot(p.HookEventName) {
		return none
	}
	if p.TreeState != nil {
		var v *string
		if s, err := tree.Parse(string(p.TreeState)); err == nil {
			j := s.JSON()
			v = &j
		}
		return func() *string { return v }
	}
	if !filepath.IsAbs(p.Cwd) {
		return none
	}
	done := make(chan *string, 1)
	go func() {
		var v *string
		if s := captureTree(p.Cwd); s != nil {
			j := s.JSON()
			v = &j
		}
		done <- v
	}()
	return func() *string { return <-done }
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
