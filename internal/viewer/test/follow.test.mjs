// One check of a page that follows a session (viewer-design task 57): ask /state.json, decide, and
// load only what changed. The network is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkOnce } from '../js/follow.js';
import { fixture } from './fixtures.mjs';

const exportFor = (id) => {
  const exp = JSON.parse(JSON.stringify(fixture('caught-guard')));
  exp.session.session_id = id;
  return JSON.stringify(exp);
};
const stateText = (newest, ...counts) => JSON.stringify({ newest, sessions: counts.map(([id, events]) => ({ session_id: id, events })) });
const known = (newest, ...counts) => ({ newest, sessions: counts.map(([id, events]) => ({ id, events })) });
const listText = (...ids) => JSON.stringify(ids.map((id) => ({ session_id: id, verdict: 'UNVERIFIED', steps: 3, first_seen: '2026-12-03T10:00:00Z' })));

// A server whose answers the test sets. Every request is recorded.
function server(answers) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const a = typeof answers[url] === 'function' ? answers[url]() : answers[url];
    if (a === undefined) throw new TypeError('network error');
    if (typeof a === 'number') return { ok: false, status: a, text: async () => '' };
    return { ok: true, status: 200, text: async () => a };
  };
  return { fetchFn, calls };
}
const never = () => false;

test('nothing changed: one request, to /state.json, and no outcome', async () => {
  const s = server({ '/state.json': stateText('a', ['a', 10]) });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  assert.deepEqual(s.calls, ['/state.json']);
  assert.equal(r.ok, true);
  assert.equal(r.outcome, null);
  assert.deepEqual(r.known, known('a', ['a', 10]));
});

test('more events in the session on screen: its export is fetched, and nothing else', async () => {
  const s = server({ '/state.json': stateText('a', ['a', 14]), '/export.json?session=a': exportFor('a') });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  assert.deepEqual(s.calls, ['/state.json', '/export.json?session=a']);
  assert.equal(r.outcome.kind, 'reload');
  assert.equal(r.outcome.session.export.session.session_id, 'a');
  assert.equal(r.outcome.session.fromServer, true);
  assert.equal(r.outcome.list, null, 'the menu is patched from the export, not fetched');
  assert.deepEqual(r.known, known('a', ['a', 14]));
});

test('a newer session while following the newest: its export and the session list are fetched, and it is switched to', async () => {
  const s = server({
    '/state.json': stateText('b', ['b', 2], ['a', 10]),
    '/export.json?session=b': exportFor('b'),
    '/sessions.json': listText('b', 'a'),
  });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  assert.equal(r.outcome.kind, 'switch');
  assert.equal(r.outcome.session.export.session.session_id, 'b');
  assert.deepEqual(r.outcome.list.map((e) => e.session_id), ['b', 'a']);
  assert.deepEqual(s.calls.sort(), ['/export.json?session=b', '/sessions.json', '/state.json']);
  assert.equal(r.known.newest, 'b');
});

test('the first session while the page waits for one is switched to', async () => {
  const s = server({ '/state.json': stateText('a', ['a', 1]), '/export.json?session=a': exportFor('a'), '/sessions.json': listText('a') });
  const r = await checkOnce(s.fetchFn, { known: known(null), shownId: null, isStale: never });
  assert.equal(r.outcome.kind, 'switch');
  assert.equal(r.outcome.session.export.session.session_id, 'a');
});

test('a newer session while on an older one: only the Session menu is refreshed, the page stays', async () => {
  const s = server({ '/state.json': stateText('b', ['b', 1], ['a', 5]), '/sessions.json': listText('b', 'a') });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 5]), shownId: 'old', isStale: never });
  assert.equal(r.outcome.kind, 'menu');
  assert.deepEqual(r.outcome.list.map((e) => e.session_id), ['b', 'a']);
  assert.deepEqual(s.calls.sort(), ['/sessions.json', '/state.json']);
});

test('a newer session wins over a reload while following; on an older session the older one is reloaded, with the menu', async () => {
  const s = server({
    '/state.json': stateText('b', ['b', 1], ['a', 8]),
    '/export.json?session=a': exportFor('a'),
    '/export.json?session=b': exportFor('b'),
    '/sessions.json': listText('b', 'a'),
  });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 5]), shownId: 'a', isStale: never });
  // The page shows 'a', the newest it knew: it is following, so it moves to the new session.
  assert.equal(r.outcome.kind, 'switch');
  const t = server({
    '/state.json': stateText('c', ['c', 1], ['b', 1], ['a', 8]),
    '/export.json?session=a': exportFor('a'),
    '/sessions.json': listText('c', 'b', 'a'),
  });
  const q = await checkOnce(t.fetchFn, { known: known('b', ['b', 1], ['a', 5]), shownId: 'a', isStale: never });
  assert.equal(q.outcome.kind, 'reload');
  assert.equal(q.outcome.session.export.session.session_id, 'a');
  assert.deepEqual(q.outcome.list.map((e) => e.session_id), ['c', 'b', 'a']);
});

