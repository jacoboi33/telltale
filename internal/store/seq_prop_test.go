package store

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/jacoboi33/telltale/internal/hook"
	"pgregory.net/rapid"
)

// recordConcurrently records counts[session] events per session, one goroutine
// per event, all released together.
func recordConcurrently(t *rapid.T, s *Store, counts map[string]int) {
	var wg sync.WaitGroup
	start := make(chan struct{})
	errs := make(chan error, 256)
	for session, n := range counts {
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				p := hook.Payload{SessionID: session, HookEventName: "Stop", Cwd: "/p"}
				if _, err := s.RecordEvent(p, []byte(`{}`)); err != nil {
					errs <- err
				}
			}()
		}
	}
	close(start)
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("RecordEvent: %v", err)
	}
}

func seqsOf(t *rapid.T, s *Store, session string) []int {
	rows, err := s.db.Query(`SELECT seq FROM events WHERE session_id = ? ORDER BY seq`, session)
	if err != nil {
		t.Fatalf("query: %v", err)
	}
	defer rows.Close()
	var seqs []int
	for rows.Next() {
		var q int
		if err := rows.Scan(&q); err != nil {
			t.Fatalf("scan: %v", err)
		}
		seqs = append(seqs, q)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows: %v", err)
	}
	return seqs
}

func assertGapless(t *rapid.T, got []int, n int) {
	if len(got) != n {
		t.Fatalf("got %d seqs, want %d: %v", len(got), n, got)
	}
	for i, q := range got {
		if q != i+1 {
			t.Fatalf("seqs not exactly 1..%d: %v", n, got)
		}
	}
}

func openRapid(t *testing.T) (*Store, func()) {
	dir, err := os.MkdirTemp("", "telltale-prop")
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(filepath.Join(dir, ".telltale", "telltale.db"))
	if err != nil {
		os.RemoveAll(dir)
		t.Fatal(err)
	}
	return s, func() { s.Close(); os.RemoveAll(dir) }
}

// P1: concurrent records for one session get exactly seq 1..N.
func TestPropSeqOneSession(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		n := rapid.IntRange(5, 50).Draw(rt, "n")
		s, cleanup := openRapid(t)
		defer cleanup()
		recordConcurrently(rt, s, map[string]int{"sess": n})
		assertGapless(rt, seqsOf(rt, s, "sess"), n)
	})
}

// P1: two sessions recorded at the same time each get their own 1..N.
func TestPropSeqTwoSessions(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		n1 := rapid.IntRange(5, 50).Draw(rt, "n1")
		n2 := rapid.IntRange(5, 50).Draw(rt, "n2")
		s, cleanup := openRapid(t)
		defer cleanup()
		recordConcurrently(rt, s, map[string]int{"one": n1, "two": n2})
		assertGapless(rt, seqsOf(rt, s, "one"), n1)
		assertGapless(rt, seqsOf(rt, s, "two"), n2)
	})
}
