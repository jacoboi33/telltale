package tree

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func i64(n int64) *int64 { return &n }

func TestParse(t *testing.T) {
	s, err := Parse(`{"entries": [{"path": "mathx/median.go", "status": " M", "size": 333, "mtime_ns": 1796277493000000000}]}`)
	if err != nil {
		t.Fatal(err)
	}
	want := Entry{Path: "mathx/median.go", Status: " M", Size: i64(333), MtimeNS: i64(1796277493000000000)}
	if len(s.Entries) != 1 || !reflect.DeepEqual(s.Entries[0], want) {
		t.Errorf("entries = %+v", s.Entries)
	}
	clean, err := Parse(`{"entries": []}`)
	if err != nil || clean.Entries == nil || len(clean.Entries) != 0 {
		t.Errorf("clean tree = %+v, %v", clean, err)
	}
	for name, in := range map[string]string{
		"null": `null`, "empty": ``, "garbage": `{`, "array": `[]`,
		"no entries member": `{}`, "entries not an array": `{"entries": 3}`,
		"entry without path": `{"entries": [{"status": " M"}]}`,
	} {
		if _, err := Parse(in); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
}

func TestJSONRoundTrip(t *testing.T) {
	s := &Snapshot{Root: "/r", Prefix: "sub", Entries: []Entry{{Path: "a", Status: "??", Size: i64(1), MtimeNS: i64(2)}, {Path: "b", Status: " D"}}}
	back, err := Parse(s.JSON())
	if err != nil || !reflect.DeepEqual(back, s) {
		t.Errorf("round trip: %+v, %v", back, err)
	}
	if got := (&Snapshot{}).JSON(); got != `{"entries":[]}` {
		t.Errorf("a clean snapshot encodes as %s", got)
	}
}

func TestDiff(t *testing.T) {
	e := func(path string, size, mtime int64) Entry {
		return Entry{Path: path, Status: " M", Size: i64(size), MtimeNS: i64(mtime)}
	}
	tests := []struct {
		name      string
		prev, cur []Entry
		want      []string
	}{
		{"both clean", nil, nil, []string{}},
		{"appeared", nil, []Entry{e("a.go", 1, 1)}, []string{"a.go"}},
		{"disappeared", []Entry{e("a.go", 1, 1)}, nil, []string{"a.go"}},
		{"same", []Entry{e("a.go", 1, 1)}, []Entry{e("a.go", 1, 1)}, []string{}},
		{"size differs", []Entry{e("a.go", 1, 1)}, []Entry{e("a.go", 2, 1)}, []string{"a.go"}},
		{"time differs", []Entry{e("a.go", 1, 1)}, []Entry{e("a.go", 1, 2)}, []string{"a.go"}},
		{"status alone is no change",
			[]Entry{{Path: "a.go", Status: " M", Size: i64(1), MtimeNS: i64(1)}},
			[]Entry{{Path: "a.go", Status: "M ", Size: i64(1), MtimeNS: i64(1)}}, []string{}},
		{"deleted file keeps no size", []Entry{e("a.go", 1, 1)}, []Entry{{Path: "a.go", Status: " D"}}, []string{"a.go"}},
		{"sorted, unchanged ones left out", []Entry{e("c", 1, 1), e("b", 1, 1)},
			[]Entry{e("c", 1, 1), e("a", 1, 1), e("z", 1, 1)}, []string{"a", "b", "z"}},
	}
	for _, tc := range tests {
		got := Diff(&Snapshot{Entries: tc.prev}, &Snapshot{Entries: tc.cur})
		if got == nil || !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %#v, want %#v", tc.name, got, tc.want)
		}
	}
}

// git runs git in dir and fails the test on error.
func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"}, args...)...)
	cmd.Dir = dir
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// newRepo makes a repository with one committed file, mathx/median.go.
func newRepo(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	git(t, dir, "init", "-q")
	write(t, filepath.Join(dir, "mathx", "median.go"), "package mathx\n")
	write(t, filepath.Join(dir, "README.md"), "hi\n")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-q", "-m", "init")
	return dir
}

func byPath(s *Snapshot) map[string]Entry {
	m := map[string]Entry{}
	for _, e := range s.Entries {
		m[e.Path] = e
	}
	return m
}

func TestCaptureCleanRepository(t *testing.T) {
	dir := newRepo(t)
	s := Capture(dir, 1500*time.Millisecond)
	if s == nil {
		t.Fatal("no snapshot of a clean git work tree")
	}
	if s.Entries == nil || len(s.Entries) != 0 {
		t.Errorf("clean tree entries = %#v, want an empty non-nil list", s.Entries)
	}
	if s.Root != dir || s.Prefix != "" {
		t.Errorf("root = %q, prefix = %q; want %q and none", s.Root, s.Prefix, dir)
	}
	if got := s.ProjectPath("mathx/median.go"); got != "mathx/median.go" {
		t.Errorf("ProjectPath at the root = %q", got)
	}
}

