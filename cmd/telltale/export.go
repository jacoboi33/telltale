package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/jacoboi33/telltale/internal/export"
)

// runExport implements `telltale export [--session ID] [--out FILE] [--sanitize]`.
// The project is the one at projectDir. Without --out, or with --out -, the
// JSON goes to stdout.
// It returns 0 on success and 1 for an unknown session or any other error.
func runExport(args []string, stdout, stderr io.Writer, projectDir string) int {
	fs := flag.NewFlagSet("export", flag.ContinueOnError)
	fs.SetOutput(stderr)
	sessionID := fs.String("session", "", "session ID (default: most recent session)")
	out := fs.String("out", "", `output file; "-" or omitted writes to stdout`)
	sanitize := fs.Bool("sanitize", false, "replace home and project paths, redact secrets")
	if err := fs.Parse(args); err != nil {
		return 1
	}
	l, err := loadSession(projectDir, *sessionID)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	e := export.BuildExport(l.row, l.events, l.pairings, l.verdict)
	if *sanitize {
		home, err := os.UserHomeDir()
		if err != nil {
			fmt.Fprintf(stderr, "telltale: cannot find home directory: %v\n", err)
			return 1
		}
		var n int
		e, n = export.Sanitize(e, home, l.row.Cwd)
		fmt.Fprintf(stderr, "telltale: %d redactions made\n", n)
	}
	b, err := json.MarshalIndent(e, "", "  ")
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	b = append(b, '\n')
	if *out == "" || *out == "-" {
		stdout.Write(b)
		return 0
	}
	if err := writeFileAtomic(*out, b); err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	return 0
}

// writeFileAtomic writes data to a temp file beside path, then renames it
// over path, so a reader never sees a half-written file. The file is 0600: it holds the session.
func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".telltale-export-*")
	if errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("cannot write %s: the directory %s does not exist", path, dir)
	}
	if err != nil {
		return fmt.Errorf("cannot write %s: %w", path, err)
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
