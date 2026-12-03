import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadInitial, loadFiles } from '../js/loader.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const sampleText = read('sample/median-fix.export.json');
const indexText = read('sample/index.json');

// A fake fetch that answers from a table of url -> text, or status codes.
function fakeFetch(table, calls = []) {
  return async (url) => {
    calls.push(url);
    if (!(url in table)) throw new TypeError('network error');
    const v = table[url];
    if (typeof v === 'number') return { ok: false, status: v, text: async () => '' };
    return { ok: true, status: 200, text: async () => v };
  };
}

test('Local_Mode: a valid /export.json is shown and no sample is requested', async () => {
  const calls = [];
  const r = await loadInitial(fakeFetch({ '/export.json': sampleText }, calls));
  assert.equal(r.localMode, true);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].isSample, false);
  assert.equal(r.sessions[0].fileName, 'export.json');
  assert.equal(r.error, null);
  assert.deepEqual(calls, ['/export.json']);
});

test('a 404 on /export.json falls through to the first listed sample', async () => {
  const calls = [];
  const r = await loadInitial(
    fakeFetch(
      {
        '/export.json': 404,
        'sample/index.json': indexText,
        'sample/median-fix.export.json': sampleText,
      },
      calls,
    ),
  );
  assert.equal(r.localMode, false);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].isSample, true);
  assert.equal(r.sessions[0].fileName, 'median-fix.export.json');
  assert.deepEqual(calls, ['/export.json', 'sample/index.json', 'sample/median-fix.export.json']);
});

test('an invalid /export.json falls through to the sample', async () => {
  const r = await loadInitial(
    fakeFetch({
      '/export.json': '{"nope":1}',
      'sample/index.json': indexText,
      'sample/median-fix.export.json': sampleText,
    }),
  );
  assert.equal(r.localMode, false);
  assert.equal(r.sessions[0].isSample, true);
});

test('an empty local export reports no events and does not swap in a sample', async () => {
  const o = JSON.parse(sampleText);
  o.events = [];
  const calls = [];
  const r = await loadInitial(fakeFetch({ '/export.json': JSON.stringify(o) }, calls));
  assert.equal(r.localMode, true);
  assert.equal(r.sessions.length, 0);
  assert.equal(r.error.kind, 'no_events');
  assert.deepEqual(calls, ['/export.json']);
});

test('missing sample/index.json falls back to median-fix alone', async () => {
  const r = await loadInitial(
    fakeFetch({ 'sample/median-fix.export.json': sampleText }),
  );
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].isSample, true);
});

test('unparseable sample/index.json falls back to median-fix alone', async () => {
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': 'not json', 'sample/median-fix.export.json': sampleText }),
  );
  assert.equal(r.sessions.length, 1);
});

test('index entries with unsafe file names are not fetched', async () => {
  const calls = [];
  const idx = JSON.stringify([{ label: 'evil', file: '../../etc/passwd' }]);
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': idx, 'sample/median-fix.export.json': sampleText }, calls),
  );
  assert.ok(!calls.some((c) => c.includes('passwd')));
  assert.equal(r.sessions.length, 1);
});

test('nothing loads: no sessions, no error, none flag set', async () => {
  const r = await loadInitial(fakeFetch({}));
  assert.equal(r.localMode, false);
  assert.deepEqual(r.sessions, []);
  assert.equal(r.none, true);
});

test('status text shows "Loading session" while requests run and clears after', async () => {
  const seen = [];
  await loadInitial(fakeFetch({ '/export.json': sampleText }), (t) => seen.push(t));
  assert.equal(seen[0], 'Loading session');
  assert.equal(seen.at(-1), '');
});

test('loadFiles keeps valid files and reports each invalid file by name', async () => {
  const files = [
    { name: 'good.json', text: sampleText },
    { name: 'bad.json', text: '{' },
    { name: 'other.json', text: '{"a":1}' },
  ];
  const r = await loadFiles(files, async (f) => f.text);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].fileName, 'good.json');
  assert.equal(r.sessions[0].isSample, false);
  assert.deepEqual(r.errors.map((e) => [e.fileName, e.kind]), [
    ['bad.json', 'invalid_json'],
    ['other.json', 'not_export'],
  ]);
});

test('loadFiles turns a failed read into an error, not an exception', async () => {
  const r = await loadFiles([{ name: 'x.json' }], async () => {
    throw new Error('disk gone');
  });
  assert.equal(r.sessions.length, 0);
  assert.equal(r.errors[0].fileName, 'x.json');
  assert.match(r.errors[0].detail, /disk gone/);
});
