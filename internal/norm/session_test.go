package norm

import (
	"fmt"
	"reflect"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
)

const cleanTree = `{"entries":[]}`

// modTree is a snapshot with mathx/median.go modified at a given size.
func modTree(size int) string {
	return fmt.Sprintf(`{"entries":[{"path":"mathx/median.go","status":" M","size":%d,"mtime_ns":%d}]}`, size, size*1000)
}

func sev(seq int, hook string, tool, input, response, tree *string) store.Event {
	return store.Event{
		Seq: seq, SessionID: "s", HookEventName: hook, ToolName: tool, ToolInputJSON: input, ToolResponse: response,
		TreeState: tree, RawPayload: []byte(`{"cwd":"/work/p"}`),
	}
}

func bashPost(seq int, cmd, tree string) store.Event {
	return sev(seq, "PostToolUse", sp("execute_bash"), sp(`{"command":"`+cmd+`"}`), sp("Output:\n\n\nExit Code: 0"), treePtr(tree))
}

func treePtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func session(events ...store.Event) []NormEvent { return ClassifySession(events) }

func TestClassifySessionWithoutSnapshots(t *testing.T) {
	out := session(
		sev(1, "SessionStart", nil, nil, nil, nil),
		bashPost(2, "ls", ""),
		sev(3, "Stop", nil, nil, nil, nil),
	)
	for _, n := range out {
		if n.ChangedFiles != nil || n.HasTree || n.CountsAsChange {
			t.Errorf("seq %d: no snapshot means unknown, got %+v", n.Seq, n)
		}
	}
}

func TestClassifySessionCommandThatChangedFiles(t *testing.T) {
	out := session(
		sev(1, "UserPromptSubmit", nil, nil, nil, sp(cleanTree)),
		sev(2, "SessionStart", nil, nil, nil, sp(cleanTree)),
		sev(3, "PreToolUse", sp("execute_bash"), sp(`{"command":"sed -i x"}`), nil, nil),
		bashPost(4, "go version", cleanTree),
		bashPost(5, "sed -i x f", modTree(333)),
		sev(6, "Stop", nil, nil, nil, sp(modTree(333))),
	)
	want := map[int][]string{1: nil, 2: {}, 3: nil, 4: {}, 5: {"mathx/median.go"}, 6: {}}
	for _, n := range out {
		if !reflect.DeepEqual(n.ChangedFiles, want[n.Seq]) || (want[n.Seq] == nil) != (n.ChangedFiles == nil) {
			t.Errorf("seq %d: ChangedFiles = %#v, want %#v", n.Seq, n.ChangedFiles, want[n.Seq])
		}
		if wantChange := n.Seq == 5; n.CountsAsChange != wantChange {
			t.Errorf("seq %d: CountsAsChange = %v, want %v", n.Seq, n.CountsAsChange, wantChange)
		}
		if wantTree := n.Seq != 3; n.HasTree != wantTree {
			t.Errorf("seq %d: HasTree = %v, want %v", n.Seq, n.HasTree, wantTree)
		}
	}
}

func TestClassifySessionFirstSnapshotHasNothingToCompareWith(t *testing.T) {
	out := session(bashPost(1, "sed -i x f", modTree(1)))
	if out[0].ChangedFiles != nil || out[0].CountsAsChange {
		t.Errorf("one snapshot alone says nothing about a change: %+v", out[0])
	}
}

func TestClassifySessionIgnoresSnapshotsOnEventsThatTakeNone(t *testing.T) {
	out := session(
		sev(1, "SessionStart", nil, nil, nil, sp(cleanTree)),
		sev(2, "PreToolUse", sp("execute_bash"), sp(`{"command":"x"}`), nil, sp(modTree(5))),
		sev(3, "SessionEnd", nil, nil, nil, sp(modTree(6))),
	)
	if out[1].HasTree || out[1].ChangedFiles != nil || out[2].HasTree || out[2].ChangedFiles != nil {
		t.Errorf("PreToolUse and SessionEnd take no snapshot: %+v %+v", out[1], out[2])
	}
}

func TestTakesSnapshot(t *testing.T) {
	for name, want := range map[string]bool{
		"SessionStart": true, "UserPromptSubmit": true, "PostToolUse": true, "Stop": true, "TelltaleGuard": true,
		"PreToolUse": false, "PermissionRequest": false, "SessionEnd": false, "": false,
	} {
		if got := TakesSnapshot(name); got != want {
			t.Errorf("TakesSnapshot(%q) = %v, want %v", name, got, want)
		}
	}
}

func TestClassifySessionInvalidSnapshotIsUnavailable(t *testing.T) {
	out := session(
		sev(1, "SessionStart", nil, nil, nil, sp(cleanTree)),
		bashPost(2, "sed -i x f", "not json"),
	)
	if out[1].HasTree || out[1].ChangedFiles != nil || out[1].CountsAsChange {
		t.Errorf("an unreadable snapshot is unavailable, not clean: %+v", out[1])
	}
}

