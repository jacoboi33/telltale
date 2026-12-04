package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func initCmd(root string, args ...string) (int, string, string) {
	var out, errb bytes.Buffer
	code := runInit(args, &out, &errb, root)
	return code, out.String(), errb.String()
}

func TestInitWritesHookFileAndGitignore(t *testing.T) {
	root := t.TempDir()
	code, out, errs := initCmd(root)
	if code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	b, err := os.ReadFile(filepath.Join(root, ".kiro", "hooks", "telltale.json"))
	if err != nil {
		t.Fatal(err)
	}
	assertHookFile(t, b, "telltale record", "telltale stop-guard", "telltale-stop-guard")
	g, err := os.ReadFile(filepath.Join(root, ".gitignore"))
	if err != nil || string(g) != ".telltale/\n" {
		t.Fatalf("gitignore=%q err=%v", g, err)
	}
	if !strings.Contains(out, filepath.Join(".kiro", "hooks", "telltale.json")) || !strings.Contains(out, ".gitignore") {
		t.Fatalf("stdout does not name the files: %q", out)
	}
}

func TestInitAppendsToExistingGitignoreOnce(t *testing.T) {
	root := t.TempDir()
	gi := filepath.Join(root, ".gitignore")
	os.WriteFile(gi, []byte("bin/"), 0o644)
	initCmd(root)
	initCmd(root, "--force")
	g, _ := os.ReadFile(gi)
	if string(g) != "bin/\n.telltale/\n" {
		t.Fatalf("gitignore=%q", g)
	}
}

func TestInitLeavesGitignoreAloneWhenLinePresent(t *testing.T) {
	root := t.TempDir()
	gi := filepath.Join(root, ".gitignore")
	os.WriteFile(gi, []byte(".telltale/\n"), 0o644)
	_, out, _ := initCmd(root)
	if g, _ := os.ReadFile(gi); string(g) != ".telltale/\n" {
		t.Fatalf("gitignore=%q", g)
	}
	if strings.Contains(out, ".gitignore") {
		t.Fatalf("reported a change to an unchanged .gitignore: %q", out)
	}
}

func TestInitWithoutForceRefusesToOverwrite(t *testing.T) {
	root := t.TempDir()
	hook := filepath.Join(root, ".kiro", "hooks", "telltale.json")
	os.MkdirAll(filepath.Dir(hook), 0o755)
	os.WriteFile(hook, []byte("mine"), 0o644)
	code, _, errs := initCmd(root)
	if code != 1 || errs == "" {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	if b, _ := os.ReadFile(hook); string(b) != "mine" {
		t.Fatalf("hook file was overwritten: %q", b)
	}
	if _, err := os.Stat(filepath.Join(root, ".gitignore")); err == nil {
		t.Fatal("refused init still wrote .gitignore")
	}
}

func TestInitForceOverwrites(t *testing.T) {
	root := t.TempDir()
	hook := filepath.Join(root, ".kiro", "hooks", "telltale.json")
	os.MkdirAll(filepath.Dir(hook), 0o755)
	os.WriteFile(hook, []byte("mine"), 0o644)
	if code, _, errs := initCmd(root, "--force"); code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	if b, _ := os.ReadFile(hook); !json.Valid(b) {
		t.Fatalf("hook file not overwritten: %q", b)
	}
}

func TestInitNoGuardRecordsTheStopEventInstead(t *testing.T) {
	root := t.TempDir()
	if code, _, errs := initCmd(root, "--no-guard"); code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	b, _ := os.ReadFile(filepath.Join(root, ".kiro", "hooks", "telltale.json"))
	assertHookFile(t, b, "telltale record", "telltale record", "telltale-record-stop")
	if strings.Contains(string(b), "stop-guard") {
		t.Errorf("--no-guard hook file mentions stop-guard:\n%s", b)
	}
}

// assertHookFile checks b parses to exactly the Kiro standalone hook-file
// shape: version v1, one entry per trigger, no matcher, timeout 10.
func assertHookFile(t *testing.T, b []byte, record, stop, stopName string) {
	t.Helper()
	type action struct {
		Type    string `json:"type"`
		Command string `json:"command"`
	}
	type entry struct {
		Name    string `json:"name"`
		Trigger string `json:"trigger"`
		Action  action `json:"action"`
		Timeout int    `json:"timeout"`
	}
	type file struct {
		Version string  `json:"version"`
		Hooks   []entry `json:"hooks"`
	}
	var got file
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&got); err != nil {
		t.Fatalf("hook file does not parse to the expected shape: %v\n%s", err, b)
	}
	want := file{Version: "v1", Hooks: []entry{
		{"telltale-record-session-start", "SessionStart", action{"command", record}, 10},
		{"telltale-record-user-prompt-submit", "UserPromptSubmit", action{"command", record}, 10},
		{"telltale-record-pre-tool-use", "PreToolUse", action{"command", record}, 10},
		{"telltale-record-post-tool-use", "PostToolUse", action{"command", record}, 10},
		{"telltale-record-session-end", "SessionEnd", action{"command", record}, 10},
		{stopName, "Stop", action{"command", stop}, 10},
	}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("hook file =\n%+v\nwant\n%+v", got, want)
	}
}

