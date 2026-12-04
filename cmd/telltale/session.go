package main

import (
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/jacoboi33/telltale/internal/export"
	"github.com/jacoboi33/telltale/internal/norm"
	"github.com/jacoboi33/telltale/internal/rules"
	"github.com/jacoboi33/telltale/internal/store"
)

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
// sessionID is empty. path names the database in the error for a project with no sessions.
func selectSession(st *store.Store, sessionID, path string) (loadedSession, error) {
	sessions, err := st.GetSessions()
	if err != nil {
		return loadedSession{}, err
	}
	if sessionID == "" {
		if len(sessions) == 0 {
			return loadedSession{}, fmt.Errorf("no sessions recorded in %s", path)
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

// openProject opens the project's database, which must exist.
func openProject(projectDir string) (*store.Store, string, error) {
	path := dbPath(projectDir)
	if _, err := os.Stat(path); err != nil {
		return nil, path, fmt.Errorf("no recordings found at %s", path)
	}
	st, err := store.Open(path)
	return st, path, err
}

// loadSession reads one session from the project's database and normalises
// it. An empty sessionID selects the most recent session.
func loadSession(projectDir, sessionID string) (loadedSession, error) {
	st, path, err := openProject(projectDir)
	if err != nil {
		return loadedSession{}, err
	}
	defer st.Close()
	return selectSession(st, sessionID, path)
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
// one once. A project with no database has none.
func listSessions(projectDir string) ([]sessionListing, error) {
	listing := []sessionListing{}
	if _, err := os.Stat(dbPath(projectDir)); err != nil {
		return listing, nil
	}
	st, _, err := openProject(projectDir)
	if err != nil {
		return nil, err
	}
	defer st.Close()
	rows, err := st.GetSessions()
	if err != nil {
		return nil, err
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
