package main

import (
	"bytes"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/jacoboi33/telltale/internal/viewer"
)

// runSiteCmd implements `telltale site --out DIR [--force]`: it writes the
// embedded viewer, with its bundled samples, to DIR so that a static copy can
// be hosted anywhere. DIR is created when missing. A directory that already
// holds files is refused unless --force is given; --force overwrites the files
// it writes and removes nothing.
func runSiteCmd(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("site", flag.ContinueOnError)
	flags.SetOutput(stderr)
	out := flags.String("out", "", "directory to write the static viewer to (required)")
	force := flags.Bool("force", false, "write into a directory that is not empty")
	if err := flags.Parse(args); err != nil {
		return 1
	}
	if *out == "" {
		fmt.Fprintln(stderr, "telltale: site needs --out <dir>")
		return 1
	}
	if err := writeSite(*out, *force); err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	fmt.Fprintf(stdout, "wrote the viewer to %s\n", *out)
	return 0
}

func writeSite(dir string, force bool) error {
	entries, err := os.ReadDir(dir)
	switch {
	case err == nil:
		if len(entries) > 0 && !force {
			return fmt.Errorf("%s is not empty; use --force to write into it", dir)
		}
	case os.IsNotExist(err):
	default:
		return err
	}
	return fs.WalkDir(viewer.Files, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		target := filepath.Join(dir, filepath.FromSlash(p))
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		b, err := fs.ReadFile(viewer.Files, p)
		if err != nil {
			return err
		}
		if p == "index.html" {
			if b, err = staticIndex(b); err != nil {
				return err
			}
		}
		return os.WriteFile(target, b, 0o644)
	})
}

// staticMeta tells the viewer that no server answers /export.json or /sessions.json, so it
// does not ask for them. `telltale open` serves the embedded index.html, which has no marker.
const staticMeta = "  <meta name=\"telltale-mode\" content=\"static\">\n"

// staticIndex returns index.html with the static marker as the last element of <head>.
func staticIndex(html []byte) ([]byte, error) {
	i := bytes.Index(html, []byte("</head>"))
	if i < 0 {
		return nil, errors.New("the embedded index.html has no </head>")
	}
	out := append([]byte(nil), html[:i]...)
	out = append(out, staticMeta...)
	return append(out, html[i:]...), nil
}
