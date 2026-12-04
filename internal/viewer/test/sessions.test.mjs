import test from 'node:test';
import assert from 'node:assert/strict';
import { sortSessions, mergeSessions, switchSample, sessionOptions, sampleChoice, showSessionSwitch, isSameShown } from '../js/sessions.js';
import { loadFiles, loadSample } from '../js/loader.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mulberry32, pick } from './rng.mjs';

const sampleText = readFileSync(fileURLToPath(new URL('./fixtures/legacy-median-fix.export.json', import.meta.url)), 'utf8');

function sess(id, firstSeen, opts = {}) {
  return {
    export: {
      session: { session_id: id, first_seen: firstSeen },
      verdict: { verdict: opts.verdict ?? 'VERIFIED', findings: [] },
    },
    fileName: opts.file ?? `${id}.json`,
    exportedAt: opts.exportedAt ?? null,
    isSample: opts.isSample ?? false,
    label: opts.label ?? null,
    steps: [],
  };
}

test('sortSessions orders by first_seen, oldest first, without mutating the input', () => {
  const a = sess('a', '2026-01-03T00:00:00Z');
  const b = sess('b', '2026-01-01T00:00:00Z');
  const c = sess('c', '2026-01-02T00:00:00Z');
  const input = [a, b, c];
  assert.deepEqual(sortSessions(input).map((s) => s.export.session.session_id), ['b', 'c', 'a']);
  assert.deepEqual(input, [a, b, c]);
});

test('sortSessions compares instants, not strings, across UTC offsets', () => {
  const early = sess('early', '2026-01-01T10:00:00+05:00'); // 05:00Z
  const late = sess('late', '2026-01-01T06:00:00Z');
  assert.deepEqual(sortSessions([late, early]).map((s) => s.export.session.session_id), ['early', 'late']);
});

test('sortSessions puts a missing or unparseable first_seen last, then orders by file name', () => {
  const none = sess('none', undefined);
  const bad = sess('bad', 'not a date');
  const t1 = sess('t1', '2026-01-01T00:00:00Z');
  const t2 = sess('t2', '2026-01-01T00:00:00Z');
  assert.deepEqual(
    sortSessions([none, t1, bad, t2]).map((s) => s.export.session.session_id),
    ['t1', 't2', 'bad', 'none'],
  );
});

test('same session_id and first_seen are ordered by exported_at then file name', () => {
  const x = sess('s', '2026-01-01T00:00:00Z', { exportedAt: '2026-02-01T00:00:00Z', file: 'z.json' });
  const y = sess('s', '2026-01-01T00:00:00Z', { exportedAt: '2026-01-05T00:00:00Z', file: 'a.json' });
  const w = sess('s', '2026-01-01T00:00:00Z', { exportedAt: '2026-01-05T00:00:00Z', file: 'b.json' });
  assert.deepEqual(sortSessions([x, w, y]).map((s) => s.fileName), ['a.json', 'b.json', 'z.json']);
});

test('sortSessions is order-independent for distinct first_seen (seeded)', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const rng = mulberry32(seed);
    const list = [];
    for (let i = 0; i < 6; i++) list.push(sess(`s${i}`, `2026-01-0${i + 1}T00:00:00Z`));
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    assert.deepEqual(
      sortSessions(shuffled).map((s) => s.export.session.session_id),
      list.map((s) => s.export.session.session_id),
      `seed ${seed}`,
    );
  }
  assert.equal(pick(mulberry32(1), ['x']), 'x');
});

test('mergeSessions sorts old and new together and activates the first new session', () => {
  const old1 = sess('old1', '2026-01-02T00:00:00Z');
  const old2 = sess('old2', '2026-01-04T00:00:00Z');
  const n1 = sess('n1', '2026-01-03T00:00:00Z');
  const n2 = sess('n2', '2026-01-01T00:00:00Z');
  const r = mergeSessions([old1, old2], [n1, n2]);
  assert.deepEqual(r.sessions.map((s) => s.export.session.session_id), ['n2', 'old1', 'n1', 'old2']);
  assert.equal(r.sessions[r.activeIndex], n1);
});

