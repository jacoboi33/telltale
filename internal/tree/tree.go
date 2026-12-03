// Package tree takes working-tree snapshots with git and compares them. It is
// the only code that runs git. Parse and Diff are pure; Capture does I/O.
//
// A snapshot is what `git status --porcelain=v1 -z --untracked-files=all`
// lists, plus the size and modification time of each listed path, so a file
// changed by any means (an edit tool, sed, a code generator) shows up.
package tree

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Entry is one path git lists as not clean. Size and MtimeNS are nil when the
// path does not exist on disk (a deleted file).
type Entry struct {
	Path    string `json:"path"`
	Status  string `json:"status"`
	Size    *int64 `json:"size"`
	MtimeNS *int64 `json:"mtime_ns"`
}

// Snapshot is the state of a work tree. Paths are relative to the work tree
// root. Root, when set, is that root as an absolute path. Prefix, when set, is
// the directory the capture ran in, relative to Root and slash-separated, with
// no trailing slash; git reports it, so it is right even when the directory
// was reached through a symbolic link. A clean tree has an empty, non-nil
// Entries.
type Snapshot struct {
	Root    string  `json:"root,omitempty"`
	Prefix  string  `json:"prefix,omitempty"`
	Entries []Entry `json:"entries"`
}

// ProjectPath converts a path relative to the work tree root into one relative
// to the directory the capture ran in. A path outside that directory comes
// back with leading "../" parts. Without a Prefix the path is returned as is.
func (s *Snapshot) ProjectPath(p string) string {
	if s.Prefix == "" {
		return p
	}
	rel, err := filepath.Rel("/"+s.Prefix, "/"+p)
	if err != nil {
		return p
	}
	return filepath.ToSlash(rel)
}

// Parse reads a snapshot from its JSON. It rejects anything that is not an
// object with an "entries" array of entries that have a path.
func Parse(s string) (*Snapshot, error) {
	var raw struct {
		Root    string   `json:"root"`
		Prefix  string   `json:"prefix"`
		Entries *[]Entry `json:"entries"`
	}
	if err := json.Unmarshal([]byte(s), &raw); err != nil {
		return nil, err
	}
	if raw.Entries == nil {
		return nil, errors.New("snapshot has no entries array")
	}
	for _, e := range *raw.Entries {
		if e.Path == "" {
			return nil, errors.New("snapshot entry has no path")
		}
	}
	return &Snapshot{Root: raw.Root, Prefix: raw.Prefix, Entries: *raw.Entries}, nil
}

// JSON encodes the snapshot. A clean tree encodes as {"entries":[]}.
func (s *Snapshot) JSON() string {
	c := *s
	if c.Entries == nil {
		c.Entries = []Entry{}
	}
	b, err := json.Marshal(c)
	if err != nil {
		return `{"entries":[]}`
	}
	return string(b)
}

// Diff returns, sorted, the paths that appeared in cur, disappeared from it,
// or whose size or modification time differ. A change of status alone (a
// file staged with git add) is not a change. It never returns nil.
func Diff(prev, cur *Snapshot) []string {
	before := map[string]Entry{}
	for _, e := range prev.Entries {
		before[e.Path] = e
	}
	changed := map[string]bool{}
	for _, e := range cur.Entries {
		old, ok := before[e.Path]
		if !ok || !sameInt(old.Size, e.Size) || !sameInt(old.MtimeNS, e.MtimeNS) {
			changed[e.Path] = true
		}
		delete(before, e.Path)
	}
	for p := range before {
		changed[p] = true
	}
	out := make([]string, 0, len(changed))
	for p := range changed {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

func sameInt(a, b *int64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// Capture snapshots the git work tree that contains dir. It returns nil, meaning
// unavailable, when dir is not an absolute path inside a work tree, git is
// missing, or git does not finish within timeout. Paths with a .telltale
// component are left out: they are Tell-Tale's own files.
func Capture(dir string, timeout time.Duration) *Snapshot {
	if !filepath.IsAbs(dir) {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	rootCh := make(chan []byte, 1)
	go func() { rootCh <- runGit(ctx, dir, "rev-parse", "--show-toplevel", "--show-prefix") }()
	status := runGit(ctx, dir, "status", "--porcelain=v1", "-z", "--untracked-files=all")
	rootOut := <-rootCh
	if status == nil || rootOut == nil || ctx.Err() != nil {
		return nil
	}
	// rev-parse prints the root, then the prefix (empty at the root).
	lines := strings.Split(string(rootOut), "\n")
	root := strings.TrimRight(lines[0], "\r")
	if root == "" {
		return nil
	}
	prefix := ""
	if len(lines) > 1 {
		prefix = strings.Trim(strings.TrimRight(lines[1], "\r"), "/")
	}
	return &Snapshot{Root: root, Prefix: prefix, Entries: entries(root, status)}
}

// runGit returns git's stdout, or nil when it cannot run or exits non-zero.
// GIT_OPTIONAL_LOCKS=0 keeps `git status` from taking the index lock that the
// agent's own git commands may want.
func runGit(ctx context.Context, dir string, args ...string) []byte {
	cmd := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(), "GIT_OPTIONAL_LOCKS=0")
	cmd.WaitDelay = 100 * time.Millisecond
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return nil
	}
	if out.Len() == 0 {
		return []byte{}
	}
	return out.Bytes()
}

// entries parses the -z porcelain v1 output: records "XY path" separated by
// NUL. For a rename or copy the next record is the original path; it is
// skipped because the new path is listed too.
func entries(root string, out []byte) []Entry {
	list := []Entry{}
	fields := strings.Split(string(out), "\x00")
	for i := 0; i < len(fields); i++ {
		f := fields[i]
		if len(f) < 4 || f[2] != ' ' {
			continue
		}
		status, path := f[:2], f[3:]
		if status[0] == 'R' || status[0] == 'C' || status[1] == 'R' || status[1] == 'C' {
			i++
		}
		if hasTelltaleComponent(path) {
			continue
		}
		e := Entry{Path: path, Status: status}
		if info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(path))); err == nil {
			size, mtime := info.Size(), info.ModTime().UnixNano()
			e.Size, e.MtimeNS = &size, &mtime
		}
		list = append(list, e)
	}
	return list
}

func hasTelltaleComponent(path string) bool {
	for _, c := range strings.Split(path, "/") {
		if c == ".telltale" {
			return true
		}
	}
	return false
}
