package norm

import (
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
	"pgregory.net/rapid"
)

func genEvents(t *rapid.T) []store.Event {
	n := rapid.IntRange(0, 40).Draw(t, "n")
	names := []string{"PreToolUse", "PostToolUse", "PermissionRequest", "Stop"}
	tools := []string{"execute_bash", "read_file", ""}
	inputs := []string{`{"a":1}`, `{"a":2}`, ""}
	events := make([]store.Event, n)
	for i := range events {
		events[i] = ev(i+1,
			rapid.SampledFrom(names).Draw(t, "name"),
			rapid.SampledFrom(tools).Draw(t, "tool"),
			rapid.SampledFrom(inputs).Draw(t, "input"))
	}
	return events
}

// P7: each Pre seq and each Post seq appears in at most one pairing.
func TestPairInjective(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		pres, posts := map[int]bool{}, map[int]bool{}
		for _, p := range PairEvents(genEvents(t)) {
			if pres[p.PreSeq] || posts[p.PostSeq] {
				t.Fatalf("event paired twice: %+v", p)
			}
			pres[p.PreSeq], posts[p.PostSeq] = true, true
		}
	})
}

// P8: a Post is never paired with a Pre that comes after it. Also checks that
// paired events have the right hook names and equal tool name and input.
func TestPairCausality(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		events := genEvents(t)
		bySeq := map[int]store.Event{}
		for _, e := range events {
			bySeq[e.Seq] = e
		}
		for _, p := range PairEvents(events) {
			if p.PreSeq >= p.PostSeq {
				t.Fatalf("post precedes pre: %+v", p)
			}
			pre, post := bySeq[p.PreSeq], bySeq[p.PostSeq]
			if pre.HookEventName != "PreToolUse" || post.HookEventName != "PostToolUse" {
				t.Fatalf("wrong event kinds: %+v", p)
			}
			if *pre.ToolName != *post.ToolName || *pre.ToolInputJSON != *post.ToolInputJSON {
				t.Fatalf("mismatched pair: %+v", p)
			}
		}
	})
}
