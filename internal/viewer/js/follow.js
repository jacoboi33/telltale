// One check of a page that follows a session: ask /state.json (one small answer), decide with live.js,
// and fetch only what changed. Network access is handed in. It returns what the page should apply and
// changes nothing itself.
import { loadState, loadServerSession, loadProjectSessions } from './loader.js';
import { decide } from './live.js';

const list = async (fetchFn) => {
  const sessions = await loadProjectSessions(fetchFn);
  return sessions.length > 0 ? sessions : null;
};

/**
 * `known` is the last state the page knew (live.js `baseline`, or the last answer), `shownId` the
 * session on screen (null while waiting), and `isStale()` says a choice was made by hand since the
 * check began, which then wins.
 *
 * Returns `{ ok: false }` when a request failed (nothing is advanced, so the next check sees the same
 * change), `{ ok: true, stale: true }` when a choice by hand made the result moot, and otherwise
 * `{ ok: true, known, outcome }` where `outcome` is null, or one of
 *  - `{ kind: 'reload', shownId, session, list }`  the session on screen has new events (`list`: the menu, when a newer one exists too);
 *  - `{ kind: 'switch', shownId, session, list }`  a newer session exists and the person was following the newest;
 *  - `{ kind: 'menu', shownId, list }`             a newer session exists and the person is on another one.
 * `shownId` is the session the check began with (null while the page waited for its first). The page
 * applies a reload or a switch only while that session is still the one on screen.
 * A `list` of null means "leave the menu as it is".
 */
export async function checkOnce(fetchFn, { known, shownId, isStale }) {
  const next = await loadState(fetchFn);
  if (next === null) return { ok: false };
  if (isStale()) return { ok: true, stale: true };
  const kept = next.newest === null ? known : next;
  const d = decide(known, next, shownId);
  if (d.action === 'none') return { ok: true, known: kept, outcome: null };

  const done = (outcome) => (isStale() ? { ok: true, stale: true } : { ok: true, known: kept, outcome });
  if (d.action === 'newer' && d.follow) {
    const [r, menu] = await Promise.all([loadServerSession(fetchFn, next.newest), list(fetchFn)]);
    return r.ok ? done({ kind: 'switch', shownId, session: r.session, list: menu }) : { ok: false };
  }
  if (d.reload) {
    const [r, menu] = await Promise.all([loadServerSession(fetchFn, shownId), d.action === 'newer' ? list(fetchFn) : null]);
    return r.ok ? done({ kind: 'reload', shownId, session: r.session, list: menu }) : { ok: false };
  }
  const menu = await list(fetchFn);
  return menu === null ? { ok: false } : done({ kind: 'menu', shownId, list: menu });
}