test('mergeSessions with nothing new keeps the list and returns no active index', () => {
  const old1 = sess('old1', '2026-01-02T00:00:00Z');
  const r = mergeSessions([old1], []);
  assert.deepEqual(r.sessions, [old1]);
  assert.equal(r.activeIndex, null);
});

test('sessionOptions lists session_id, verdict label and first_seen', () => {
  const opts = sessionOptions([
    sess('a', '2026-01-15T12:00:00Z', { verdict: 'UNVERIFIED' }),
    sess('b', undefined),
  ]);
  assert.equal(opts.length, 2);
  assert.equal(opts[0].index, 0);
  assert.match(opts[0].text, /a/);
  assert.match(opts[0].text, /UNVERIFIED/);
  assert.match(opts[0].text, /2026-01-15/);
  assert.match(opts[1].text, /first seen unavailable/);
});

test('sessionOptions tells equal session_ids apart by exported_at and file name', () => {
  const opts = sessionOptions([
    sess('same', '2026-01-15T12:00:00Z', { exportedAt: '2026-03-10T12:00:00Z', file: 'one.json' }),
    sess('same', '2026-01-15T12:00:00Z', { exportedAt: '2026-03-11T12:00:00Z', file: 'two.json' }),
    sess('other', '2026-01-15T12:00:00Z', { file: 'three.json' }),
  ]);
  assert.match(opts[0].text, /one\.json/);
  assert.match(opts[0].text, /2026-03-10/);
  assert.match(opts[1].text, /two\.json/);
  assert.match(opts[1].text, /2026-03-11/);
  assert.notEqual(opts[0].text, opts[1].text);
  assert.doesNotMatch(opts[2].text, /three\.json/);
});

test('sessionOptions shows exported_at as unavailable when a duplicate lacks it', () => {
  const opts = sessionOptions([sess('d', '2026-01-01T00:00:00Z', { file: 'p.json' }), sess('d', '2026-01-01T00:00:00Z', { file: 'q.json' })]);
  assert.match(opts[0].text, /exported unavailable/);
});

test('sampleChoice: hidden for fewer than two samples, otherwise lists labels and marks the active one', () => {
  assert.equal(sampleChoice([], null), null);
  assert.equal(sampleChoice([{ file: 'a.json', label: 'A' }], 'a.json'), null);
  const c = sampleChoice([{ file: 'a.json', label: 'A' }, { file: 'b.json', label: 'B' }], 'b.json');
  assert.deepEqual(c, { options: [{ file: 'a.json', label: 'A' }, { file: 'b.json', label: 'B' }], selected: 'b.json' });
  assert.equal(sampleChoice([{ file: 'a.json', label: 'A' }, { file: 'b.json', label: 'B' }], 'none.json').selected, null);
});

test('loadFiles keeps every valid file and gives one error per bad file', async () => {
  const texts = { 'ok1.json': sampleText, 'bad.json': '{nope', 'ok2.json': sampleText, 'wrong.json': '{"a":1}' };
  const files = Object.keys(texts).map((name) => ({ name }));
  const { sessions, errors } = await loadFiles(files, async (f) => texts[f.name]);
  assert.deepEqual(sessions.map((s) => s.fileName), ['ok1.json', 'ok2.json']);
  assert.deepEqual(errors.map((e) => e.fileName), ['bad.json', 'wrong.json']);
});

test('loadSample loads one listed sample with its label and marks it as a sample', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, text: async () => sampleText };
  };
  const s = await loadSample(fetchFn, { file: 'median-fix.export.json', label: 'Median fix' });
  assert.equal(s.ok, true);
  assert.equal(s.session.isSample, true);
  assert.equal(s.session.label, 'Median fix');
  assert.equal(s.session.fileName, 'median-fix.export.json');
  assert.deepEqual(calls, ['sample/median-fix.export.json']);
});

test('loadSample refuses an unsafe file name without fetching', async () => {
  let called = false;
  const r = await loadSample(async () => { called = true; return { ok: true, text: async () => '' }; }, { file: '../x.json', label: 'x' });
  assert.equal(r.ok, false);
  assert.equal(called, false);
});

test('loadSample reports a failed fetch as an error naming the file', async () => {
  const r = await loadSample(async () => ({ ok: false, status: 404, text: async () => '' }), { file: 'gone.json', label: 'Gone' });
  assert.equal(r.ok, false);
  assert.equal(r.error.fileName, 'gone.json');
});

