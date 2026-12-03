package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
	"github.com/jacoboi33/telltale/internal/tree"
)

// stubCapture replaces the git snapshot for one test. It returns the
// directories it was asked about.
func stubCapture(t *testing.T, snap *tree.Snapshot) *[]string {
	t.Helper()
	var mu sync.Mutex
	var dirs []string
	old := captureTree
	captureTree = func(dir string) *tree.Snapshot {
		mu.Lock()
		defer mu.Unlock()
		dirs = append(dirs, dir)
		return snap
	}
	t.Cleanup(func() { captureTree = old })
	return &dirs
}

func storedTree(t *testing.T, root, sid string) map[int]*string {
	t.Helper()
	st, err := store.Open(dbPath(root))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	events, err := st.GetEvents(sid)
	if err != nil {
		t.Fatal(err)
	}
	m := map[int]*string{}
	for _, e := range events {
		m[e.Seq] = e.TreeState
	}
	return m
}

func TestRecordCapturesASnapshotOnTheFiveEventsOnly(t *testing.T) {
	snap := &tree.Snapshot{Root: "/r", Entries: []tree.Entry{}}
	dirs := stubCapture(t, snap)
	dir := t.TempDir()
	names := []string{"SessionStart", "UserPromptSubmit", "PostToolUse", "Stop", "PreToolUse", "PermissionRequest", "SessionEnd"}
	for _, n := range names {
		if code, _, errs := send(t, "record", dir, event(t, "s1", dir, n, nil)); code != 0 || errs != "" {
			t.Fatalf("%s: code %d stderr %q", n, code, errs)
		}
	}
	got := storedTree(t, dir, "s1")
	for i, n := range names {
		want := i < 4
		if (got[i+1] != nil) != want {
			t.Errorf("%s: tree_state stored = %v, want %v", n, got[i+1] != nil, want)
		}
	}
	if *got[1] != `{"root":"/r","entries":[]}` {
		t.Errorf("tree_state = %s", *got[1])
	}
	if len(*dirs) != 4 {
		t.Errorf("git was run %d times, want 4 (not for Pre, Permission, SessionEnd): %v", len(*dirs), *dirs)
	}
	for _, d := range *dirs {
		if d != dir {
			t.Errorf("snapshot taken in %q, want the payload's cwd %q", d, dir)
		}
	}
}

func TestRecordStoresNullWhenNoSnapshotIsAvailable(t *testing.T) {
	stubCapture(t, nil)
	dir := t.TempDir()
	send(t, "record", dir, event(t, "s1", dir, "PostToolUse", nil))
	if got := storedTree(t, dir, "s1"); got[1] != nil {
		t.Errorf("tree_state = %s, want NULL", *got[1])
	}
}

func TestRecordDoesNotSnapshotWhenCwdIsUnavailable(t *testing.T) {
	dirs := stubCapture(t, &tree.Snapshot{})
	dir := t.TempDir()
	// A payload with no cwd is filed under the working directory; nothing is guessed about its tree.
	send(t, "record", dir, `{"session_id":"s1","hook_event_name":"Stop"}`)
	if len(*dirs) != 0 {
		t.Errorf("git was run for an event with no cwd: %v", *dirs)
	}
	if got := storedTree(t, dir, "s1"); got[1] != nil {
		t.Errorf("tree_state = %s, want NULL", *got[1])
	}
}

func TestRecordTreeStateTestHookReplacesGit(t *testing.T) {
	dirs := stubCapture(t, &tree.Snapshot{Entries: []tree.Entry{{Path: "from-git"}}})
	dir := t.TempDir()
	hook := `{"entries": [{"path": "mathx/median.go", "status": " M", "size": 333, "mtime_ns": 1796277493000000000}]}`
	send(t, "record", dir, event(t, "s1", dir, "PostToolUse", map[string]any{"telltale_tree_state": jsonValue(t, hook)}))
	send(t, "record", dir, event(t, "s1", dir, "Stop", map[string]any{"telltale_tree_state": nil}))
	send(t, "record", dir, event(t, "s1", dir, "Stop", map[string]any{"telltale_tree_state": "garbage"}))
	send(t, "record", dir, event(t, "s1", dir, "Stop", map[string]any{"telltale_tree_state": map[string]any{"nope": 1}}))
	// On an event that takes no snapshot the member is not used.
	send(t, "record", dir, event(t, "s1", dir, "PreToolUse", map[string]any{"telltale_tree_state": jsonValue(t, hook)}))
	if len(*dirs) != 0 {
		t.Errorf("git was run although the payload carried the hook: %v", *dirs)
	}
	got := storedTree(t, dir, "s1")
	want := `{"entries":[{"path":"mathx/median.go","status":" M","size":333,"mtime_ns":1796277493000000000}]}`
	if got[1] == nil || *got[1] != want {
		t.Errorf("hook value stored as %v, want %s", got[1], want)
	}
	for _, seq := range []int{2, 3, 4, 5} {
		if got[seq] != nil {
			t.Errorf("seq %d: a null, garbage or invalid hook value must store NULL, got %s", seq, *got[seq])
		}
	}
	// The raw payload is stored verbatim, hook member included.
	st := openStore(t, dir)
	events, _ := st.GetEvents("s1")
	if !strings.Contains(string(events[0].RawPayload), "telltale_tree_state") {
		t.Errorf("raw payload lost the member: %s", events[0].RawPayload)
	}
}

