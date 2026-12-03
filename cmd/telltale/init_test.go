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