// fakeBinary replaces the PATH lookup and the running executable's path for one test.
func fakeBinary(t *testing.T, onPath bool, exe string) {
	t.Helper()
	oldLook, oldExe := lookPath, executablePath
	lookPath = func(string) (string, error) {
		if onPath {
			return "/usr/local/bin/telltale", nil
		}
		return "", errors.New("not found")
	}
	executablePath = func() (string, error) { return exe, nil }
	t.Cleanup(func() { lookPath, executablePath = oldLook, oldExe })
}

func TestInitOffPathWritesTheAbsoluteExecutablePath(t *testing.T) {
	for _, tc := range []struct{ name, exe, want string }{
		{"plain", "/opt/tools/telltale", "/opt/tools/telltale"},
		{"space in path", "/Users/a b/telltale", "'/Users/a b/telltale'"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fakeBinary(t, false, tc.exe)
			root := t.TempDir()
			code, out, errs := initCmd(root)
			if code != 0 || errs != "" {
				t.Fatalf("code=%d stderr=%q", code, errs)
			}
			b, _ := os.ReadFile(filepath.Join(root, ".kiro", "hooks", "telltale.json"))
			assertHookFile(t, b, tc.want+" record", tc.want+" stop-guard", "telltale-stop-guard")
			if !strings.Contains(out, "not on PATH") || !strings.Contains(out, tc.exe) {
				t.Errorf("stdout does not say the absolute path was used: %q", out)
			}
		})
	}
}

func TestInitOnPathWritesTheBareNameAndSaysNothingAboutPath(t *testing.T) {
	fakeBinary(t, true, "/opt/tools/telltale")
	root := t.TempDir()
	_, out, _ := initCmd(root)
	b, _ := os.ReadFile(filepath.Join(root, ".kiro", "hooks", "telltale.json"))
	assertHookFile(t, b, "telltale record", "telltale stop-guard", "telltale-stop-guard")
	if strings.Contains(out, "PATH") {
		t.Errorf("stdout mentions PATH: %q", out)
	}
}

// wantNextSteps is the one place that pins the words of the next steps: a change to init.go's
// nextSteps, or to the README's copy of them, fails here (readme_test.go compares the README with
// this text, not with the constant in init.go) until the person who made it has read the new words.
const wantNextSteps = `Next:
  1. Start Kiro here and ask for a change:   kiro-cli chat
  2. See the verdict:                        telltale verdict
  3. Replay the session in your browser:     telltale open
`

// init says what it wrote, that recording starts now (earlier sessions are not read), and what to do next.
func TestInitSaysWhatItDidAndWhatToDoNext(t *testing.T) {
	const recordsFromNow = "Tell-Tale records Kiro sessions in this folder from now on. It cannot read sessions from before.\n"
	for _, tc := range []struct {
		name      string
		args      []string
		gitignore string // existing content, "" for none
		wantFirst string
	}{
		{"fresh project", nil, "", "wrote .kiro/hooks/telltale.json and updated .gitignore\n"},
		{"gitignore already right", nil, ".telltale/\n", "wrote .kiro/hooks/telltale.json\n"},
		{"no guard", []string{"--no-guard"}, "", "wrote .kiro/hooks/telltale.json and updated .gitignore\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fakeBinary(t, true, "/opt/tools/telltale")
			root := t.TempDir()
			if tc.gitignore != "" {
				os.WriteFile(filepath.Join(root, ".gitignore"), []byte(tc.gitignore), 0o644)
			}
			code, out, errs := initCmd(root, tc.args...)
			if code != 0 || errs != "" {
				t.Fatalf("code=%d stderr=%q", code, errs)
			}
			if want := tc.wantFirst + recordsFromNow + wantNextSteps; out != want {
				t.Errorf("stdout =\n%s\nwant\n%s", out, want)
			}
		})
	}
}

