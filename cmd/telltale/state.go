package main

// stateSessions is how many of the newest sessions /state.json lists. The page follows the newest
// one and the one it shows; a few more keep the Session menu honest without reading everything.
const stateSessions = 5

// openState is the body of /state.json: the newest session's id (null when nothing is recorded)
// and, for each of the newest few sessions, its number of events. It is the whole of what the page
// polls, so it holds no verdict and no text of a recording.
type openState struct {
	Newest   *string        `json:"newest"`
	Sessions []stateSession `json:"sessions"`
}

type stateSession struct {
	SessionID string `json:"session_id"`
	Events    int    `json:"events"`
}

// stateOf reads the project's state with one query. A project with no database is an empty state
// and stays untouched: opening the store would create it. A database that cannot be reached or
// read is an error, not an empty state. The page asks every two seconds, so the store is opened for
// reading only: a poll takes no write lock and never queues with `telltale record`.
func stateOf(projectDir string) (openState, error) {
	state := openState{Sessions: []stateSession{}}
	st, path, err := openProjectReadOnly(projectDir)
	if _, none := isNothingRecorded(err); none {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	defer st.Close()
	rows, err := st.GetSessionStates(stateSessions)
	if err != nil {
		return state, unreadable(path, err)
	}
	for _, r := range rows {
		state.Sessions = append(state.Sessions, stateSession{SessionID: r.SessionID, Events: r.Events})
	}
	if len(state.Sessions) > 0 {
		state.Newest = &state.Sessions[0].SessionID
	}
	return state, nil
}
