// What the person does by hand on the page: choosing a session of the list and opening files. Each
// one is a choice, so each drops the check that is still in flight: its result was decided for what
// was on screen before and must not land on what the person picked (viewer-design task 64).
// The page's functions are handed in, so the order is tested without a page.

/**
 * `latest` is the page's request counter (js/latest.js). `loadFiles(files)` resolves
 * `{ sessions, errors }`; `addSessions` and `setActiveSession` change the page's state, `setError`
 * sets its error boxes and `render` draws it.
 */
export function createChoices({ latest, setActiveSession, addSessions, loadFiles, setError, render }) {
  return {
    /** Shows another session of the list. */
    chooseSession(index) {
      latest.cancel();
      setActiveSession(index);
      render();
    },

    /** Adds the sessions of the opened files and shows the first. The counter moves where the page changes. */
    async openFiles(files) {
      const { sessions, errors } = await loadFiles(files);
      latest.cancel();
      addSessions(sessions);
      setError(errors);
      render();
    },
  };
}
