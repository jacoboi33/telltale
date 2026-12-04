package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

// errNoSessions is what selectSession returns for a database with no session in it. loadSession turns it
// into a nothingRecordedError, which knows the project.
var errNoSessions = errors.New("no sessions recorded")

// nothingRecordedError is the state of a project where Kiro has not run since the hooks were written (or
// the hooks were never written). It names the folder, never the database, and its text says what to do.
type nothingRecordedError struct {
	dir   string
	setUp bool // the folder has the Tell-Tale hook file
}

func (e *nothingRecordedError) Error() string {
	if !e.setUp {
		return fmt.Sprintf("not set up in %s. Run: telltale init", e.dir)
	}
	return fmt.Sprintf("nothing recorded yet in %s. Tell-Tale records Kiro sessions from now on; it cannot read earlier ones. "+
		"Start Kiro in this folder (kiro-cli chat), ask for a change, then run this command again.", e.dir)
}

// isNothingRecorded finds a *nothingRecordedError in err's chain. It is the one way to ask "is this
// project empty": a caller never matches the type itself.
func isNothingRecorded(err error) (*nothingRecordedError, bool) {
	var nr *nothingRecordedError
	ok := errors.As(err, &nr)
	return nr, ok
}

func nothingRecorded(projectDir string) error {
	_, err := os.Stat(filepath.Join(projectDir, hookRel))
	return &nothingRecordedError{dir: projectDir, setUp: err == nil}
}

// errNoSuchSession is wrapped by the error loadSession returns for an ID that was never recorded.
var errNoSuchSession = errors.New("no session")

// loadedSession is everything derived from one session's stored events.
type loadedSession struct {
	row      store.SessionRow
	events   []norm.NormEvent
	pairings []norm.Pairing
	verdict  rules.Verdict
}

// onSessionBuilt is called once for every session buildSession reads and classifies. Tests count it.
var onSessionBuilt = func(sessionID string) {}

// buildSession reads one session's events from st and rules on them. It is the only place a session
// becomes a verdict: `telltale verdict`, `export`, `open`, `sessions` and the stop guard all use it.
func buildSession(st *store.Store, row store.SessionRow) (loadedSession, error) {
	onSessionBuilt(row.SessionID)
	events, err := st.GetEvents(row.SessionID)
	if err != nil {
		return loadedSession{}, err
	}
	l := loadedSession{row: row}
	l.events = norm.ClassifySession(events)
	l.pairings = norm.PairEvents(events)
	l.verdict = rules.RunVerdictIn(row.SessionID, row.Cwd, l.events, l.pairings)
	return l, nil
}

// selectSession builds the session with the given ID from st, or the most recent one when
// sessionID is empty. A database with no session gives errNoSessions in that case.
func selectSession(st *store.Store, sessionID string) (loadedSession, error) {
	sessions, err := st.GetSessions()
	if err != nil {
		return loadedSession{}, err
	}
	if sessionID == "" {
		if len(sessions) == 0 {
			return loadedSession{}, errNoSessions
		}
		return buildSession(st, sessions[0])
	}
	for _, s := range sessions {
		if s.SessionID == sessionID {
			return buildSession(st, s)
		}
	}
	return loadedSession{}, fmt.Errorf("%w with ID %q", errNoSuchSession, sessionID)
}

// unreadable is the error for a database, or anything on the way to it, that is there and cannot be
// read: it names what could not be read and keeps the cause. It is the only place that words it.
func unreadable(path string, err error) error {
	return fmt.Errorf("cannot read %s: %w", path, err)
}

// locateDB is the one place that decides whether a project has a database. Only "no such file" means
// nothing was recorded. Any other error (permission denied, an I/O fault, a path that is not a
// directory) is a fault, reported with the path. It does not open the database, so it creates nothing.
func locateDB(projectDir string) (string, error) {
	path := dbPath(projectDir)
	if _, err := os.Stat(path); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return path, nothingRecorded(projectDir)
		}
		// The path error names the path again; the message already does, so only the cause is kept
		// (it still matches fs.ErrPermission and the other kinds with errors.Is).
		var pe *fs.PathError
		if errors.As(err, &pe) {
			err = pe.Err
		}
		return path, unreadable(path, err)
	}
	return path, nil
}

