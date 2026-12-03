package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/viewer"
)

// runOpen implements `telltale open [--session ID] [--port N]`. It serves the
// embedded viewer and the session's unsanitised export on 127.0.0.1 until ctx
// is cancelled. Only GET and HEAD are accepted.
func runOpen(ctx context.Context, args []string, stdout, stderr io.Writer, projectDir string) int {
	flags := flag.NewFlagSet("open", flag.ContinueOnError)
	flags.SetOutput(stderr)
	sessionID := flags.String("session", "", "session ID (default: most recent session)")
	port := flags.Int("port", 7999, "port to listen on (127.0.0.1 only)")
	if err := flags.Parse(args); err != nil {
		return 1
	}
	l, err := loadSession(projectDir, *sessionID)
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	id := l.row.SessionID
	static, err := fs.Sub(viewer.Files, ".")
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(static))
	mux.HandleFunc("GET /export.json", func(w http.ResponseWriter, r *http.Request) {
		cur, err := loadSession(projectDir, id)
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
	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(*port)))
	if err != nil {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	fmt.Fprintf(stdout, "http://%s\n", ln.Addr())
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
