// The evidence and detail panels have nothing to show before a session is on screen: there is no
// step to select. They are hidden then and come back with the first event.

/** True when no session is on screen (the page waits, has no server, or points at nothing). */
export function panelsHidden(state) {
  return !state.sessions[state.activeSessionIndex];
}

/** Hides or shows the wrapper of the two panels (`#columns`) to match the state. */
export function syncPanels(doc, state) {
  const columns = doc.getElementById('columns');
  if (columns) columns.hidden = panelsHidden(state);
}
