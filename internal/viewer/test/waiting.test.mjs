// `telltale open` in a folder where Tell-Tale is set up and nothing is recorded yet
// (viewer-design task 56): the page says so instead of showing a bundled sample.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadInitial, parseState } from '../js/loader.js';
import { WAITING, renderWaiting, renderNoSession, NO_SESSION } from '../js/errors.js';
import { createState } from '../js/state.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const sampleText = read('test/fixtures/legacy-median-fix.export.json');
const indexText = read('sample/index.json');

function fakeFetch(table, calls = []) {
  return async (url) => {
    calls.push(url);
    if (!(url in table)) throw new TypeError('network error');
    const v = table[url];
    if (typeof v === 'number') return { ok: false, status: v, text: async () => '' };
    return { ok: true, status: 200, text: async () => v };
  };
}
const EMPTY = '{"newest":null,"sessions":[]}';
const samples = { 'sample/index.json': indexText, 'sample/proven.export.json': sampleText };
const load = (table, calls, opts) => loadInitial(fakeFetch(table, calls), () => {}, () => {}, opts);

test('an empty state behind a 404 export is a server with nothing recorded: no sample, a waiting page', async () => {
  const calls = [];
  const r = await load({ '/export.json': 404, '/state.json': EMPTY, ...samples }, calls);
  assert.equal(r.localMode, true);
  assert.equal(r.waiting, true);
  assert.deepEqual([r.sessions, r.samples, r.none, r.error], [[], [], false, null]);
  assert.deepEqual(calls, ['/export.json', '/state.json'], 'the bundled samples are not even requested');
});

test('a host with no /state.json (a static host, python -m http.server) still shows the first sample', async () => {
  for (const state of [404, 'network']) {
    const calls = [];
    const table = { '/export.json': 404, ...samples };
    if (state === 404) table['/state.json'] = 404;
    const r = await load(table, calls);
    assert.equal(r.localMode, false, String(state));
    assert.equal(r.waiting, false, String(state));
    assert.equal(r.sessions[0].isSample, true, String(state));
  }
});

test('an answer that is not a state (a host serving its own page, junk, the wrong shape) is not one', async () => {
  for (const body of ['<!doctype html><title>x</title>', 'not json', '{}', '[]', 'null', '{"sessions":"x","newest":null}', '{"newest":5,"sessions":[]}', '{"newest":null}']) {
    const r = await load({ '/export.json': 404, '/state.json': body, ...samples });
    assert.equal(r.waiting, false, body);
    assert.equal(r.localMode, false, body);
    assert.equal(r.sessions[0]?.isSample, true, body);
  }
});

test('a static copy asks for neither /export.json nor /state.json', async () => {
  const calls = [];
  const r = await load({ ...samples }, calls, { staticMode: true });
  assert.equal(r.waiting, false);
  assert.ok(!calls.includes('/state.json') && !calls.includes('/export.json'), calls.join());
});

test('a readable export is shown as before and /state.json is not asked', async () => {
  const calls = [];
  const r = await load({ '/export.json': sampleText, '/state.json': EMPTY }, calls);
  assert.equal(r.localMode, true);
  assert.equal(r.waiting, false);
  assert.deepEqual(calls, ['/export.json']);
});

test('parseState reads the newest id and the count of each listed session, and refuses anything else', () => {
  const s = parseState('{"newest":"b","sessions":[{"session_id":"b","events":3},{"session_id":"a","events":9}]}');
  assert.deepEqual(s, { newest: 'b', sessions: [{ id: 'b', events: 3 }, { id: 'a', events: 9 }] });
  assert.deepEqual(parseState(EMPTY), { newest: null, sessions: [] });
  assert.equal(parseState('{"newest":"a","sessions":[{"session_id":"a","events":"3"}]}'), null);
  assert.equal(parseState('{"newest":"a","sessions":[{"session_id":"","events":3}]}'), null);
  assert.equal(parseState('{"newest":"a","sessions":[{"session_id":"a","events":-1}]}'), null);
  assert.equal(parseState('{"newest":"zzz","sessions":[{"session_id":"a","events":1}]}'), null, 'the newest is the first listed');
  assert.equal(parseState('{"newest":null,"sessions":[{"session_id":"a","events":1}]}'), null);
  assert.equal(parseState(''), null);
  assert.equal(parseState(null), null);
});

// ---- The words and the DOM ----

function fakeDocument() {
  const make = (tag) => ({
    tag, className: '', children: [],
    set textContent(v) { this.children = [String(v)]; },
    get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); },
    append(...n) { this.children.push(...n); },
    replaceChildren(...n) { this.children = n; },
  });
  return { createElement: make };
}
afterEach(() => {
  delete globalThis.document;
});

test('the empty state says what the owner wrote, as text', () => {
  assert.equal(`${WAITING.title}. ${WAITING.instructions}`, 'Nothing recorded yet. Start Kiro in this folder (kiro-cli chat) and ask for a change. This page shows the session as it happens.');
  globalThis.document = fakeDocument();
  const root = globalThis.document.createElement('div');
  renderWaiting(root);
  assert.deepEqual(root.children.map((c) => [c.tag, c.textContent]), [['h2', WAITING.title], ['p', WAITING.instructions]]);
  renderWaiting(root);
  assert.equal(root.children.length, 2, 'drawing it twice does not stack it');
});

test('"No session loaded" keeps its words for a page with no server and no sample', () => {
  globalThis.document = fakeDocument();
  const root = globalThis.document.createElement('div');
  renderNoSession(root);
  assert.equal(root.children[0].textContent, NO_SESSION.title);
  assert.equal(NO_SESSION.title, 'No session loaded');
});

test('the state starts without waiting, and the picker and app say which empty page to draw', () => {
  assert.equal(createState().waiting, false);
  assert.match(read('js/picker.js'), /state\.waiting\s*\?\s*renderWaiting\(notice, markFor\(state\.liveStatus\)\)\s*:\s*renderNoSession\(notice\)/);
  const app = read('js/app.js');
  assert.match(app, /state\.waiting = result\.waiting === true/);
  assert.match(app, /document\.body\.dataset\.mode = localMode/);
});

test('the waiting page carries the live mark while the page polls, as text', () => {
  globalThis.document = fakeDocument();
  const root = globalThis.document.createElement('div');
  renderWaiting(root, '● LIVE');
  assert.deepEqual(root.children.map((c) => [c.tag, c.className, c.textContent]), [['h2', '', WAITING.title], ['p', '', WAITING.instructions], ['p', 'live-mark', '● LIVE']]);
  renderWaiting(root, null);
  assert.equal(root.children.length, 2);
});
