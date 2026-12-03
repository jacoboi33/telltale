package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"strconv"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/viewer"
)

// openBrowser opens url in the default browser. Tests replace it.
var openBrowser = launchBrowser

// browserCommand returns the command that opens url on goos, or nil when the
// OS has no known opener.
func browserCommand(goos, url string) []string {
	switch goos {
	case "darwin":
		return []string{"open", url}
	case "linux":
		return []string{"xdg-open", url}
	case "windows":
		return []string{"rundll32", "url.dll,FileProtocolHandler", url}
	}
	return nil
}

// launchBrowser starts the OS opener and does not wait for it.
func launchBrowser(url string) error {
	argv := browserCommand(runtime.GOOS, url)
	if argv == nil {
		return fmt.Errorf("no browser opener for %s", runtime.GOOS)
	}
	cmd := exec.Command(argv[0], argv[1:]...)
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait() // reap the child
	return nil
}

// newOpenHandler serves the embedded viewer and, at /export.json, the export of
// the selected session (the most recent one when selected is empty). It is
// read-only: only GET and HEAD are routed. When the project has no recording,
// /export.json fails, and the viewer falls back to its bundled samples.
func newOpenHandler(projectDir, selected string) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(viewer.Files))
	mux.HandleFunc("GET /export.json", func(w http.ResponseWriter, r *http.Request) {
		cur, err := loadSession(projectDir, selected)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		b, err := json.MarshalIndent(export.BuildExport(cur.row, cur.events, cur.pairings, cur.verdict), "", "  ")
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(append(b, '\n'))
	})
	return mux
}

// runOpen implements `telltale open [--session ID] [--port N] [--no-browser]`. It serves the
// embedded viewer and the session's unsanitised export on 127.0.0.1 until ctx
// is cancelled, and opens the default browser unless --no-browser is given.
// Only GET and HEAD are accepted.
func runOpen(ctx context.Context, args []string, stdout, stderr io.Writer, projectDir string) int {
	flags := flag.NewFlagSet("open", flag.ContinueOnError)
	flags.SetOutput(stderr)
	sessionID := flags.String("session", "", "session ID (default: most recent session)")
	port := flags.Int("port", 7999, "port to listen on (127.0.0.1 only)")
	noBrowser := flags.Bool("no-browser", false, "print the URL but do not open a browser")
	if err := flags.Parse(args); err != nil {
		return 1
	}
	l, err := loadSession(projectDir, *sessionID)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	id := l.row.SessionID
	mux := newOpenHandler(projectDir, id)
	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(*port)))
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	url := "http://" + ln.Addr().String()
	fmt.Fprintln(stdout, url)
	if !*noBrowser {
		_ = openBrowser(url) // a missing browser must not stop the server
	}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(sctx)
	}()
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	return 0
}
