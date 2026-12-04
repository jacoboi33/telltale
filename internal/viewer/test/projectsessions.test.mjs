import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadInitial, loadProjectSessions, loadServerSession } from '../js/loader.js';
import { projectSessionChoice } from '../js/sessions.js';
import { formatTimestamp } from '../js/format.js';

const exportText = readFileSync(fileURLToPath(new URL('./fixtures/legacy-median-fix.export.json', import.meta.url)), 'utf8');

const entry = (id, over = {}) => ({
  session_id: id,
  first_seen: '2026-12-03T09:45:08Z',
  last_seen: '2026-12-03T09:50:00Z',
  event_count: 12,
  steps: 9,
  verdict: 'VERIFIED',
  project_name: 'mathx-demo',
  ...over,
});

function fakeFetch(table, calls = []) {
  return async (url) => {
    calls.push(url);
    if (!(url in table)) throw new TypeError('network error');
    const v = table[url];
    if (typeof v === 'number') return { ok: false, status: v, text: async () => '' };
    return { ok: true, status: 200, text: async () => (typeof v === 'string' ? v : JSON.stringify(v)) };
  };
}

test('the switcher appears only for more than one session, newest first as served', () => {
  assert.equal(projectSessionChoice([], null), null);
  assert.equal(projectSessionChoice([entry('a')], 'a'), null);
  const c = projectSessionChoice([entry('b'), entry('a')], 'a');
  assert.deepEqual(c.options.map((o) => o.value), ['b', 'a']);
  assert.equal(c.selected, 'a');
});

test('an option reads "<started time> · <VERDICT> · N steps" from the listing\'s steps member', () => {
  const c = projectSessionChoice([entry('b', { verdict: 'UNVERIFIED', steps: 7, event_count: 29 }), entry('a', { steps: 1 })], 'b');
  const started = formatTimestamp('2026-12-03T09:45:08Z');
  assert.equal(c.options[0].text, `${started} · UNVERIFIED · 7 steps`);
  assert.equal(c.options[1].text, `${started} · VERIFIED · 1 step`);
});

test('without a steps member the label leaves the count out and never shows the event count', () => {
  const started = formatTimestamp('2026-12-03T09:45:08Z');
  for (const bad of [undefined, null, '7', 7.5, NaN]) {
    const c = projectSessionChoice([entry('b', { steps: bad, event_count: 29 }), entry('a')], 'b');
    assert.equal(c.options[0].text, `${started} · VERIFIED`);
    assert.doesNotMatch(c.options[0].text, /29/);
  }
  const noMember = entry('b', { event_count: 29 });
  delete noMember.steps;
  assert.equal(projectSessionChoice([noMember, entry('a')], 'b').options[0].text, `${started} · VERIFIED`);
});

test('a missing start time or verdict reads "unavailable", and an unknown id selects nothing', () => {
  const c = projectSessionChoice([entry('a', { first_seen: null, verdict: undefined }), entry('b')], 'zzz');
  assert.match(c.options[0].text, /^unavailable · unavailable · 9 steps$/);
  assert.equal(c.selected, null);
});

test('loadProjectSessions reads /sessions.json', async () => {
  const calls = [];
  const list = await loadProjectSessions(fakeFetch({ '/sessions.json': [entry('b'), entry('a')] }, calls));
  assert.deepEqual(list.map((e) => e.session_id), ['b', 'a']);
  assert.deepEqual(calls, ['/sessions.json']);
});

test('a static copy has no /sessions.json: 404, network error, HTML or junk all give an empty list', async () => {
  for (const answer of [404, undefined, '<!doctype html><html></html>', '{"a":1}', 'null']) {
    const table = answer === undefined ? {} : { '/sessions.json': answer };
    assert.deepEqual(await loadProjectSessions(fakeFetch(table)), []);
  }
});

test('entries without a session_id are dropped', async () => {
  const list = await loadProjectSessions(fakeFetch({ '/sessions.json': [entry('a'), { verdict: 'X' }, null, 5] }));
  assert.deepEqual(list.map((e) => e.session_id), ['a']);
});

test('loadServerSession asks for ?session=<id>, encoded, and returns a session from the server', async () => {
  const calls = [];
  const r = await loadServerSession(fakeFetch({ '/export.json?session=a%20b%2Fc': exportText }, calls), 'a b/c');
  assert.equal(r.ok, true);
  assert.deepEqual(calls, ['/export.json?session=a%20b%2Fc']);
  assert.equal(r.session.fromServer, true);
  assert.equal(r.session.isSample, false);
});

test('loadServerSession reports a failed request or a bad export instead of throwing', async () => {
  const gone = await loadServerSession(fakeFetch({ '/export.json?session=a': 404 }), 'a');
  assert.equal(gone.ok, false);
  const bad = await loadServerSession(fakeFetch({ '/export.json?session=a': '{"x":1}' }), 'a');
  assert.equal(bad.ok, false);
  assert.ok(bad.error.message);
});

test('the session the page opened with is marked as coming from the server', async () => {
  const r = await loadInitial(fakeFetch({ '/export.json': exportText }));
  assert.equal(r.sessions[0].fromServer, true);
});
