package norm

import "sort"

// Steps numbers the events of a session the way people read it. Events are taken in seq
// order and numbered from 1. A PreToolUse and its PostToolUse (a Pairing) share one step,
// the number of the PreToolUse; every other event is its own step. A PermissionRequest
// does not start a step: the viewer shows it inside the tool step it belongs to, so it
// takes the number of the step before it (the first step when none comes before).
//
// A pairing that the events do not support (a missing event, a post before its pre, an
// event already paired) is ignored. The result maps seq to step number.
func Steps(events []NormEvent, pairings []Pairing) map[int]int {
	sorted := append([]NormEvent(nil), events...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Seq < sorted[j].Seq })
	byName := make(map[int]string, len(sorted))
	for _, e := range sorted {
		byName[e.Seq] = e.HookEventName
	}
	postOf := map[int]int{}
	folded := map[int]bool{}
	for _, p := range pairings {
		if byName[p.PreSeq] != "PreToolUse" || byName[p.PostSeq] != "PostToolUse" || p.PreSeq >= p.PostSeq {
			continue
		}
		if _, used := postOf[p.PreSeq]; used || folded[p.PostSeq] {
			continue
		}
		postOf[p.PreSeq] = p.PostSeq
		folded[p.PostSeq] = true
	}

	out := make(map[int]int, len(sorted))
	n := 0
	var permissions []int
	for _, e := range sorted {
		switch {
		case e.HookEventName == "PermissionRequest":
			permissions = append(permissions, e.Seq)
			continue
		case folded[e.Seq]:
			continue
		}
		n++
		out[e.Seq] = n
		if post, ok := postOf[e.Seq]; ok {
			out[post] = n
		}
	}
	for _, seq := range permissions {
		step := 1
		for _, e := range sorted {
			if e.Seq < seq && !folded[e.Seq] && e.HookEventName != "PermissionRequest" {
				step = out[e.Seq]
			}
		}
		out[seq] = step
	}
	return out
}
