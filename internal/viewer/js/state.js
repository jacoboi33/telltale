// State shape from design.md. app.js owns the one live instance.

export function createState() {
  return {
    sessions: [],
    samples: [],
    // What `telltale open` lists at /sessions.json; empty in a static copy.
    projectSessions: [],
    activeSessionIndex: 0,
    selection: null,
    activeFindingIndex: null,
    loading: false,
    error: null,
  };
}