// The note about an absolute path stays with the line about the hook file, before the next steps.
func TestInitOffPathNoteComesBeforeTheNextSteps(t *testing.T) {
	fakeBinary(t, false, "/opt/tools/telltale")
	_, out, _ := initCmd(t.TempDir())
	note := strings.Index(out, "not on PATH")
	if note < 0 || note > strings.Index(out, "Next:") || !strings.HasSuffix(out, wantNextSteps) {
		t.Errorf("stdout = %q", out)
	}
}

// Only Kiro CLI was measured, so no other agent is named.
func TestInitNamesOnlyKiroCLI(t *testing.T) {
	_, out, _ := initCmd(t.TempDir())
	for _, other := range []string{"IDE", "Claude", "Cursor", "Copilot", "Codex"} {
		if strings.Contains(out, other) {
			t.Errorf("stdout names %q: %q", other, out)
		}
	}
}

// A second init says the folder is set up, how to rewrite the hook file, and the same next steps.
// The exit code stays 1 and the hook file is left alone.
func TestInitWhenAlreadySetUpSaysSoAndShowsTheNextSteps(t *testing.T) {
	root := t.TempDir()
	if code, _, errs := initCmd(root); code != 0 {
		t.Fatalf("first init: %d %q", code, errs)
	}
	hook := filepath.Join(root, ".kiro", "hooks", "telltale.json")
	before, _ := os.ReadFile(hook)
	code, out, errs := initCmd(root)
	if code != 1 {
		t.Fatalf("code=%d, want 1 as before", code)
	}
	if out != "" {
		t.Errorf("stdout = %q, want empty (the refusal goes to stderr)", out)
	}
	for _, want := range []string{"already set up in this folder", "--force", "rewrites the hook file", wantNextSteps} {
		if !strings.Contains(errs, want) {
			t.Errorf("stderr lacks %q:\n%s", want, errs)
		}
	}
	if after, _ := os.ReadFile(hook); string(after) != string(before) {
		t.Errorf("hook file changed")
	}
}

// Any line that already ignores the recordings directory is enough.
func TestInitRecognisesEveryFormOfTheIgnoreLine(t *testing.T) {
	for _, line := range []string{".telltale", ".telltale/", "/.telltale", "/.telltale/", ".telltale/*", "/.telltale/*", ".telltale/**", "  .telltale  "} {
		t.Run(line, func(t *testing.T) {
			root := t.TempDir()
			gi := filepath.Join(root, ".gitignore")
			want := "node_modules\n" + line + "\n"
			os.WriteFile(gi, []byte(want), 0o644)
			_, out, _ := initCmd(root)
			if g, _ := os.ReadFile(gi); string(g) != want {
				t.Errorf("gitignore changed to %q", g)
			}
			if strings.Contains(out, ".gitignore") {
				t.Errorf("reported a change: %q", out)
			}
		})
	}
}

func TestInitStillAddsTheLineWhenOnlyALookAlikeIsThere(t *testing.T) {
	for _, line := range []string{".telltale-old/", "# .telltale/", "!.telltale/", "src/.telltale", ".telltale/keep"} {
		t.Run(line, func(t *testing.T) {
			root := t.TempDir()
			gi := filepath.Join(root, ".gitignore")
			os.WriteFile(gi, []byte(line+"\n"), 0o644)
			initCmd(root)
			if g, _ := os.ReadFile(gi); string(g) != line+"\n.telltale/\n" {
				t.Errorf("gitignore = %q", g)
			}
		})
	}
}