test('a failed request is a failed check: no outcome, and what was known stays', async () => {
  for (const table of [
    {},
    { '/state.json': 500 },
    { '/state.json': 'not json' },
    { '/state.json': '<html>another server</html>' },
    { '/state.json': stateText('a', ['a', 14]), '/export.json?session=a': 500 },
    { '/state.json': stateText('a', ['a', 14]), '/export.json?session=a': '{"nope":1}' },
    { '/state.json': stateText('b', ['b', 1], ['a', 10]), '/export.json?session=b': 404 },
  ]) {
    const s = server(table);
    const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
    assert.equal(r.ok, false, JSON.stringify(table));
    assert.equal(r.outcome ?? null, null);
    assert.equal(r.known, undefined, 'a failed check does not advance what is known, so the next one sees the change again');
  }
});

test('a failed menu fetch does not fail the switch', async () => {
  const s = server({ '/state.json': stateText('b', ['b', 2], ['a', 10]), '/export.json?session=b': exportFor('b'), '/sessions.json': 500 });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  assert.equal(r.ok, true);
  assert.equal(r.outcome.kind, 'switch');
  assert.equal(r.outcome.list, null, 'the menu stays as it was');
});

test('a choice made by hand while the check was in flight wins: nothing is applied', async () => {
  let stale = false;
  const s = server({
    '/state.json': () => {
      stale = true; // the person picks a session while the state is on its way
      return stateText('a', ['a', 14]);
    },
    '/export.json?session=a': exportFor('a'),
  });
  const r = await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: () => stale });
  assert.equal(r.stale, true);
  assert.equal(r.outcome ?? null, null);
  assert.equal(r.known, undefined);
  assert.deepEqual(s.calls, ['/state.json'], 'no further request for a result that would be dropped');

  let later = false;
  const t = server({
    '/state.json': stateText('a', ['a', 14]),
    '/export.json?session=a': () => {
      later = true; // ... or while the export is on its way
      return exportFor('a');
    },
  });
  const q = await checkOnce(t.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: () => later });
  assert.equal(q.stale, true);
  assert.equal(q.outcome ?? null, null);
});

test('the poll uses only the server the page came from: every URL is a path of its own', async () => {
  const s = server({
    '/state.json': stateText('b', ['b', 2], ['a', 10]),
    '/export.json?session=b': exportFor('b'),
    '/sessions.json': listText('b', 'a'),
  });
  await checkOnce(s.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  for (const u of s.calls) assert.match(u, /^\/(state|sessions|export)\.json(\?session=[A-Za-z0-9_%.-]+)?$/, u);
});

test('a session id is encoded in the address it is asked at', async () => {
  const s = server({ '/state.json': stateText('a b&c', ['a b&c', 12]), '/export.json?session=a%20b%26c': exportFor('a b&c') });
  const r = await checkOnce(s.fetchFn, { known: known('a b&c', ['a b&c', 10]), shownId: 'a b&c', isStale: never });
  assert.equal(r.outcome.kind, 'reload');
});

test('every outcome carries the id of the session the check began with, so the page can tell when it is no longer shown', async () => {
  const reload = server({ '/state.json': stateText('a', ['a', 14]), '/export.json?session=a': exportFor('a') });
  const r = await checkOnce(reload.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  assert.equal(r.outcome.shownId, 'a');

  const sw = server({ '/state.json': stateText('b', ['b', 2], ['a', 10]), '/export.json?session=b': exportFor('b'), '/sessions.json': listText('b', 'a') });
  const s = await checkOnce(sw.fetchFn, { known: known('a', ['a', 10]), shownId: 'a', isStale: never });
  assert.equal(s.outcome.kind, 'switch');
  assert.equal(s.outcome.shownId, 'a');

  const menu = server({ '/state.json': stateText('b', ['b', 2], ['a', 10]), '/sessions.json': listText('b', 'a') });
  const m = await checkOnce(menu.fetchFn, { known: known('a', ['a', 10]), shownId: 'z', isStale: never });
  assert.equal(m.outcome.kind, 'menu');
  assert.equal(m.outcome.shownId, 'z');
});

test('a page that waits for its first session says so: the outcome carries a null shownId', async () => {
  const s = server({ '/state.json': stateText('a', ['a', 3]), '/export.json?session=a': exportFor('a'), '/sessions.json': listText('a') });
  const r = await checkOnce(s.fetchFn, { known: { newest: null, sessions: [] }, shownId: null, isStale: never });
  assert.equal(r.outcome.kind, 'switch');
  assert.equal(r.outcome.shownId, null);
});
