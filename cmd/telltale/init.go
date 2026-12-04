package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// Replaced by tests.
var (
	lookPath       = exec.LookPath
	executablePath = os.Executable
)

// hookEntry and hookDoc are Kiro's standalone hook-file shape, measured to load
// in kiro-cli 3.8.1 (see the "Hook file format" section of kiro-hook-payloads.md).
type hookAction struct {
	Type    string `json:"type"`
	Command string `json:"command"`
}

type hookEntry struct {
	Name    string     `json:"name"`
	Trigger string     `json:"trigger"`
	Action  hookAction `json:"action"`
	Timeout int        `json:"timeout"`
}

type hookDoc struct {
	Version string      `json:"version"`
	Hooks   []hookEntry `json:"hooks"`
}

// hookTimeout is the per-hook timeout in seconds.
const hookTimeout = 10

// hookFile returns the .kiro/hooks/telltale.json content. bin is the command
// that starts telltale. Every trigger runs `bin record`, except Stop, which
// runs `bin stop-guard`, or `bin record` when guard is false so the Stop is
// still recorded.
func hookFile(bin string, guard bool) ([]byte, error) {
	doc := hookDoc{Version: "v1"}
	add := func(name, trigger, sub string) {
		doc.Hooks = append(doc.Hooks, hookEntry{name, trigger, hookAction{"command", bin + " " + sub}, hookTimeout})
	}
	add("telltale-record-session-start", "SessionStart", "record")
	add("telltale-record-user-prompt-submit", "UserPromptSubmit", "record")
	add("telltale-record-pre-tool-use", "PreToolUse", "record")
	add("telltale-record-post-tool-use", "PostToolUse", "record")
	add("telltale-record-session-end", "SessionEnd", "record")
	if guard {
		add("telltale-stop-guard", "Stop", "stop-guard")
	} else {
		add("telltale-record-stop", "Stop", "record")
	}
	b, err := json.MarshalIndent(doc, "", "  ")
	return append(b, '\n'), err
}

// hookCommand returns the command the hook file should run: the bare name when
// telltale is on PATH, otherwise the running executable's absolute path
// (single-quoted when it contains a space), and that path for the output.
func hookCommand() (cmd, absolute string, err error) {
	if _, err := lookPath("telltale"); err == nil {
		return "telltale", "", nil
	}
	exe, err := executablePath()
	if err != nil {
		return "", "", fmt.Errorf("telltale is not on PATH and its own path is unknown: %w", err)
	}
	if strings.ContainsAny(exe, " \t'") {
		return "'" + strings.ReplaceAll(exe, "'", `'\''`) + "'", exe, nil
	}
	return exe, exe, nil
}

const ignoreLine = ".telltale/"

// hookRel is the hook file's path inside a project.
var hookRel = filepath.Join(".kiro", "hooks", "telltale.json")

// nextSteps says what to do after init. Only Kiro CLI was measured, so it names `kiro-cli chat` and no other agent.
const nextSteps = `Next:
  1. Start Kiro here and ask for a change:   kiro-cli chat
  2. See the verdict:                        telltale verdict
  3. Replay the session in your browser:     telltale open
`

// runInit implements `telltale init [--force] [--no-guard]` for the project at
// projectDir. On success it prints what it wrote, a line saying that recording starts now
// and earlier sessions are not read, and the next steps; it adds a line when it had to write an
// absolute path. It returns 0, or 1 when the hook file exists and --force is not set; that refusal
// is printed on stderr and says the folder is set up, how --force differs, and the same next steps.
func runInit(args []string, stdout, stderr io.Writer, projectDir string) int {
	fs := flag.NewFlagSet("init", flag.ContinueOnError)
	fs.SetOutput(stderr)
	force := fs.Bool("force", false, "overwrite an existing hook file")
	noGuard := fs.Bool("no-guard", false, "record only: leave the Stop hook out so the agent is never told")
	if err := fs.Parse(args); err != nil {
		return 1
	}
	rel := hookRel
	hookPath := filepath.Join(projectDir, rel)
	if _, err := os.Stat(hookPath); err == nil && !*force {
		fmt.Fprintf(stderr, "telltale: Tell-Tale is already set up in this folder (%s exists).\n"+
			"Nothing was changed. `telltale init --force` rewrites the hook file.\n%s", rel, nextSteps)
		return 1
	}
	if err := os.MkdirAll(filepath.Dir(hookPath), 0o755); err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	bin, absolute, err := hookCommand()
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	content, err := hookFile(bin, !*noGuard)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	if err := os.WriteFile(hookPath, content, 0o644); err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	changed, err := ensureIgnored(filepath.Join(projectDir, ".gitignore"))
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	wrote := "wrote " + rel
	if changed {
		wrote += " and updated .gitignore"
	}
	fmt.Fprintln(stdout, wrote)
	if absolute != "" {
		fmt.Fprintf(stdout, "telltale is not on PATH, so the hook file runs %s\n", absolute)
	}
	fmt.Fprintln(stdout, "Tell-Tale records Kiro sessions in this folder from now on. It cannot read sessions from before.")
	fmt.Fprint(stdout, nextSteps)
	return 0
}

// ignoresRecordings reports whether a .gitignore line already ignores the whole .telltale/
// directory: ".telltale", ".telltale/", "/.telltale/", ".telltale/*" and the forms with "**".
func ignoresRecordings(line string) bool {
	switch strings.TrimSpace(line) {
	case ".telltale", "/.telltale", ".telltale/", "/.telltale/",
		".telltale/*", "/.telltale/*", ".telltale/**", "/.telltale/**":
		return true
	}
	return false
}

// ensureIgnored appends ".telltale/" to the file at path unless a line
// already ignores that directory, creating the file if needed. It reports whether it wrote.
func ensureIgnored(path string) (bool, error) {
	b, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return false, err
	}
	for _, line := range strings.Split(string(b), "\n") {
		if ignoresRecordings(line) {
			return false, nil
		}
	}
	text := string(b)
	if text != "" && !strings.HasSuffix(text, "\n") {
		text += "\n"
	}
	return true, os.WriteFile(path, []byte(text+ignoreLine+"\n"), 0o644)
}
