// What a page that follows a session decides. Pure: no DOM, no fetch, no timers. The page is "live"
// only when `telltale open` serves it and it shows a recorded project session of that server (or
// waits for the first one); the static demo, a bundled sample and an opened file never poll.

export const POLL_MS = 2000;
export const MAX_DELAY_MS = 30000;

/** How long to wait before the next check, after `failures` checks in a row failed: 2, 2, 4, 8 ... 30 seconds. */
export function delayAfter(failures) {
  if (!(failures > 1)) return POLL_MS;
  return Math.min(POLL_MS * 2 ** (failures - 1), MAX_DELAY_MS);
}

/** True when this page should follow the session: served by `telltale open`, and showing (or waiting for) its recording. */
export function shouldPoll({ staticMode, localMode, waiting, session }) {
  if (staticMode || !localMode) return false;
  return session ? session.fromServer === true : waiting === true;
}

/**
 * What the page knows before the first answer: the session on screen with the number of events its
 * export holds, and the newest session it knows of. Built from the page itself, so an event recorded
 * between loading the export and the first check still counts as news.
 */
export function baseline({ shownId, shownEvents, newest }) {
  return { newest, sessions: shownId === null ? [] : [{ id: shownId, events: shownEvents }] };
}

const countOf = (state, id) => state.sessions.find((e) => e.id === id)?.events;

/**
 * Compares the last known state with the new one, for the session on screen (`shownId`, null while
 * the page waits for a first session). `action` is `none`, `reload` (the session on screen has more
 * events) or `newer` (a newer session exists). `follow` says the person was on the newest session, so
 * a newer one should be shown; when it is false only the Session menu changes. `reload` is true
 * whenever the session on screen has new events, with either action.
 */
export function decide(known, next, shownId) {
  const newer = next.newest !== null && next.newest !== known.newest;
  const follow = shownId === known.newest;
  const now = countOf(next, shownId);
  const reload = shownId !== null && now !== undefined && now > (countOf(known, shownId) ?? 0);
  return { action: newer ? 'newer' : reload ? 'reload' : 'none', follow, reload };
}

/**
 * The step to select after the session on screen was loaded again. A person on the last step stays
 * on the last step ("following"). Anyone else keeps the step, found by its number. Null for no steps.
 */
export function selectionAfter(oldSteps, oldSelection, newSteps) {
  const last = newSteps.length - 1;
  if (last < 0) return null;
  if (oldSelection === null) return oldSteps.length === 0 ? last : null;
  if (oldSelection === oldSteps.length - 1) return last;
  const number = oldSteps[oldSelection]?.stepNumber;
  const at = newSteps.findIndex((s) => s.stepNumber === number);
  return at !== -1 ? at : Math.min(oldSelection, last);
}

/** The sentence for the polite live region when the verdict changed, else null. */
export function verdictAnnouncement(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string' || before === after) return null;
  return `Verdict is now ${after.replace(/_/g, ' ')}`;
}

const MARKS = { live: '● LIVE', lost: '● connection lost, retrying' };

/** The mark for the monitor header while the page follows a session; null when it does not. */
export function markFor(status) {
  return Object.prototype.hasOwnProperty.call(MARKS, status) ? MARKS[status] : null;
}

/** The Session menu's list with the entry of the loaded session brought up to date, without asking the server. */
export function patchListing(list, session) {
  const id = session?.export?.session?.session_id;
  return list.map((e) => (e.session_id === id
    ? { ...e, verdict: session.export.verdict.verdict, steps: session.steps.length, event_count: session.export.events.length }
    : e));
}

/**
 * True when the finding the person opened (`index`) is still the same one in the session that
 * replaced it: both have a finding at that position and its rule is the same. Two missing lists, a
 * finding with no rule id, or no opened finding are never "the same finding".
 */
export function sameFinding(before, next, index) {
  if (!Number.isInteger(index) || index < 0) return false;
  const was = before?.export?.verdict?.findings?.[index]?.rule_id;
  const now = next?.export?.verdict?.findings?.[index]?.rule_id;
  return typeof was === 'string' && was === now;
}