func TestCaptureModifiedUntrackedDeletedAndRenamed(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, "mathx", "median.go"), "package mathx\n// changed\n")
	write(t, filepath.Join(dir, "new", "deep", "file.txt"), "x")
	write(t, filepath.Join(dir, "name with space.txt"), "y")
	if err := os.Remove(filepath.Join(dir, "README.md")); err != nil {
		t.Fatal(err)
	}
	s := Capture(dir, 1500*time.Millisecond)
	if s == nil {
		t.Fatal("no snapshot")
	}
	m := byPath(s)
	mod := m["mathx/median.go"]
	if mod.Status != " M" || mod.Size == nil || *mod.Size != int64(len("package mathx\n// changed\n")) || mod.MtimeNS == nil {
		t.Errorf("modified entry = %+v", mod)
	}
	info, _ := os.Stat(filepath.Join(dir, "mathx", "median.go"))
	if mod.MtimeNS != nil && *mod.MtimeNS != info.ModTime().UnixNano() {
		t.Errorf("mtime_ns = %d, want %d", *mod.MtimeNS, info.ModTime().UnixNano())
	}
	if e, ok := m["new/deep/file.txt"]; !ok || e.Status != "??" {
		t.Errorf("a file in a new directory must be listed on its own (--untracked-files=all): %+v", s.Entries)
	}
	if _, ok := m["name with space.txt"]; !ok {
		t.Errorf("a path with a space is lost: %+v", s.Entries)
	}
	del := m["README.md"]
	if del.Status != " D" || del.Size != nil || del.MtimeNS != nil {
		t.Errorf("deleted entry = %+v, want status ' D' and no size or time", del)
	}
}

func TestCaptureRenameListsTheNewPathOnly(t *testing.T) {
	dir := newRepo(t)
	git(t, dir, "mv", "README.md", "READ.md")
	s := Capture(dir, 1500*time.Millisecond)
	if s == nil {
		t.Fatal("no snapshot")
	}
	m := byPath(s)
	if e, ok := m["READ.md"]; !ok || !strings.HasPrefix(e.Status, "R") {
		t.Errorf("rename entries = %+v", s.Entries)
	}
	if len(s.Entries) != 1 {
		t.Errorf("the original path of a rename must not become an entry: %+v", s.Entries)
	}
}

func TestCaptureLeavesOutTelltaleDirectory(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, ".telltale", "telltale.db"), "db")
	write(t, filepath.Join(dir, "sub", ".telltale", "x"), "db")
	write(t, filepath.Join(dir, "real.txt"), "r")
	s := Capture(dir, 1500*time.Millisecond)
	if s == nil {
		t.Fatal("no snapshot")
	}
	if len(s.Entries) != 1 || s.Entries[0].Path != "real.txt" {
		t.Errorf("entries = %+v, want only real.txt", s.Entries)
	}
}

func TestCaptureFromASubdirectoryUsesTheWorkTreeRoot(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, "mathx", "median.go"), "package mathx\n// changed\n")
	s := Capture(filepath.Join(dir, "mathx"), 1500*time.Millisecond)
	if s == nil {
		t.Fatal("no snapshot")
	}
	if s.Root != dir || s.Prefix != "mathx" {
		t.Errorf("root = %q, prefix = %q; want %q and mathx", s.Root, s.Prefix, dir)
	}
	if got := s.ProjectPath("mathx/median.go"); got != "median.go" {
		t.Errorf("ProjectPath inside = %q", got)
	}
	if got := s.ProjectPath("README.md"); got != "../README.md" {
		t.Errorf("ProjectPath outside = %q", got)
	}
	if e, ok := byPath(s)["mathx/median.go"]; !ok || e.Size == nil {
		t.Errorf("paths are relative to the work tree root, with size: %+v", s.Entries)
	}
}

func TestCaptureUnavailable(t *testing.T) {
	plain := t.TempDir()
	// A temp directory could sit inside a repository on some machines; fence it off.
	t.Setenv("GIT_CEILING_DIRECTORIES", filepath.Dir(plain))
	if s := Capture(plain, 1500*time.Millisecond); s != nil {
		t.Errorf("not a work tree: got %+v, want nil", s)
	}
	if s := Capture(filepath.Join(plain, "missing"), 1500*time.Millisecond); s != nil {
		t.Errorf("missing directory: got %+v, want nil", s)
	}
	for _, d := range []string{"", "unavailable", "relative/dir"} {
		if s := Capture(d, 1500*time.Millisecond); s != nil {
			t.Errorf("dir %q: got %+v, want nil", d, s)
		}
	}
}

func TestCaptureGitMissing(t *testing.T) {
	dir := newRepo(t)
	t.Setenv("PATH", t.TempDir())
	if s := Capture(dir, 1500*time.Millisecond); s != nil {
		t.Errorf("git missing: got %+v, want nil", s)
	}
}

func TestCaptureTimeout(t *testing.T) {
	dir := newRepo(t)
	if s := Capture(dir, time.Nanosecond); s != nil {
		t.Errorf("deadline already passed: got %+v, want nil", s)
	}
}

// A directory reached through a symbolic link still gives project-relative
// paths, because git reports the prefix.
func TestCaptureThroughASymlink(t *testing.T) {
	dir := newRepo(t)
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(filepath.Join(dir, "mathx"), link); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(dir, "mathx", "median.go"), "package mathx\n// changed\n")
	s := Capture(link, 1500*time.Millisecond)
	if s == nil {
		t.Fatal("no snapshot")
	}
	if s.Prefix != "mathx" || s.ProjectPath("mathx/median.go") != "median.go" {
		t.Errorf("prefix = %q", s.Prefix)
	}
}