// The command's snapshot shows a change made by sed, not by an edit tool. The
// guard must see it as an unverified change and warn.
func TestStopGuardWarnsForAShellOnlyChange(t *testing.T) {
	stubCapture(t, nil)
	dir := t.TempDir()
	clean := jsonValue(t, `{"entries":[]}`)
	mod := jsonValue(t, `{"entries":[{"path":"mathx/median.go","status":" M","size":333,"mtime_ns":1}]}`)
	send(t, "record", dir, event(t, "s1", dir, "SessionStart", map[string]any{"telltale_tree_state": clean}))
	send(t, "record", dir, event(t, "s1", dir, "PostToolUse", map[string]any{
		"tool_name": "execute_bash", "tool_input": map[string]any{"command": "sed -i '' s/a/b/ mathx/median.go"},
		"tool_response": "Output:\n\n\nExit Code: 0", "telltale_tree_state": mod}))
	code, _, errs := send(t, "stop-guard", dir, event(t, "s1", dir, "Stop", map[string]any{"telltale_tree_state": mod}))
	if code != 1 {
		t.Fatalf("exit %d, want 1; stderr %q", code, errs)
	}
	want := "telltale: mathx/median.go was changed by a command and no test command was run, so nothing shows the change works. Run the tests before you finish."
	if strings.TrimSpace(errs) != want {
		t.Errorf("stderr = %q, want %q", errs, want)
	}
	// The guard event carries the Stop's snapshot, so the next comparison starts from it.
	got := storedTree(t, dir, "s1")
	if got[3] == nil || got[4] == nil || *got[3] != *got[4] {
		t.Errorf("Stop and guard snapshots: %v %v", got[3], got[4])
	}
	// The same unchanged state does not warn again.
	if code, _, errs := send(t, "stop-guard", dir, event(t, "s1", dir, "Stop", map[string]any{"telltale_tree_state": mod})); code != 0 || errs != "" {
		t.Errorf("second guard: exit %d, stderr %q", code, errs)
	}
	// A later shell change is a new edit state and warns again.
	mod2 := jsonValue(t, `{"entries":[{"path":"mathx/median.go","status":" M","size":999,"mtime_ns":2}]}`)
	send(t, "record", dir, event(t, "s1", dir, "PostToolUse", map[string]any{
		"tool_name": "execute_bash", "tool_input": map[string]any{"command": "sed -i '' s/b/c/ mathx/median.go"},
		"tool_response": "Output:\n\n\nExit Code: 0", "telltale_tree_state": mod2}))
	if code, _, _ := send(t, "stop-guard", dir, event(t, "s1", dir, "Stop", map[string]any{"telltale_tree_state": mod2})); code != 1 {
		t.Errorf("a new shell change must warn again, exit %d", code)
	}
}

// With real git: a repository, a sed -i, and the recorded snapshots tell them apart.
func TestRecordWithRealGit(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Fatal("git is required to run the tests")
	}
	old := captureTree
	captureTree = func(dir string) *tree.Snapshot { return tree.Capture(dir, treeTimeout) }
	t.Cleanup(func() { captureTree = old })

	dir, _ := filepath.EvalSymlinks(t.TempDir())
	run := func(name string, args ...string) {
		cmd := exec.Command(name, args...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s %v: %v\n%s", name, args, err, out)
		}
	}
	if err := os.MkdirAll(filepath.Join(dir, "mathx"), 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "mathx", "median.go")
	if err := os.WriteFile(file, []byte("package mathx\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run("git", "init", "-q")
	run("git", "add", "-A")
	run("git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "x")

	send(t, "record", dir, event(t, "s1", dir, "SessionStart", nil))
	run("sed", "-i.bak", "s/mathx/mathy/", "mathx/median.go")
	send(t, "record", dir, post(t, "s1", dir, "execute_bash", map[string]any{"command": "sed -i.bak s/mathx/mathy/ mathx/median.go"}, "Output:\n\n\nExit Code: 0"))

	l, err := loadSession(dir, "s1")
	if err != nil {
		t.Fatal(err)
	}
	if got := l.events[0].ChangedFiles; got != nil {
		t.Errorf("first snapshot: ChangedFiles = %v, want nil", got)
	}
	got := l.events[1].ChangedFiles
	if len(got) != 2 || got[0] != "mathx/median.go" || got[1] != "mathx/median.go.bak" {
		t.Errorf("ChangedFiles = %v, want the edited file and the backup sed made", got)
	}
	if !l.events[1].CountsAsChange {
		t.Error("the sed command must count as a change")
	}
	if l.verdict.Label != "UNVERIFIED" {
		t.Errorf("verdict = %s (%v), want UNVERIFIED: a file changed and no test ran", l.verdict.Label, l.verdict.Findings)
	}
	// .telltale/ was created by record and is untracked, but is never listed.
	for _, e := range l.events {
		for _, f := range e.ChangedFiles {
			if strings.Contains(f, ".telltale") {
				t.Errorf("%s listed in changed files", f)
			}
		}
	}
}
