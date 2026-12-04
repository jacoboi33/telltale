// The page's live behaviour, without the page: when it polls, what it asks, what it hands back.
// The state, the network, the timers and the request counter are handed in, so the rules are
// testable in Node. It never draws and never shows an error: a failed check only changes the status.
import { createPoller } from './poller.js';
import { checkOnce } from './follow.js';
import { shouldPoll, baseline } from './live.js';

/**
 * `context()` gives `{ staticMode, localMode, waiting }`. `onOutcome` receives what `checkOnce` found
 * (reload, switch or menu) and applies it. `onStatus` hears 'live', 'lost' or null. `latest` is the
 * page's request counter: a session picked by hand while a check is in flight wins.
 */
export function createLivePage({ state, context, fetchFn, latest, isHidden, setTimer, clearTimer, onStatus, onOutcome }) {
  let known = null;
  let knownFor;

  const shown = () => state.sessions[state.activeSessionIndex] ?? null;

  // The baseline is made from the session on screen, again whenever another one is shown.
  function knownState(session) {
    const shownId = session?.export?.session?.session_id ?? null;
    if (known === null || knownFor !== shownId) {
      known = baseline({
        shownId,
        shownEvents: session?.export?.events?.length ?? 0,
        newest: shownId === null ? null : state.projectSessions?.[0]?.session_id ?? shownId,
      });
      knownFor = shownId;
    }
    return { known, shownId };
  }

  async function check() {
    const { known: from, shownId } = knownState(shown());
    const stamp = latest.stamp();
    const r = await checkOnce(fetchFn, { known: from, shownId, isStale: () => latest.isStale(stamp) });
    if (!r.ok) return false;
    if (r.stale) return true; // a choice by hand won; the connection itself is fine
    known = r.known;
    if (r.outcome) onOutcome(r.outcome);
    return true;
  }

  const poller = createPoller({
    check,
    isHidden,
    setTimer,
    clearTimer,
    onStatus: (s) => {
      state.liveStatus = s;
      onStatus(s);
    },
  });

  return {
    /** Starts or stops polling for what the page shows now; true while it polls. Safe to call on every draw. */
    sync() {
      const should = shouldPoll({ ...context(), session: shown() });
      state.live = should;
      if (should) poller.start();
      else poller.stop();
      return should;
    },
    visibilityChanged: () => poller.visibilityChanged(),
  };
}
