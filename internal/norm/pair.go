package norm

import (
	"sort"

	"github.com/jacoboi33/telltale/internal/store"
)

// Pairing records that the PreToolUse at PreSeq was matched to the
// PostToolUse at PostSeq.
type Pairing struct {
	PreSeq  int
	PostSeq int
}

type pairKey struct{ tool, input string }

// PairEvents matches each PostToolUse to the oldest unpaired PreToolUse with
// the same tool name and canonical tool_input JSON. Events without a tool name
// or tool input are never paired, because equality cannot be shown. Other
// event kinds, including PermissionRequest, are ignored. Pairings are returned
// in ascending PostSeq order.
func PairEvents(events []store.Event) []Pairing {
	sorted := make([]store.Event, len(events))
	copy(sorted, events)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Seq < sorted[j].Seq })

	pending := map[pairKey][]int{}
	var out []Pairing
	for _, e := range sorted {
		if e.ToolName == nil || e.ToolInputJSON == nil {
			continue
		}
		k := pairKey{*e.ToolName, *e.ToolInputJSON}
		switch e.HookEventName {
		case "PreToolUse":
			pending[k] = append(pending[k], e.Seq)
		case "PostToolUse":
			if q := pending[k]; len(q) > 0 {
				out = append(out, Pairing{PreSeq: q[0], PostSeq: e.Seq})
				pending[k] = q[1:]
			}
		}
	}
	return out
}
