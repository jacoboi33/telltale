import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { target, controls, CONTROLS } from '../js/nav.js';
import { foldSteps } from '../js/steps.js';
import { announcement } from '../js/evidence.js';
import { actionFor, KEY_LEGEND } from '../js/keyboard.js';
import { isEditStop } from '../js/outcome.js';
import { mulberry32, int, pick } from './rng.mjs';

const kinds = ['prompt', 'edit', 'test_run', 'command', 'edit', 'test_run', 'stop'];
const steps = kinds.map((kind, i) => ({ kind, stepNumber: i + 1 }));

test('first and last', () => {
  assert.equal(target('first', steps, 4), 0);
  assert.equal(target('last', steps, 0), 6);
  assert.equal(target('first', [], null), null);
  assert.equal(target('last', [], null), null);
});

test('previous and next, null at the ends', () => {
  assert.equal(target('prev', steps, 3), 2);
  assert.equal(target('next', steps, 3), 4);
  assert.equal(target('prev', steps, 0), null);
  assert.equal(target('next', steps, 6), null);
});

test('no selection: next goes to the first step, previous has nowhere to go', () => {
  assert.equal(target('next', steps, null), 0);
  assert.equal(target('prev', steps, null), null);
  assert.equal(target('testRun', steps, null), 2);
  assert.equal(target('edit', steps, null), 1);
});

test('next test run and next edit look strictly after the selection', () => {
  assert.equal(target('testRun', steps, 2), 5);
  assert.equal(target('testRun', steps, 5), null);
  assert.equal(target('edit', steps, 1), 4);
  assert.equal(target('edit', steps, 4), null);
  assert.equal(target('edit', steps, 0), 1);
});

test('unknown action returns null', () => {
  assert.equal(target('sideways', steps, 1), null);
});

test('controls: labels, order and disabled flags', () => {
  assert.deepEqual(CONTROLS.map((c) => c.label), ['First', 'Previous', 'Next', 'Last', 'Next test run', 'Next edit']);
  const at = (sel) => Object.fromEntries(controls(steps, sel).map((c) => [c.label, c.disabled]));
  assert.deepEqual(at(0), { First: false, Previous: true, Next: false, Last: false, 'Next test run': false, 'Next edit': false });
  assert.deepEqual(at(6), { First: false, Previous: false, Next: true, Last: false, 'Next test run': true, 'Next edit': true });
  assert.equal(at(null).Previous, true);
  assert.equal(controls([], null).every((c) => c.disabled), true);
});

test('keys map to the design table', () => {
  const k = (key, extra = {}) => actionFor({ key, target: { tagName: 'BODY', closest: () => null }, ...extra });
  for (const key of ['ArrowRight', 'ArrowDown', 'j']) assert.equal(k(key), 'next', key);
  for (const key of ['ArrowLeft', 'ArrowUp', 'k']) assert.equal(k(key), 'prev', key);
  assert.equal(k('Home'), 'first');
  assert.equal(k('End'), 'last');
  assert.equal(k('t'), 'testRun');
  assert.equal(k('e'), 'edit');
  assert.equal(k('x'), null);
});

test('keys are ignored for modifiers, text inputs and the raw disclosure', () => {
  const body = { tagName: 'BODY', closest: () => null };
  for (const m of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(actionFor({ key: 'j', target: body, [m]: true }), null, m);
  assert.equal(actionFor({ key: 'j', target: { tagName: 'INPUT', closest: () => null } }), null);
  assert.equal(actionFor({ key: 'j', target: { tagName: 'TEXTAREA', closest: () => null } }), null);
  assert.equal(actionFor({ key: 'j', target: { tagName: 'DIV', isContentEditable: true, closest: () => null } }), null);
  const raw = { tagName: 'PRE', closest: (sel) => (sel === '[data-raw-disclosure] *' ? {} : null) };
  assert.equal(actionFor({ key: 'j', target: raw }), null);
  const summary = { tagName: 'SUMMARY', closest: (sel) => (sel === '[data-raw-disclosure] *' ? {} : null) };
  assert.equal(actionFor({ key: 'j', target: summary }), 'next');
});

test('legend lists every key of the map', () => {
  const all = KEY_LEGEND.map((l) => l.keys).join(' ');
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'j', 'k', 't', 'e']) assert.ok(all.includes(key), key);
});

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/legacy-median-fix.export.json', import.meta.url)), 'utf8'));
const folded = foldSteps(sample.events, sample.pairings).steps;

test('announcement names step number, type and outcome', () => {
  const step = { stepNumber: 3, kind: 'test_run', seqs: [6, 7], pre: null, post: { seq: 7, exit_code: 1, test_outcome: 'failed' }, event: null, unpaired: null };
  assert.equal(announcement(step), 'Step 3, test run, failed, exit code 1');
  assert.equal(announcement(null), '');
});

// Feature: viewer-design, Property 14: A change is a change
test('"Next edit" stops on a command that changed the code', () => {
  const list = [
    { kind: 'prompt', stepNumber: 1 },
    { kind: 'command', stepNumber: 2, post: { counts_as_change: false } },
    { kind: 'command', stepNumber: 3, post: { counts_as_change: true } },
    { kind: 'test_run', stepNumber: 4, post: { counts_as_change: true, test_outcome: 'passed' } },
    { kind: 'edit', stepNumber: 5, post: { applied: false } },
  ];
  assert.equal(target('edit', list, null), 2);
  assert.equal(target('edit', list, 2), 3);
  assert.equal(target('edit', list, 3), 4, 'a cancelled edit still stops, as before');
  assert.equal(target('edit', list, 4), null);
  assert.equal(target('testRun', list, null), 3);
});

test('Property 14: "Next edit" stops exactly on edits and command changes (seeded)', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const list = Array.from({ length: int(rng, 0, 20) }, (_, n) => {
      const kind = pick(rng, ['edit', 'command', 'test_run', 'read', 'prompt']);
      return { kind, stepNumber: n + 1, post: { applied: pick(rng, [true, false]), counts_as_change: pick(rng, [true, false]) } };
    });
    const sel = list.length === 0 || rng() < 0.2 ? null : int(rng, 0, list.length - 1);
    let want = null;
    for (let i = (sel ?? -1) + 1; i < list.length; i++) if (isEditStop(list[i])) { want = i; break; }
    assert.equal(target('edit', list, sel), want, `seed ${seed}`);
    assert.equal(controls(list, sel).find((c) => c.action === 'edit').disabled, want === null, `seed ${seed}`);
  }
});
