// Cold run C2 (viewer-design task 61): a Copy button shows that it worked, or that it did not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import vm from 'node:vm';
import { createCopier, COPIED, COPY_FAILED, RESET_MS } from '../js/copy.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

function rig({ fail = false } = {}) {
  const timers = [];
  const log = { written: [], selected: [], said: [] };
  const copier = createCopier({
    writeText: async (t) => {
      if (fail) throw new Error('denied');
      log.written.push(t);
    },
    setTimer: (fn, ms) => timers.push({ fn, ms, live: true }) - 1,
    clearTimer: (id) => { timers[id].live = false; },
    select: (node) => log.selected.push(node),
    announce: (s) => log.said.push(s),
  });
  const fire = () => timers.filter((t) => t.live).forEach((t) => { t.live = false; t.fn(); });
  return { copier, timers, log, fire };
}
const spec = { done: 'Prompt copied', failed: 'Could not copy the prompt' };

test('the words and the time are the owner\'s', () => {
  assert.equal(COPIED, 'Copied');
  assert.equal(COPY_FAILED, 'Copy failed: select the text');
  assert.equal(RESET_MS, 2000);
});

test('a copy that worked: the button reads "Copied" for two seconds, then its own words again', async () => {
  const { copier, timers, log, fire } = rig();
  const button = { textContent: 'Copy prompt' };
  const target = {};
  await copier.copy('the prompt', { button, target, ...spec });
  assert.deepEqual(log.written, ['the prompt']);
  assert.equal(button.textContent, 'Copied');
  assert.deepEqual(log.said, ['Prompt copied'], 'the screen-reader sentence stays');
  assert.deepEqual(log.selected, [], 'nothing is selected when it worked');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 2000);
  fire();
  assert.equal(button.textContent, 'Copy prompt');
});

test('a copy that failed: the button says so, the text is selected, and the sentence is the failure one', async () => {
  const { copier, log } = rig({ fail: true });
  const button = { textContent: 'Copy prompt' };
  const target = { id: 'prompt' };
  await copier.copy('the prompt', { button, target, ...spec });
  assert.equal(button.textContent, 'Copy failed: select the text');
  assert.deepEqual(log.selected, [target]);
  assert.deepEqual(log.said, ['Could not copy the prompt']);
});

test('the session id button has the same two outcomes, with its own label and sentences', async () => {
  const ok = rig();
  const a = { textContent: 'Copy' };
  await ok.copier.copy('sess-1', { button: a, target: {}, done: 'Session id copied', failed: 'Could not copy the session id' });
  assert.equal(a.textContent, 'Copied');
  ok.fire();
  assert.equal(a.textContent, 'Copy');
  const bad = rig({ fail: true });
  const b = { textContent: 'Copy' };
  const id = {};
  await bad.copier.copy('sess-1', { button: b, target: id, done: 'Session id copied', failed: 'Could not copy the session id' });
  assert.equal(b.textContent, 'Copy failed: select the text');
  assert.deepEqual(bad.log.selected, [id]);
});

test('two quick clicks keep the original label and only the last timer counts', async () => {
  const { copier, timers, fire } = rig();
  const button = { textContent: 'Copy prompt' };
  await copier.copy('p', { button, target: {}, ...spec });
  await copier.copy('p', { button, target: {}, ...spec });
  assert.equal(timers.filter((t) => t.live).length, 1);
  fire();
  assert.equal(button.textContent, 'Copy prompt', 'never "Copied" as the label to return to');
});

test('a failure after a success replaces the "Copied" text and its timer', async () => {
  const ok = rig();
  const button = { textContent: 'Copy' };
  await ok.copier.copy('x', { button, target: {}, ...spec });
  assert.equal(button.textContent, 'Copied');
  ok.fire();
  assert.equal(button.textContent, 'Copy');
});

test('a button that is not given (the page was redrawn) does not throw', async () => {
  const { copier, log } = rig();
  await copier.copy('x', { target: {}, ...spec });
  assert.deepEqual(log.said, ['Prompt copied']);
});

test('the page wires both buttons through it: the button and the text to select go with the click', () => {
  const app = read('js/app.js');
  assert.match(app, /createCopier\(/);
  assert.match(app, /Prompt copied/);
  assert.match(app, /Session id copied/);
  assert.equal((app.match(/navigator\.clipboard\.writeText/g) ?? []).length, 1);
  const verdict = read('js/verdict.js');
  assert.match(verdict, /onCopyPrompt\(next\.prompt, \{ button: b, target: p \}\)/);
  assert.match(verdict, /onCopy\(f\.copy, \{ button: b, target:/);
});

// ---- second review F-7: a redrawn button never gets old words back, and no button is kept alive ----

test('a button that was redrawn with new words while "Copied" showed is left alone when the timer fires', async () => {
  const { copier, fire } = rig();
  const button = { textContent: 'Copy' };
  await copier.copy('x', { button, target: {}, ...spec });
  assert.equal(button.textContent, 'Copied');
  button.textContent = 'Copy prompt'; // the page drew this button again, with other words
  fire();
  assert.equal(button.textContent, 'Copy prompt', 'the old label does not come back');
});

test('the label to return to is the button\'s words at the time of the click, not the ones it had at its first click', async () => {
  const { copier, fire } = rig();
  const button = { textContent: 'Copy' };
  await copier.copy('x', { button, target: {}, ...spec });
  fire();
  assert.equal(button.textContent, 'Copy');
  button.textContent = 'Copy prompt'; // redrawn with other words
  await copier.copy('x', { button, target: {}, ...spec });
  fire();
  assert.equal(button.textContent, 'Copy prompt');
});

test('a failed copy that is followed by a redraw does not bring old words back either', async () => {
  const bad = rig({ fail: true });
  const button = { textContent: 'Copy' };
  await bad.copier.copy('x', { button, target: {}, ...spec });
  assert.equal(button.textContent, 'Copy failed: select the text');
  button.textContent = 'Copy prompt';
  bad.fire();
  assert.equal(button.textContent, 'Copy prompt');
});

test('the copier does not keep a button alive once the page lets it go', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const { copier, timers, fire } = rig();
  let ref;
  await (async () => {
    const button = { textContent: 'Copy prompt' };
    ref = new WeakRef(button);
    await copier.copy('x', { button, target: {}, ...spec });
    fire();
    timers.length = 0;
  })();
  for (let i = 0; i < 5 && ref.deref() !== undefined; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    gc();
  }
  assert.equal(ref.deref(), undefined, 'the button was collected');
});
