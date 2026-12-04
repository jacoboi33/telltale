import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadInitial, loadFiles, loadSample, loadProjectSessions, isStaticMode, MAX_FILE_BYTES } from '../js/loader.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const sampleText = read('test/fixtures/legacy-median-fix.export.json');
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
        'sample/proven.export.json': sampleText,
      },
      calls,
    ),
    () => {},
    () => {},
  );
  assert.equal(r.localMode, false);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].isSample, true);
  assert.equal(r.sessions[0].fileName, 'proven.export.json');
  // Every listed file is probed, so that a missing one can be skipped (Requirement 17.4).
  assert.deepEqual(calls, ['/export.json', '/state.json', 'sample/index.json', 'sample/proven.export.json', 'sample/untested.export.json', 'sample/caught.export.json']);
});

test('an invalid /export.json falls through to the sample', async () => {
  const r = await loadInitial(
    fakeFetch({
      '/export.json': '{"nope":1}',
      'sample/index.json': indexText,
      'sample/proven.export.json': sampleText,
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

test('missing sample/index.json means no sample: there is no hard-coded fallback name', async () => {
  const calls = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/median-fix.export.json': sampleText, 'sample/proven.export.json': sampleText }, calls),
    () => {},
    () => {},
  );
  assert.deepEqual(r.sessions, []);
  assert.equal(r.none, true);
  assert.deepEqual(r.samples, []);
  assert.deepEqual(calls, ['/export.json', '/state.json', 'sample/index.json']);
});

test('unparseable sample/index.json means no sample', async () => {
  const calls = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': 'not json', 'sample/median-fix.export.json': sampleText }, calls),
    () => {},
    () => {},
  );
  assert.deepEqual(r.sessions, []);
  assert.equal(r.none, true);
  assert.ok(!calls.some((c) => c.includes('median-fix')));
});

test('index entries with unsafe file names are not fetched', async () => {
  const calls = [];
  const idx = JSON.stringify([{ label: 'evil', file: '../../etc/passwd' }]);
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': idx }, calls),
    () => {},
    () => {},
  );
  assert.ok(!calls.some((c) => c.includes('passwd')));
  assert.deepEqual(r.sessions, []);
});

test('nothing loads: no sessions, no error, none flag set', async () => {
  const r = await loadInitial(fakeFetch({}), () => {}, () => {});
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

const three = JSON.stringify([
  { label: 'Fixed and proven', description: 'It was fixed.', file: 'a.export.json' },
  { label: 'Said done, never tested', description: 'It was not tested.', file: 'b.export.json' },
  { label: 'Caught at the door', description: 'The guard spoke.', file: 'c.export.json' },
]);

test('listed samples that can be read are offered with their labels and descriptions; the first one loads', async () => {
  const warnings = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': three, 'sample/a.export.json': sampleText, 'sample/b.export.json': sampleText, 'sample/c.export.json': sampleText }),
    () => {},
    (m) => warnings.push(m),
  );
  assert.deepEqual(r.samples, [
    { file: 'a.export.json', label: 'Fixed and proven', description: 'It was fixed.' },
    { file: 'b.export.json', label: 'Said done, never tested', description: 'It was not tested.' },
    { file: 'c.export.json', label: 'Caught at the door', description: 'The guard spoke.' },
  ]);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].fileName, 'a.export.json');
  assert.equal(r.sessions[0].label, 'Fixed and proven');
  assert.equal(r.sessions[0].description, 'It was fixed.');
  assert.deepEqual(warnings, []);
  assert.equal(r.error, null);
});

test('a listed sample whose file is missing is skipped with one console warning, and left out of the switch', async () => {
  const warnings = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': three, 'sample/a.export.json': sampleText, 'sample/b.export.json': 404 }),
    () => {},
    (m) => warnings.push(m),
  );
  assert.deepEqual(r.samples.map((e) => e.file), ['a.export.json']);
  assert.equal(r.error, null, 'no error box');
  assert.equal(r.sessions.length, 1);
  assert.equal(warnings.length, 2, 'one warning for b (404) and one for c (network error)');
  assert.ok(warnings[0].includes('b.export.json'));
  assert.ok(warnings[1].includes('c.export.json'));
});

