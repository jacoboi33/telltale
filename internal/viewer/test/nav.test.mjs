import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { target, controls, CONTROLS } from '../js/nav.js';
import { foldSteps } from '../js/steps.js';
import { rowModel, announcement } from '../js/evidence.js';
import { actionFor, KEY_LEGEND } from '../js/keyboard.js';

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

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/median-fix.export.json', import.meta.url)), 'utf8'));
const folded = foldSteps(sample.events, sample.pairings).steps;

test('rowModel on the fixture: number, seq range, type, subject and outcome', () => {
  const rows = folded.map(rowModel);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.map((r) => r.number), [1, 2, 3, 4, 5, 6, 7, 8]);
  const edit = rows.find((r) => r.type === 'edit');
  assert.match(edit.seqRange, /^\d+(–\d+)?$/);
  assert.ok(edit.subject);
  const test1 = rows.find((r) => r.type === 'test run');
  assert.match(test1.outcome, /exit code/);
  for (const r of rows) assert.ok(r.seqRange.length > 0);
});

test('rowModel shows unavailable subject and single-seq range', () => {
  const r = rowModel({ stepNumber: 1, kind: 'stop', seqs: [9], pre: null, post: null, event: { seq: 9 }, unpaired: null });
  assert.equal(r.seqRange, '9');
  assert.equal(r.subject, null);
  assert.equal(r.type, 'stop');
  const paired = rowModel({ stepNumber: 2, kind: 'command', seqs: [3, 4, 5], pre: { seq: 3, command: 'ls' }, post: { seq: 4, exit_code: 0 }, event: null, unpaired: null });
  assert.equal(paired.seqRange, '3–5');
  assert.equal(paired.subject, 'ls');
});

test('announcement names step number, type and outcome', () => {
  const step = { stepNumber: 3, kind: 'test_run', seqs: [6, 7], pre: null, post: { seq: 7, exit_code: 1 }, event: null, unpaired: null };
  assert.equal(announcement(step), 'Step 3, test run, failed, exit code 1');
  assert.equal(announcement(null), '');
});
