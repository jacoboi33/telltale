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
				fresh := withoutEdited(paths, out[prevAt+1:i])
				n.CountsAsChange = len(fresh) > 0
			}
		}
		prev, prevAt = cur, i
	}
	return out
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
