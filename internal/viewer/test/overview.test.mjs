// The overview bar of a long session (viewer-design task 29): pure tick model and slider model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tickClass, tickWidth, overviewModel, needsOverview, bracketFor, scrollForFraction, firstStepAt, scrollForStep, sliderMove, sliderValue,
  OVERVIEW_HEIGHT, KEY_STEP,
} from '../js/overview.js';
import { actionFor } from '../js/keyboard.js';
import { prop } from './cssrules.mjs';

const step = (kind, o = {}) => ({ kind, stepNumber: 1, pre: null, post: { counts_as_change: false, ...o }, event: null });
const failedTest = step('test_run', { test_outcome: 'failed' });
const passedTest = step('test_run', { test_outcome: 'passed' });
const commandChange = step('command', { counts_as_change: true });
const edit = { kind: 'edit', pre: null, post: { applied: true }, event: null };
const guard = { kind: 'guard', pre: null, post: null, event: {} };
const prompt = { kind: 'prompt', pre: null, post: null, event: {} };

test('a tick is coloured by what the step is', () => {
  assert.equal(tickClass(failedTest), 'fail');
  assert.equal(tickClass(passedTest), 'pass');
  assert.equal(tickClass(step('test_run')), 'rest', 'a test run with no result is not coloured');
  assert.equal(tickClass(commandChange), 'change');
  assert.equal(tickClass(edit), 'change');
  assert.equal(tickClass(guard), 'guard');
  assert.equal(tickClass(prompt), 'rest');
  assert.equal(tickClass(step('command')), 'rest');
  assert.equal(tickClass(step('test_run', { test_outcome: 'failed', counts_as_change: true })), 'fail');
});

test('a tick is 2 to 4 px wide', () => {
  assert.equal(tickWidth(10, 1000), 4);
  assert.equal(tickWidth(111, 1000), 4);
  assert.equal(tickWidth(400, 1000), 2.5);
  assert.equal(tickWidth(5000, 1000), 2);
  assert.equal(tickWidth(0, 1000), 4);
});

test('every step is a tick, laid out left to right across the bar', () => {
  const steps = [prompt, edit, failedTest, passedTest, guard];
  const m = overviewModel(steps, 500);
  assert.equal(m.ticks.length, 5);
  assert.deepEqual(m.ticks.map((t) => t.cls), ['rest', 'change', 'fail', 'pass', 'guard']);
  assert.deepEqual(m.ticks.map((t) => t.first), [0, 1, 2, 3, 4]);
  for (const t of m.ticks) assert.ok(t.x >= 0 && t.x + m.width <= 500 + 1e-9, `tick at ${t.x}`);
  assert.deepEqual(m.ticks.map((t) => t.x), [...m.ticks.map((t) => t.x)].sort((a, b) => a - b));
});

test('more steps than the bar has room for share a tick; the most telling class wins', () => {
  const steps = Array.from({ length: 5000 }, () => prompt);
  steps[2500] = failedTest;
  steps[10] = passedTest;
  const m = overviewModel(steps, 400);
  assert.ok(m.ticks.length <= 200, `${m.ticks.length} ticks`);
  assert.equal(m.width, 2);
  const failBucket = m.ticks.find((t) => t.first <= 2500 && 2500 <= t.last);
  assert.equal(failBucket.cls, 'fail');
  assert.equal(m.ticks.find((t) => t.first <= 10 && 10 <= t.last).cls, 'pass');
  const covered = m.ticks.flatMap((t) => [t.first, t.last]);
  assert.equal(Math.min(...covered), 0);
  assert.equal(Math.max(...covered), 4999);
});

test('guard beats change and pass when steps share a tick; fail beats all', () => {
  const m = overviewModel([edit, guard, passedTest, failedTest, ...Array.from({ length: 2000 }, () => prompt)], 100);
  assert.equal(m.ticks[0].cls, 'fail');
});

test('the bar is hidden when the strip fits and shown when it is wider', () => {
  assert.equal(needsOverview(1000, 1000), false);
  assert.equal(needsOverview(1001, 1000), false, 'a pixel of rounding');
  assert.equal(needsOverview(1400, 1000), true);
  assert.equal(needsOverview(0, 0), false);
});

test('the bracket shows the part of the strip in view', () => {
  assert.deepEqual(bracketFor(0, 500, 2000), { left: 0, width: 0.25 });
  assert.deepEqual(bracketFor(1500, 500, 2000), { left: 0.75, width: 0.25 });
  assert.deepEqual(bracketFor(5000, 500, 2000), { left: 0.75, width: 0.25 }, 'clamped');
  assert.deepEqual(bracketFor(0, 500, 0), { left: 0, width: 1 });
});

test('a position on the bar scrolls the strip so that the bracket is centred there', () => {
  assert.equal(scrollForFraction(0.5, 2000, 500), 750);
  assert.equal(scrollForFraction(0, 2000, 500), 0);
  assert.equal(scrollForFraction(1, 2000, 500), 1500);
  assert.equal(scrollForFraction(-3, 2000, 500), 0);
  assert.equal(scrollForFraction(0.5, 300, 500), 0);
});

test('step and scroll position convert both ways', () => {
  assert.equal(firstStepAt(0, 100), 0);
  assert.equal(firstStepAt(1050, 100), 10);
  assert.equal(scrollForStep(10, 100, 5000, 500), 1000);
  assert.equal(scrollForStep(99, 100, 5000, 500), 4500, 'never past the end');
  assert.equal(scrollForStep(-4, 100, 5000, 500), 0);
});

test('arrow keys move by ten steps, Home and End go to the ends', () => {
  assert.equal(KEY_STEP, 10);
  assert.equal(sliderMove('ArrowRight', 5, 111), 15);
  assert.equal(sliderMove('ArrowUp', 5, 111), 15);
  assert.equal(sliderMove('ArrowLeft', 5, 111), 0);
  assert.equal(sliderMove('ArrowDown', 25, 111), 15);
  assert.equal(sliderMove('ArrowRight', 105, 111), 110);
  assert.equal(sliderMove('Home', 40, 111), 0);
  assert.equal(sliderMove('End', 40, 111), 110);
  assert.equal(sliderMove('j', 40, 111), null);
  assert.equal(sliderMove('ArrowRight', 0, 0), null);
});

test('the slider names the steps in view', () => {
  assert.deepEqual(sliderValue(30, 51, 111), { now: 31, min: 1, max: 111, text: 'steps 31 to 52 of 111' });
  assert.deepEqual(sliderValue(0, 0, 1), { now: 1, min: 1, max: 1, text: 'step 1 of 1' });
});

test('the slider keeps its arrow keys: the step keys of the page ignore it', () => {
  const t = { tagName: 'DIV', closest: (s) => (s === '[role="slider"]' ? {} : null) };
  assert.equal(actionFor({ key: 'ArrowRight', target: t }), null);
  assert.equal(actionFor({ key: 'ArrowRight', target: { tagName: 'BODY', closest: () => null } }), 'next');
});

test('the bar is 18 px high and is a thin strip of ticks', () => {
  assert.equal(OVERVIEW_HEIGHT, 18);
  assert.equal(prop('.overview', 'height'), '18px');
  for (const cls of ['fail', 'pass', 'change', 'guard', 'rest']) assert.ok(prop(`.ov-${cls}`, 'fill') ?? prop(`.ov-${cls}`, 'color'), cls);
  assert.match(prop('.overview:focus-visible', 'outline'), /3px/);
});