test('when the first listed sample is missing the next readable one loads', async () => {
  const warnings = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': three, 'sample/b.export.json': sampleText }),
    () => {},
    (m) => warnings.push(m),
  );
  assert.equal(r.sessions[0].fileName, 'b.export.json');
  assert.deepEqual(r.samples.map((e) => e.file), ['b.export.json']);
  assert.equal(warnings.length, 2);
});

test('a listed sample that is not a valid export is skipped with a warning, not an error', async () => {
  const warnings = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': three, 'sample/a.export.json': sampleText, 'sample/b.export.json': '{"a":1}', 'sample/c.export.json': '{' }),
    () => {},
    (m) => warnings.push(m),
  );
  assert.deepEqual(r.samples.map((e) => e.file), ['a.export.json']);
  assert.equal(r.error, null);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /b\.export\.json/);
});

test('no listed sample can be read: no session, no error, no switch', async () => {
  const warnings = [];
  const r = await loadInitial(fakeFetch({ 'sample/index.json': three }), () => {}, (m) => warnings.push(m));
  assert.deepEqual(r.sessions, []);
  assert.deepEqual(r.samples, []);
  assert.equal(r.none, true);
  assert.equal(r.error, null);
  assert.equal(warnings.length, 3);
});

test('an entry without a description still loads, with a null description', async () => {
  const idx = JSON.stringify([{ label: 'A', file: 'a.export.json' }, { file: 'b.export.json', description: 7 }]);
  const r = await loadInitial(fakeFetch({ 'sample/index.json': idx, 'sample/a.export.json': sampleText, 'sample/b.export.json': sampleText }));
  assert.deepEqual(r.samples, [
    { file: 'a.export.json', label: 'A', description: null },
    { file: 'b.export.json', label: 'b.export.json', description: null },
  ]);
});

test('loadSample carries the label and the description', async () => {
  const r = await loadSample(fakeFetch({ 'sample/a.export.json': sampleText }), { file: 'a.export.json', label: 'A', description: 'D' });
  assert.equal(r.ok, true);
  assert.equal(r.session.label, 'A');
  assert.equal(r.session.description, 'D');
  const bad = await loadSample(fakeFetch({}), { file: 'a.export.json', label: 'A', description: 'D' });
  assert.equal(bad.ok, false);
});

test('the real sample/index.json lists three samples and loads the first one that exists', async () => {
  const idx = JSON.parse(indexText);
  const table = { 'sample/index.json': indexText };
  table[`sample/${idx[0].file}`] = sampleText;
  const r = await loadInitial(fakeFetch(table), () => {}, () => {});
  assert.equal(r.sessions[0].fileName, idx[0].file);
  assert.deepEqual(r.samples.map((e) => e.label), ['Fixed and proven']);
});

// ---- Static mode: <meta name="telltale-mode" content="static"> ----

const docWith = (content) => ({
  querySelector: (sel) => (sel === 'meta[name="telltale-mode"]' && content !== undefined ? { getAttribute: (n) => (n === 'content' ? content : null) } : null),
});

test('isStaticMode reads the telltale-mode meta: only "static" counts', () => {
  assert.equal(isStaticMode(docWith('static')), true);
  assert.equal(isStaticMode(docWith('dynamic')), false);
  assert.equal(isStaticMode(docWith('')), false);
  assert.equal(isStaticMode(docWith(undefined)), false, 'no meta');
  assert.equal(isStaticMode(undefined), false, 'no document (Node)');
  assert.equal(isStaticMode({}), false);
});

test('static mode: /export.json is never requested, the samples load', async () => {
  const calls = [];
  const r = await loadInitial(
    fakeFetch({ 'sample/index.json': indexText, 'sample/proven.export.json': sampleText, 'sample/untested.export.json': sampleText, 'sample/caught.export.json': sampleText }, calls),
    () => {},
    () => {},
    { staticMode: true },
  );
  assert.equal(r.localMode, false);
  assert.equal(r.sessions[0].isSample, true);
  assert.ok(!calls.some((c) => c.startsWith('/')), `an absolute path was requested: ${calls}`);
  assert.equal(calls[0], 'sample/index.json');
});

test('static mode ignores a /export.json that would have answered', async () => {
  const calls = [];
  const r = await loadInitial(
    fakeFetch({ '/export.json': sampleText, 'sample/index.json': indexText, 'sample/proven.export.json': sampleText }, calls),
    () => {},
    () => {},
    { staticMode: true },
  );
  assert.equal(r.localMode, false, 'a static copy has no server, whatever a host answers');
  assert.ok(!calls.includes('/export.json'));
});

