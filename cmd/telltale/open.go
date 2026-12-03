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
	"strings"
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

// listedSession is one entry of /sessions.json.
type listedSession struct {
	SessionID   string    `json:"session_id"`
	FirstSeen   time.Time `json:"first_seen"`
	LastSeen    time.Time `json:"last_seen"`
	EventCount  int       `json:"event_count"`
	Verdict     string    `json:"verdict"`
	ProjectName *string   `json:"project_name"`
}

// listProjectSessions describes every session of the project, newest first.
// A project with no database has none.
func listProjectSessions(projectDir string) ([]listedSession, error) {
	rows, err := listSessions(projectDir)
	if err != nil {
		return nil, err
	}
	out := []listedSession{}
	for _, r := range rows {
		l, err := loadSession(projectDir, r.SessionID)
		if err != nil {
			return nil, err
		}
		s := export.BuildExport(l.row, l.events, l.pairings, l.verdict).Session
		out = append(out, listedSession{
			SessionID: s.SessionID, FirstSeen: s.FirstSeen, LastSeen: s.LastSeen,
			EventCount: s.EventCount, Verdict: r.Verdict, ProjectName: s.ProjectName,
		})
	}
	return out, nil
}

// newOpenHandler serves the embedded viewer and the project's recordings. It
// is read-only: only GET and HEAD are routed.
//
//	/sessions.json         every session of the project, newest first
//	/export.json           the export of ?session=ID, else of the selected
//	                       session (the most recent when selected is empty)
//
// When the project has no recording, /export.json fails and the viewer falls
// back to its bundled samples.
func newOpenHandler(projectDir, selected string) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(viewer.Files))
	mux.HandleFunc("GET /sessions.json", func(w http.ResponseWriter, r *http.Request) {
		list, err := listProjectSessions(projectDir)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, list)
	})
	mux.HandleFunc("GET /export.json", func(w http.ResponseWriter, r *http.Request) {
		id := selected
		if q := r.URL.Query().Get("session"); q != "" {
			id = q
		}
		cur, err := loadSession(projectDir, id)
		if errors.Is(err, errNoSuchSession) {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, export.BuildExport(cur.row, cur.events, cur.pairings, cur.verdict))
	})
	return mux
}

// allowedHost reports whether a Host header names this server: 127.0.0.1, localhost or [::1],
// each with the server's port.
func allowedHost(host, port string) bool {
	h, p, err := net.SplitHostPort(host)
	if err != nil || p != port {
		return false
	}
	h = strings.ToLower(h)
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

// restrictHosts refuses (403) any request whose Host is not one of this server's own names, so a
// web page that rebinds its DNS name to 127.0.0.1 cannot read the recordings. It also tells browsers
// not to share any response with another origin.
func restrictHosts(next http.Handler, port string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if !allowedHost(r.Host, port) {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, v any) {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(append(b, '\n'))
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
	_, boundPort, _ := net.SplitHostPort(ln.Addr().String())
	srv := &http.Server{Handler: restrictHosts(mux, boundPort), ReadHeaderTimeout: 10 * time.Second}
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
