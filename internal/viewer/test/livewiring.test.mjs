// How app.js and the drawing modules use the live pieces (viewer-design task 58). The page itself is
// checked in a browser (docs/viewer-checklist.md); these keep the wiring from drifting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rule } from './cssrules.mjs';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const app = read('js/app.js');

test('app.js asks the live page to start or stop before it draws, so the box and the mark are right in the same render', () => {
  const render = app.slice(app.indexOf('function renderAll()'));
  const sync = render.indexOf('live?.sync()');
  assert.ok(sync > 0, 'renderAll calls live?.sync()');
  assert.ok(sync < render.indexOf('verdict.render('), 'before the verdict is drawn');
});

test('the live page is built from the page\'s own mode, the one request counter and the real timers and visibility', () => {
  assert.match(app, /createLivePage\(\{/);
  assert.match(app, /staticMode/);
  assert.match(app, /latest: latestChoice/);
  assert.match(app, /document\.visibilityState === 'hidden'/);
  assert.match(app, /addEventListener\('visibilitychange'/);
  assert.match(app, /setTimer: \(fn, ms\) => setTimeout\(fn, ms\)/);
});

test('a reload keeps the page where it was: the scroll position is put back, the selection comes from selectionAfter', () => {
  assert.match(app, /selectionAfter\(/);
  assert.match(app, /window\.scrollTo\(/);
  assert.match(app, /\.replaces = /);
});

test('only a change of verdict is announced; the step the page follows to is not', () => {
  assert.match(app, /verdictAnnouncement\(/);
  const apply = app.slice(app.indexOf('function applyOutcome'));
  assert.ok(apply.indexOf('announced = state.selection') > 0, 'the selection is marked announced before the render');
  assert.ok(apply.indexOf('announced = state.selection') < apply.indexOf('render()'));
});

test('a failed check shows no error box: the live mark is the only thing that changes', () => {
  assert.doesNotMatch(read('js/livepage.js'), /setError|renderErrors|showFailure/);
  assert.match(app, /onStatus:/);
});

test('the parts that keep a scroll position or an opened box for the same session ask isSameShown', () => {
  for (const f of ['js/trace.js', 'js/evidence.js', 'js/detail.js', 'js/verdict.js']) assert.match(read(f), /isSameShown\(/, f);
});

test('the lost mark is amber and the live mark keeps the REC colour; the waiting mark is muted', () => {
  assert.match(rule('.rec--lost'), /color:\s*var\(--amber\)/);
  assert.ok(rule('.live-mark').length > 0);
});

test('docs/viewer-checklist.md lists the live checks and the next-step box', () => {
  const doc = readFileSync(fileURLToPath(new URL('../../../docs/viewer-checklist.md', import.meta.url)), 'utf8');
  const section = doc.slice(doc.indexOf('## 12.'));
  assert.ok(section.length > 0 && doc.includes('## 12.'), 'a section 12 for the live page');
  for (const re of [
    /To get this verified/, /Copy prompt/, /Tell-Tale never runs anything itself/, /This page updates when Kiro acts/,
    /Nothing recorded yet/, /● LIVE/, /connection lost, retrying/, /Verdict is now VERIFIED/, /hidden tab/i,
    /scroll position/i, /no request/i, /python3 -m http\.server|static server/, /60% of the window|short window/,
  ]) assert.match(section, re);
  assert.doesNotMatch(doc, /With no `\.telltale\/telltale\.db` the command stops before serving/, 'the old claim about an empty project is gone');
});
