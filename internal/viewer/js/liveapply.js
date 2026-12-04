// What the page does with what a check found: state in, state out. No DOM, no fetch, no scroll. The
// page (app.js) applies the result, draws, says the sentence and puts the window back.
import { prepareSession } from './steps.js';
import { mergeSessions } from './sessions.js';
import { selectionAfter, verdictAnnouncement, patchListing, sameFinding } from './live.js';

const unchanged = (state) => ({ state, said: null, announced: state.selection, dropped: true });

/**
 * `outcome` is what `checkOnce` (js/follow.js) found: `reload`, `switch` or `menu`. Returns
 *  - `state`: the state to show. A new object; the one passed in is not changed. It is the very
 *    same object when the outcome does not apply;
 *  - `said`: the sentence for the live region when the verdict changed, else null;
 *  - `announced`: the selection the page must count as announced, so that following a session to
 *    its newest step is silent;
 *  - `dropped`: true when nothing was applied (no session to reload, an outcome of another kind).
 * `prepare` is `prepareSession`; a test hands in its own to count the calls.
 */
export function applyOutcome(state, outcome, { prepare = prepareSession } = {}) {
  const before = state.sessions[state.activeSessionIndex] ?? null;
  const label = before?.export?.verdict?.verdict;
  const done = (next, shown) => ({
    state: next,
    said: verdictAnnouncement(label, shown?.export?.verdict?.verdict),
    announced: next.selection,
    dropped: false,
  });

  if (outcome?.kind === 'menu') {
    return { state: { ...state, projectSessions: outcome.list }, said: null, announced: state.selection, dropped: false };
  }

  if (outcome?.kind === 'reload') {
    if (before === null) return unchanged(state);
    const next = prepare(outcome.session);
    next.replaces = before;
    const sessions = state.sessions.slice();
    sessions[state.activeSessionIndex] = next;
    return done({
      ...state,
      sessions,
      selection: selectionAfter(before.steps, state.selection, next.steps),
      activeFindingIndex: sameFinding(before, next, state.activeFindingIndex) ? state.activeFindingIndex : null,
      projectSessions: outcome.list ?? patchListing(state.projectSessions, next),
    }, next);
  }

  if (outcome?.kind === 'switch') {
    const next = prepare(outcome.session);
    const merged = mergeSessions(state.sessions.filter((s) => !s.fromServer), [next]);
    return done({
      ...state,
      sessions: merged.sessions,
      activeSessionIndex: merged.activeIndex,
      waiting: false,
      selection: next.steps.length > 0 ? next.steps.length - 1 : null, // following: stay on the newest step
      activeFindingIndex: null,
      projectSessions: outcome.list ?? state.projectSessions,
    }, next);
  }

  return unchanged(state);
}