// openProject opens the project's database. A project without one has nothing recorded (a
// *nothingRecordedError); one that cannot be reached or opened is an error that names the path.
func openProject(projectDir string) (*store.Store, string, error) {
	path, err := locateDB(projectDir)
	if err != nil {
		return nil, path, err
	}
	st, err := store.Open(path)
	if err != nil {
		return nil, path, unreadable(path, err)
	}
	return st, path, nil
}

// openProjectReadOnly is openProject for the page that polls: it opens the database for reading, takes
// no write lock and runs no migration (store.OpenReadOnly). A file with no tables yet is nothing
// recorded, the same as no file.
func openProjectReadOnly(projectDir string) (*store.Store, string, error) {
	path, err := locateDB(projectDir)
	if err != nil {
		return nil, path, err
	}
	st, err := store.OpenReadOnly(path)
	if errors.Is(err, store.ErrNoSchema) {
		return nil, path, nothingRecorded(projectDir)
	}
	if err != nil {
		return nil, path, unreadable(path, err)
	}
	return st, path, nil
}

// loadSession reads one session from the project's database and normalises
// it. An empty sessionID selects the most recent session.
func loadSession(projectDir, sessionID string) (loadedSession, error) {
	st, path, err := openProject(projectDir)
	if err != nil {
		return loadedSession{}, err
	}
	defer st.Close()
	l, err := selectSession(st, sessionID)
	switch {
	case errors.Is(err, errNoSessions):
		return loadedSession{}, nothingRecorded(projectDir)
	case err != nil && !errors.Is(err, errNoSuchSession):
		return loadedSession{}, unreadable(path, err)
	}
	return l, err
}

// verdictUnknown labels a session that has no events to rule on.
const verdictUnknown = "UNKNOWN"

// sessionListing is one session in `telltale sessions --json` and in /sessions.json: the same type, so
// the two cannot differ. start_time is the time of the first event with microseconds; first_seen
// and last_seen are the export's own members. event_count is the number of recorded events; steps is
// the number of steps the export gives the session (export.Export.StepCount), the count the page shows.
type sessionListing struct {
	SessionID   string    `json:"session_id"`
	StartTime   string    `json:"start_time"`
	FirstSeen   time.Time `json:"first_seen"`
	LastSeen    time.Time `json:"last_seen"`
	EventCount  int       `json:"event_count"`
	Steps       int       `json:"steps"`
	Verdict     string    `json:"verdict"`
	ProjectName *string   `json:"project_name"`
}

// listSessions describes every session of the project, newest first, reading and classifying each
// one once. A project with no database has none; one whose database cannot be reached is an error.
func listSessions(projectDir string) ([]sessionListing, error) {
	listing := []sessionListing{}
	st, path, err := openProject(projectDir)
	if _, none := isNothingRecorded(err); none {
		return listing, nil
	}
	if err != nil {
		return nil, err
	}
	defer st.Close()
	rows, err := st.GetSessions()
	if err != nil {
		return nil, unreadable(path, err)
	}
	for _, r := range rows {
		l, err := buildSession(st, r)
		if err != nil {
			return nil, err
		}
		exp := export.BuildExport(l.row, l.events, l.pairings, l.verdict)
		s := exp.Session
		label := verdictUnknown
		if r.EventCount > 0 {
			label = string(l.verdict.Label)
		}
		listing = append(listing, sessionListing{
			SessionID:   r.SessionID,
			StartTime:   r.FirstSeen.UTC().Format("2006-01-02T15:04:05.000000Z"),
			FirstSeen:   s.FirstSeen,
			LastSeen:    s.LastSeen,
			EventCount:  r.EventCount,
			Steps:       exp.StepCount(),
			Verdict:     label,
			ProjectName: s.ProjectName,
		})
	}
	return listing, nil
}
