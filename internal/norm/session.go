package norm

import (
	"encoding/json"
	"path/filepath"
	"sort"
	"strings"

	"github.com/jacoboi33/telltale/internal/store"
	"github.com/jacoboi33/telltale/internal/tree"
)

// TakesSnapshot reports whether `telltale record` captures a working-tree
// snapshot on this hook event.
func TakesSnapshot(hookEventName string) bool {
	switch hookEventName {
	case "SessionStart", "UserPromptSubmit", "PostToolUse", "Stop", GuardEventName:
		return true
	}
	return false
}

// IsChange reports whether the event changed files in the working tree: an
// applied edit made with an edit tool, or a command whose snapshot differs
// from the one before it.
func IsChange(e NormEvent) bool { return e.Applied || e.CountsAsChange }

// ClassifySession classifies a whole session. It is ClassifyEvent for each
// event plus what needs the events around it: which files each snapshot
// shows as changed since the previous snapshot, and which commands count as
// a change. The result is in ascending seq order; events is not modified.
func ClassifySession(events []store.Event) []NormEvent {
	sorted := append([]store.Event(nil), events...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Seq < sorted[j].Seq })
	out := make([]NormEvent, len(sorted))
	for i, e := range sorted {
		out[i] = ClassifyEvent(e)
	}

	var prev *tree.Snapshot
	prevAt := -1 // index in out of the event that gave prev
	for i := range out {
		n := &out[i]
		if !TakesSnapshot(n.HookEventName) || n.TreeState == nil {
			continue
		}
		cur, err := tree.Parse(*n.TreeState)
		if err != nil {
			continue
		}
		n.HasTree = true
		if prev != nil {
			paths := tree.Diff(prev, cur)
			for j, p := range paths {
				paths[j] = cur.ProjectPath(p)
			}
			sort.Strings(paths)
			n.ChangedFiles = paths
			if n.HookEventName == "PostToolUse" && n.Classification == ClassCommand {
				if fresh := withoutEdited(paths, out[prevAt+1:i]); len(fresh) > 0 {
					classifyCommandChange(n, noGap(out[prevAt+1:i]))
				}
			}
		}
		prev, prevAt = cur, i
	}
	return out
}

// noGap reports whether every event that takes a snapshot between two
// snapshots is absent, so the later snapshot follows the earlier one directly.
func noGap(between []NormEvent) bool {
	for _, e := range between {
		if TakesSnapshot(e.HookEventName) {
			return false
		}
	}
	return true
}

// classifyCommandChange decides how a command whose snapshot shows changed
// files counts, from its segments (SplitSegments):
//
//   - not a test run: a change;
//   - only a test run (one segment): its files are test artefacts, such as
//     coverage files and caches, and are not a change, provided its snapshot
//     directly follows the previous one (otherwise nothing shows the files
//     came from the test, and they count);
//   - several segments with the test run last: a change, and the tests ran
//     after it, so they cover it;
//   - several segments with the test run earlier: a change, and OrderUnknown.
func classifyCommandChange(n *NormEvent, adjacent bool) {
	if !n.IsTestRun || n.Command == nil {
		n.CountsAsChange = true
		return
	}
	segs := SplitSegments(*n.Command)
	if len(segs) <= 1 {
		n.CountsAsChange = !adjacent
		return
	}
	n.CountsAsChange = true
	last := -1
	for i, s := range segs {
		if IsTestRun(s, DefaultTestPatterns) {
			last = i
		}
	}
	n.OrderUnknown = last != len(segs)-1
}

// withoutEdited drops the paths that an applied edit in between touched, so a
// file changed through an edit tool is not counted again for the command that
// follows. Paths are project-relative on both sides.
func withoutEdited(paths []string, between []NormEvent) []string {
	edited := map[string]bool{}
	for _, e := range between {
		if !e.Applied || e.Path == nil {
			continue
		}
		edited[projectRelative(*e.Path, eventCwd(e))] = true
	}
	var out []string
	for _, p := range paths {
		if !edited[p] {
			out = append(out, p)
		}
	}
	return out
}

// eventCwd is the cwd the event's payload carried, or "" when unavailable.
func eventCwd(e NormEvent) string {
	var p struct {
		Cwd string `json:"cwd"`
	}
	if json.Unmarshal(e.RawPayload, &p) != nil || !filepath.IsAbs(p.Cwd) {
		return ""
	}
	return p.Cwd
}

// projectRelative makes path relative to cwd when it lies inside it, and
// returns it cleaned otherwise.
func projectRelative(path, cwd string) string {
	if cwd != "" && filepath.IsAbs(path) {
		if rel, err := filepath.Rel(cwd, path); err == nil && rel != ".." && !strings.HasPrefix(rel, "../") {
			return filepath.ToSlash(rel)
		}
	}
	return filepath.ToSlash(filepath.Clean(path))
}