// A snapshot that is missing in between does not hide a change: the next
// snapshot is compared with the latest one there is.
func TestClassifySessionComparesWithLatestEarlierSnapshot(t *testing.T) {
	out := session(
		sev(1, "SessionStart", nil, nil, nil, sp(cleanTree)),
		bashPost(2, "sed -i x f", ""),
		bashPost(3, "ls", modTree(333)),
	)
	if !reflect.DeepEqual(out[2].ChangedFiles, []string{"mathx/median.go"}) || !out[2].CountsAsChange {
		t.Errorf("seq 3: %+v", out[2])
	}
	if out[1].ChangedFiles != nil {
		t.Errorf("seq 2 had no snapshot: %+v", out[1])
	}
}

func TestClassifySessionOnlyCommandsCountAsChange(t *testing.T) {
	out := session(
		sev(1, "SessionStart", nil, nil, nil, sp(cleanTree)),
		sev(2, "PostToolUse", sp("read_file"), sp(`{"path":"/work/p/a.go"}`), sp("x"), sp(modTree(1))),
		sev(3, "Stop", nil, nil, nil, sp(modTree(2))),
	)
	for _, n := range out[1:] {
		if n.CountsAsChange {
			t.Errorf("seq %d is not a command and must not count as a change", n.Seq)
		}
	}
	if len(out[1].ChangedFiles) != 1 || len(out[2].ChangedFiles) != 1 {
		t.Errorf("changed_files is still shown on every snapshot-bearing event: %#v %#v", out[1].ChangedFiles, out[2].ChangedFiles)
	}
}

// An applied edit made with an edit tool is not counted again when the next
// command's snapshot, taken against an older one, shows the same file.
func TestClassifySessionDoesNotCountAnEditTwice(t *testing.T) {
	editPost := sev(2, "PostToolUse", sp("str_replace"), sp(`{"path":"/work/p/mathx/median.go"}`), sp("Replaced text"), nil)
	out := session(
		sev(1, "SessionStart", nil, nil, nil, sp(cleanTree)),
		editPost, // its own snapshot was lost
		bashPost(3, "go vet ./...", modTree(333)),
	)
	if !out[1].Applied {
		t.Fatal("setup: the edit must be applied")
	}
	if out[2].CountsAsChange {
		t.Errorf("the file was changed by the edit at seq 2, not by the command: %+v", out[2])
	}
	if !reflect.DeepEqual(out[2].ChangedFiles, []string{"mathx/median.go"}) {
		t.Errorf("changed_files still shows what differs: %#v", out[2].ChangedFiles)
	}

	// A different file changed by the command still counts.
	other := bashPost(3, "gofmt -w .", `{"entries":[{"path":"mathx/median.go","status":" M","size":1,"mtime_ns":1},{"path":"other.go","status":" M","size":1,"mtime_ns":1}]}`)
	out = session(sev(1, "SessionStart", nil, nil, nil, sp(cleanTree)), editPost, other)
	if !out[2].CountsAsChange {
		t.Errorf("other.go was not edited by an edit tool: %+v", out[2])
	}
}

func TestClassifySessionMakesPathsRelativeToTheProject(t *testing.T) {
	sub := func(entries string) string { return `{"prefix":"mathx","entries":` + entries + `}` }
	out := session(
		sev(1, "SessionStart", nil, nil, nil, sp(sub(`[]`))),
		bashPost(2, "sed -i x f", sub(`[{"path":"mathx/median.go","status":" M","size":1,"mtime_ns":1},{"path":"README.md","status":" M","size":1,"mtime_ns":1}]`)),
	)
	if want := []string{"../README.md", "median.go"}; !reflect.DeepEqual(out[1].ChangedFiles, want) {
		t.Errorf("ChangedFiles = %#v, want %#v", out[1].ChangedFiles, want)
	}
}

func TestClassifySessionSortsBySeqAndKeepsInputOrder(t *testing.T) {
	in := []store.Event{bashPost(3, "sed", modTree(1)), sev(1, "SessionStart", nil, nil, nil, sp(cleanTree))}
	out := ClassifySession(in)
	if out[0].Seq != 1 || out[1].Seq != 3 || !out[1].CountsAsChange {
		t.Errorf("out = %+v", out)
	}
	if in[0].Seq != 3 {
		t.Error("the input slice was reordered")
	}
}

func TestIsChange(t *testing.T) {
	if !IsChange(NormEvent{Applied: true}) || !IsChange(NormEvent{CountsAsChange: true}) || IsChange(NormEvent{}) {
		t.Error("IsChange is Applied || CountsAsChange")
	}
}