test('without the marker the loader still asks /export.json first', async () => {
  const calls = [];
  await loadInitial(fakeFetch({ '/export.json': sampleText }, calls), () => {}, () => {}, { staticMode: false });
  assert.deepEqual(calls, ['/export.json']);
  const again = [];
  await loadInitial(fakeFetch({ '/export.json': sampleText }, again));
  assert.deepEqual(again, ['/export.json'], 'the option is optional');
});

test('static mode: /sessions.json is never requested', async () => {
  const calls = [];
  const list = await loadProjectSessions(fakeFetch({ '/sessions.json': '[{"session_id":"a"}]' }, calls), { staticMode: true });
  assert.deepEqual(list, []);
  assert.deepEqual(calls, []);
  const live = await loadProjectSessions(fakeFetch({ '/sessions.json': '[{"session_id":"a"}]' }, calls));
  assert.equal(live.length, 1);
  assert.deepEqual(calls, ['/sessions.json']);
});

test('the shipped index.html has no static marker; the app passes the marker to the loader', () => {
  assert.doesNotMatch(read('index.html'), /telltale-mode/);
  const app = read('js/app.js');
  assert.match(app, /isStaticMode\(document\)/);
});

test('a linked sample name opens that sample, an unknown name opens the first', async () => {
  const index = JSON.stringify([
    { label: 'One', file: 'proven.export.json' },
    { label: 'Two', file: 'caught.export.json' },
  ]);
  const table = { '/export.json': 404, 'sample/index.json': index, 'sample/proven.export.json': sampleText, 'sample/caught.export.json': sampleText };
  const calls = [];
  const linked = await loadInitial(fakeFetch(table, calls), undefined, undefined, { sample: 'caught' });
  assert.equal(linked.sessions[0].fileName, 'caught.export.json');
  assert.equal(linked.sessions[0].label, 'Two');
  assert.deepEqual(linked.samples.map((s) => s.file), ['proven.export.json', 'caught.export.json']);
  const unknown = await loadInitial(fakeFetch(table), undefined, undefined, { sample: 'nope' });
  assert.equal(unknown.sessions[0].fileName, 'proven.export.json');
  assert.equal(unknown.error, null);
  const asked = calls.filter((u) => u !== '/export.json' && u !== '/state.json');
  assert.ok(asked.every((u) => u === 'sample/index.json' || /^sample\/(proven|caught)\.export\.json$/.test(u)), asked.join(' '));
});

// V3: a file past 50 MB is refused before it is read.
test('the limit is 50 MB', () => {
  assert.equal(MAX_FILE_BYTES, 50 * 1024 * 1024);
});

test('a file over the limit is refused with a plain message and is never read', async () => {
  let reads = 0;
  const big = { name: 'huge.json', size: MAX_FILE_BYTES + 1, text: sampleText };
  const r = await loadFiles([big], async (f) => {
    reads++;
    return f.text;
  });
  assert.equal(reads, 0);
  assert.equal(r.sessions.length, 0);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].kind, 'too_large');
  assert.equal(r.errors[0].message, 'This file is too large to open');
  assert.match(r.errors[0].detail, /huge\.json is 50\.0 MB/);
  assert.match(r.errors[0].detail, /up to 50 MB/);
  assert.equal(r.errors[0].fileName, 'huge.json');
});

test('a file at the limit, or one that reports no size, is read', async () => {
  for (const size of [MAX_FILE_BYTES, 10, undefined]) {
    const r = await loadFiles([{ name: 'ok.json', size, text: sampleText }], async (f) => f.text);
    assert.equal(r.sessions.length, 1, String(size));
  }
});

test('a large file does not stop the others', async () => {
  const files = [
    { name: 'huge.json', size: MAX_FILE_BYTES * 3, text: '' },
    { name: 'ok.json', size: 100, text: sampleText },
  ];
  const r = await loadFiles(files, async (f) => f.text);
  assert.deepEqual(r.sessions.map((s) => s.fileName), ['ok.json']);
  assert.deepEqual(r.errors.map((e) => e.fileName), ['huge.json']);
});