test('loadInitial exposes the listed samples for the switch', async () => {
  const { loadInitial } = await import('../js/loader.js');
  const index = JSON.stringify([{ label: 'A', file: 'a.json' }, { label: 'B', file: 'b.json' }]);
  const table = { 'sample/index.json': index, 'sample/a.json': sampleText, 'sample/b.json': sampleText };
  const r = await loadInitial(async (url) => {
    if (!(url in table)) throw new TypeError('network');
    return { ok: true, status: 200, text: async () => table[url] };
  });
  assert.deepEqual(r.samples, [{ file: 'a.json', label: 'A', description: null }, { file: 'b.json', label: 'B', description: null }]);
  assert.equal(r.sessions[0].fileName, 'a.json');
});

test('the session switch shows for two or more sessions and never for fewer; the sample switch does not depend on it', () => {
  assert.equal(showSessionSwitch([]), false);
  assert.equal(showSessionSwitch([sess('a', '2026-01-01T00:00:00Z')]), false);
  assert.equal(showSessionSwitch([sess('a', '2026-01-01T00:00:00Z'), sess('b', '2026-01-02T00:00:00Z')]), true);
  const samples = [{ file: 'a.json', label: 'A' }, { file: 'b.json', label: 'B' }];
  assert.notEqual(sampleChoice(samples, 'a.json'), null, 'two samples still offer the sample switch with one session loaded');
});

// ---- Switching the sample replaces the sample; the Session switch follows the sessions loaded ----

test('switching the sample replaces the loaded sample, so the Session switch stays hidden', () => {
  const proven = sess('p', '2026-01-01T00:00:00Z', { isSample: true });
  const untested = sess('u', '2026-01-02T00:00:00Z', { isSample: true });
  const caught = sess('c', '2026-01-03T00:00:00Z', { isSample: true });
  let r = switchSample([proven], untested);
  assert.deepEqual(r.sessions, [untested]);
  assert.equal(r.activeIndex, 0);
  assert.equal(showSessionSwitch(r.sessions), false, 'one session: no Session select');
  r = switchSample(r.sessions, caught);
  assert.deepEqual(r.sessions, [caught]);
  r = switchSample(r.sessions, proven);
  assert.equal(showSessionSwitch(r.sessions), false, 'after three switches still one session');
});

test('switching the sample keeps the files the visitor opened, and then the switch is shown', () => {
  const mine = sess('m', '2026-01-02T00:00:00Z');
  const proven = sess('p', '2026-01-01T00:00:00Z', { isSample: true });
  const untested = sess('u', '2026-01-03T00:00:00Z', { isSample: true });
  const r = switchSample([proven, mine], untested);
  assert.deepEqual(r.sessions, [mine, untested]);
  assert.equal(r.sessions[r.activeIndex], untested);
  assert.equal(showSessionSwitch(r.sessions), true, 'two sessions loaded');
});

test('the Session switch needs more than one session in the loaded source', () => {
  // The picker renders it from showSessionSwitch(state.sessions) alone.
  assert.equal(showSessionSwitch([sess('a', '2026-01-01T00:00:00Z', { isSample: true })]), false);
});

// A session loaded again while the page follows it is a new object that says which one it replaces.
// The parts of the page that keep a scroll position or an opened box for "the same session" ask this.
test('isSameShown: the same object, or the object that replaced it, and nothing else', () => {
  const a = { export: {} };
  const b = { export: {}, replaces: a };
  const c = { export: {}, replaces: b };
  assert.equal(isSameShown(a, a), true);
  assert.equal(isSameShown(a, b), true);
  assert.equal(isSameShown(b, c), true);
  assert.equal(isSameShown(a, c), false, 'two loads apart: the part that drew a has not seen b');
  assert.equal(isSameShown(b, a), false);
  assert.equal(isSameShown({ export: {} }, { export: {} }), false, 'two sessions with the same content are two sessions');
  assert.equal(isSameShown(null, a), false);
  assert.equal(isSameShown(null, null), false);
  assert.equal(isSameShown(a, null), false);
  assert.equal(isSameShown(undefined, { export: {} }), false);
});
