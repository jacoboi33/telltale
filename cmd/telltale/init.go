package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// hookFile returns the .kiro/hooks/telltale.json content: every event goes to
// `telltale record`, except Stop, which goes to `telltale stop-guard`. Without
// the guard there is no Stop entry at all.
func hookFile(guard bool) string {
	stop := ""
	if guard {
		stop = `    "Stop": [{"command": "telltale stop-guard"}],
`
	}
	return `{
  "name": "telltale",
  "hooks": {
    "SessionStart": [{"command": "telltale record"}],
    "UserPromptSubmit": [{"command": "telltale record"}],
    "PreToolUse": [{"command": "telltale record"}],
    "PostToolUse": [{"command": "telltale record"}],
` + stop + `    "SessionEnd": [{"command": "telltale record"}]
  }
}
`
}

const ignoreLine = ".telltale/"

// runInit implements `telltale init [--force] [--no-guard]` for the project at
// projectDir. It prints two lines (what it wrote, how to open the viewer) and
// returns 0, or 1 when the hook file exists and --force is not set.
func runInit(args []string, stdout, stderr io.Writer, projectDir string) int {
	fs := flag.NewFlagSet("init", flag.ContinueOnError)
	fs.SetOutput(stderr)
	force := fs.Bool("force", false, "overwrite an existing hook file")
	noGuard := fs.Bool("no-guard", false, "record only: leave the Stop hook out so the agent is never told")
	if err := fs.Parse(args); err != nil {
		return 1
	}
	rel := filepath.Join(".kiro", "hooks", "telltale.json")
	hookPath := filepath.Join(projectDir, rel)
	if _, err := os.Stat(hookPath); err == nil && !*force {
		fmt.Fprintf(stderr, "telltale: %s already exists; use --force to overwrite it\n", rel)
		return 1
	}
	if err := os.MkdirAll(filepath.Dir(hookPath), 0o755); err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	if err := os.WriteFile(hookPath, []byte(hookFile(!*noGuard)), 0o644); err != nil {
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
	fmt.Fprintln(stdout, "view a session with: telltale open")
	return 0
}

// ensureIgnored appends ".telltale/" to the file at path unless a line
// already says so, creating the file if needed. It reports whether it wrote.
func ensureIgnored(path string) (bool, error) {
	b, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return false, err
	}
	for _, line := range strings.Split(string(b), "\n") {
		if strings.TrimSpace(line) == ignoreLine {
			return false, nil
		}
	}
	text := string(b)
	if text != "" && !strings.HasSuffix(text, "\n") {
		text += "\n"
	}
	return true, os.WriteFile(path, []byte(text+ignoreLine+"\n"), 0o644)
}
