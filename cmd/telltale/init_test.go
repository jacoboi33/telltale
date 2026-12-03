package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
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
	var f struct {
		Hooks map[string][]struct {
			Command string `json:"command"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatalf("hook file is not JSON: %v", err)
	}
	want := map[string]string{
		"SessionStart": "telltale record", "UserPromptSubmit": "telltale record",
		"PreToolUse": "telltale record", "PostToolUse": "telltale record",
		"SessionEnd": "telltale record", "Stop": "telltale stop-guard",
	}
	if len(f.Hooks) != len(want) {
		t.Fatalf("hooks=%v", f.Hooks)
	}
	for ev, cmd := range want {
		if len(f.Hooks[ev]) != 1 || f.Hooks[ev][0].Command != cmd {
			t.Errorf("%s: got %v, want %q", ev, f.Hooks[ev], cmd)
		}
	}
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

func readHooks(t *testing.T, root string) map[string][]struct {
	Command string `json:"command"`
} {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, ".kiro", "hooks", "telltale.json"))
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Hooks map[string][]struct {
			Command string `json:"command"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatalf("hook file is not JSON: %v\n%s", err, b)
	}
	return f.Hooks
}

func TestInitNoGuardWritesRecordOnlyHooks(t *testing.T) {
	root := t.TempDir()
	if code, _, errs := initCmd(root, "--no-guard"); code != 0 {
		t.Fatalf("code=%d stderr=%q", code, errs)
	}
	hooks := readHooks(t, root)
	if _, ok := hooks["Stop"]; ok {
		t.Fatalf("--no-guard still has a Stop entry: %v", hooks["Stop"])
	}
	if len(hooks) != 5 {
		t.Fatalf("hooks = %v, want the five recording events", hooks)
	}
	for ev, h := range hooks {
		if len(h) != 1 || h[0].Command != "telltale record" {
			t.Errorf("%s: %v", ev, h)
		}
	}
	b, _ := os.ReadFile(filepath.Join(root, ".kiro", "hooks", "telltale.json"))
	if strings.Contains(string(b), "stop-guard") {
		t.Errorf("--no-guard hook file mentions stop-guard:\n%s", b)
	}
}

func TestInitDefaultStillHasTheStopGuard(t *testing.T) {
	root := t.TempDir()
	initCmd(root)
	if h := readHooks(t, root)["Stop"]; len(h) != 1 || h[0].Command != "telltale stop-guard" {
		t.Fatalf("Stop = %v", h)
	}
}

func TestInitPrintsTwoLines(t *testing.T) {
	for _, tc := range []struct {
		name      string
		args      []string
		gitignore string // existing content, "" for none
		wantFirst string
	}{
		{"fresh project", nil, "", "wrote .kiro/hooks/telltale.json and updated .gitignore"},
		{"gitignore already right", nil, ".telltale/\n", "wrote .kiro/hooks/telltale.json"},
		{"no guard", []string{"--no-guard"}, "", "wrote .kiro/hooks/telltale.json and updated .gitignore"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			if tc.gitignore != "" {
				os.WriteFile(filepath.Join(root, ".gitignore"), []byte(tc.gitignore), 0o644)
			}
			code, out, errs := initCmd(root, tc.args...)
			if code != 0 || errs != "" {
				t.Fatalf("code=%d stderr=%q", code, errs)
			}
			lines := strings.Split(strings.TrimSuffix(out, "\n"), "\n")
			if len(lines) != 2 {
				t.Fatalf("want two lines, got %d: %q", len(lines), out)
			}
			if lines[0] != tc.wantFirst {
				t.Errorf("line 1 = %q, want %q", lines[0], tc.wantFirst)
			}
			if !strings.Contains(lines[1], "telltale open") {
				t.Errorf("line 2 = %q, want it to say how to open the viewer", lines[1])
			}
		})
	}
}
