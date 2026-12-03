// State shape from design.md. app.js owns the one live instance.

export function createState() {
  return {
    sessions: [],
    samples: [],
    activeSessionIndex: 0,
    selection: null,
    activeFindingIndex: null,
    loading: false,
    error: null,
  };
}
