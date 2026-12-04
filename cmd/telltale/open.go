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
	"syscall"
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

// newOpenHandler serves the embedded viewer and the project's recordings. It
// is read-only: only GET and HEAD are routed.
//
//	/sessions.json         every session of the project, newest first
//	/state.json            the newest session's id and the event count of the newest few, for
//	                       the page to poll (no verdict is built; no database gives an empty state)
//	/export.json           the export of ?session=ID, else of the selected
//	                       session (the most recent when selected is empty)
//
// When the project has no recording, /export.json answers 404 and /state.json answers an empty
// state; the viewer then shows its "Nothing recorded yet" page and waits for the first event.
// A fault (a database that cannot be read) answers 500 with a body that names nothing: the cause,
// with the path, goes to logw, which is the stderr of `telltale open`.
func newOpenHandler(projectDir, selected string, logw io.Writer) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(viewer.Files))
	mux.HandleFunc("GET /sessions.json", func(w http.ResponseWriter, r *http.Request) {
		list, err := listSessions(projectDir)
		if err != nil {
			serverError(w, r, logw, err)
			return
		}
		writeJSON(w, r, logw, list)
	})
	mux.HandleFunc("GET /state.json", func(w http.ResponseWriter, r *http.Request) {
		state, err := stateOf(projectDir)
		if err != nil {
			serverError(w, r, logw, err)
			return
		}
		writeJSON(w, r, logw, state)
	})
	mux.HandleFunc("GET /export.json", func(w http.ResponseWriter, r *http.Request) {
		id := selected
		if q := r.URL.Query().Get("session"); q != "" {
			id = q
		}
		cur, err := loadSession(projectDir, id)
		if _, none := isNothingRecorded(err); none || errors.Is(err, errNoSuchSession) {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, logw, err)
			return
		}
		writeJSON(w, r, logw, export.BuildExport(cur.row, cur.events, cur.pairings, cur.verdict))
	})
	return mux
}

// serverError answers 500. The body is the same for every fault, so a page, or anything else that can
// reach the port, learns nothing about the machine (a path, a database error). What went wrong is
// written to logw, one line, for the person who ran the command.
func serverError(w http.ResponseWriter, r *http.Request, logw io.Writer, err error) {
	fmt.Fprintf(logw, "telltale: %s: %v\n", r.URL.Path, err)
	http.Error(w, "internal error", http.StatusInternalServerError)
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

func writeJSON(w http.ResponseWriter, r *http.Request, logw io.Writer, v any) {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		serverError(w, r, logw, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(append(b, '\n'))
}

// defaultOpenPort is the port `telltale open` tries first. Tests replace it.
var defaultOpenPort = 7999

// extraOpenPorts is how many ports after the first are tried when it is busy.
const extraOpenPorts = 20

// addrInUse reports whether err says the port is taken. The errno is the answer: syscall.EADDRINUSE
// is what bind returns on Linux and macOS. On Windows the same fault is WSAEADDRINUSE, a different
// number that syscall.EADDRINUSE does not match, and the standard library has no portable name for
// it, so the words of the system's message are the fallback there (and for any error that lost its
// errno on the way). Both are tested.
func addrInUse(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, syscall.EADDRINUSE) {
		return true
	}
	msg := err.Error()
	return strings.Contains(msg, "address already in use") || strings.Contains(msg, "Only one usage of each socket address")
}

func listenOn(port int) (net.Listener, error) {
	return net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
}

// errNoFreePort is what scanPorts returns when every port of the range is taken.
var errNoFreePort = errors.New("no free port")

// scanPorts is the one port scan. It tries the ports from first to last (at most 65535) in order
// with listen and returns the first listener that binds, with its port. A port that is in use is
// skipped; any other error stops the scan and is returned. When every port is taken it returns
// errNoFreePort.
func scanPorts(first, last int, listen func(port int) (net.Listener, error)) (net.Listener, int, error) {
	for p := first; p <= last && p <= 65535; p++ {
		ln, err := listen(p)
		if err == nil {
			return ln, p, nil
		}
		if !addrInUse(err) {
			return nil, 0, err
		}
	}
	return nil, 0, errNoFreePort
}

// bindOpen binds the viewer's port with listen. With an explicit port it binds that port or fails
// with a message that suggests another. Without one it binds the first free port from the default up
// to extraOpenPorts further, so that two projects can each run `telltale open`.
//
// The suggestion is a port that bound a moment ago and was let go again, so another program can take
// it before the person types it; the message says so. When no port near is free, or the scan failed,
// it suggests `--port 0`, which asks the system for a free one.
func bindOpen(listen func(port int) (net.Listener, error), port int, explicit bool) (net.Listener, error) {
	if explicit {
		ln, err := listen(port)
		if err == nil || !addrInUse(err) {
			return ln, err
		}
		try := "0"
		if probe, p, err := scanPorts(port+1, port+extraOpenPorts, listen); err == nil {
			probe.Close()
			try = strconv.Itoa(p) + " (it looked free a moment ago)"
		}
		return nil, fmt.Errorf("port %d is already in use (another telltale open?). Try: telltale open --port %s", port, try)
	}
	ln, _, err := scanPorts(port, port+extraOpenPorts, listen)
	if errors.Is(err, errNoFreePort) {
		return nil, fmt.Errorf("ports %d to %d are all in use (other telltale open?). Try: telltale open --port 0", port, min(port+extraOpenPorts, 65535))
	}
	return ln, err
}

// listenForOpen is bindOpen on the real network.
func listenForOpen(port int, explicit bool) (net.Listener, error) {
	return bindOpen(listenOn, port, explicit)
}

// waitsForFirstEvent reports whether err is "nothing recorded yet" in a folder where Tell-Tale is set
// up and no session was asked for by name. `open` then serves an empty page that fills in when
// Kiro runs. A folder that is not set up, a named session and any other error stay errors.
func waitsForFirstEvent(err error, sessionID string) bool {
	nr, none := isNothingRecorded(err)
	return sessionID == "" && none && nr.setUp
}

// runOpen implements `telltale open [--session ID] [--port N] [--no-browser]`. It serves the
// embedded viewer and the project's unsanitised exports on 127.0.0.1 until ctx
// is cancelled, and opens the default browser unless --no-browser is given.
// Only GET and HEAD are accepted.
func runOpen(ctx context.Context, args []string, stdout, stderr io.Writer, projectDir string) int {
	flags := flag.NewFlagSet("open", flag.ContinueOnError)
	flags.SetOutput(stderr)
	sessionID := flags.String("session", "", "session ID (default: most recent session)")
	port := flags.Int("port", defaultOpenPort, fmt.Sprintf("port to listen on, 127.0.0.1 only (default %d; when the default is busy and --port is not given, the next %d are tried)", defaultOpenPort, extraOpenPorts))
	noBrowser := flags.Bool("no-browser", false, "print the URL but do not open a browser")
	if err := flags.Parse(args); err != nil {
		return 1
	}
	if _, err := loadSession(projectDir, *sessionID); err != nil && !waitsForFirstEvent(err, *sessionID) {
		fmt.Fprintf(stderr, "telltale: %v\n", err)
		return 1
	}
	// Without --session the page follows the project: /export.json is the newest session at the time
	// it is asked, so a session recorded after this started is the one a reload shows.
	mux := newOpenHandler(projectDir, *sessionID, stderr)
	portGiven := false
	flags.Visit(func(f *flag.Flag) { portGiven = portGiven || f.Name == "port" })
	ln, err := listenForOpen(*port, portGiven)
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
