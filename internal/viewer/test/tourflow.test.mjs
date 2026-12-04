import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps } from '../js/steps.js';
import { createTourFlow } from '../js/tourflow.js';

const readSample = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../sample/${name}.export.json`, import.meta.url)), 'utf8'));
const session = (name) => {
  const exp = readSample(name);
  return { file: `${name}.export.json`, export: exp, steps: foldSteps(exp.events, exp.pairings).steps };
};
const plan = () => ({ caught: session('caught'), untested: session('untested') });

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const tick = () => new Promise((r) => setImmediate(r));

// The page, as the flow sees it. `card` is what is on screen: a view, or null.
function page(over = {}) {
  const log = [];
  const p = {
    log,
    card: null,
    cards: 0, // most views on screen at once; the card is one element, so this must stay 1
    shown: [],
    announced: [],
    remembered: [],
    focusedButton: 0,
    addressCleared: 0,
    finals: 0,
    ensured: [],
    selected: [],
    deps: {
      loadPlan: async () => plan(),
      ensureSample: async (file, fresh) => { p.ensured.push([file, fresh]); return true; },
      selectStep: (n) => { p.selected.push(n); return true; },
      loadFinal: async () => { p.finals += 1; },
      show: (view) => {
        p.card = view;
        if (view) p.shown.push(view);
        p.cards = Math.max(p.cards, view ? 1 : 0);
      },
      announce: (t) => p.announced.push(t),
      focusButton: () => { p.focusedButton += 1; },
      remember: (a) => p.remembered.push(a),
      clearAddress: () => { p.addressCleared += 1; },
      ...over,
    },
  };
  return p;
}

const titles = (p) => p.shown.map((v) => v.title);
const counterOf = (v) => `${v.n} of ${v.total}`;

test('start opens the first step: the sample is loaded fresh, nothing is selected, the card shows 1 of 9', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  assert.deepEqual(p.ensured, [['caught.export.json', true]]);
  assert.deepEqual(p.selected, []);
  assert.equal(counterOf(p.card), '1 of 9');
  assert.equal(p.card.title, 'What you are looking at');
  assert.deepEqual([p.card.last, p.card.canGoBack, p.card.outline], [false, false, []]);
  assert.equal(flow.isActive(), true);
});

test('next walks the story, selecting the events the recording has, and the last step says Finish', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 8; i++) await flow.next();
  assert.deepEqual(titles(p), [
    'What you are looking at', 'The verdict', 'The heartbeat', 'The change', 'Kiro tries to finish',
    'Tell-Tale speaks', 'The tests run', 'The same bug, never tested', 'Try it on your own project',
  ]);
  assert.deepEqual(p.selected, [4, 5, 6, 7], 'the step numbers come from the recording');
  assert.deepEqual(p.ensured.map(([f]) => f), ['caught.export.json', ...Array(6).fill('caught.export.json'), 'untested.export.json']);
  assert.equal(p.ensured.at(-1)[1], true, 'the second recording is loaded fresh');
  assert.equal(p.card.last, true);
  assert.equal(counterOf(p.card), '9 of 9');
  assert.deepEqual(p.card.commands, ['telltale init', 'kiro-cli chat', 'telltale verdict', 'telltale open']);
  assert.deepEqual(p.card.notes, ['(in your project folder)', '(ask Kiro for a change)', null, null]);
  assert.match(p.card.after, /^telltale open shows your sessions/);
  assert.match(p.card.aside, /^To view one on this page/);
});

test('finishing remembers it, clears the address, hides the card, returns focus and loads the sample again', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 9; i++) await flow.next();
  assert.equal(p.card, null);
  assert.deepEqual(p.remembered, ['finished']);
  assert.equal(p.addressCleared, 1);
  assert.equal(p.focusedButton, 1);
  assert.equal(p.finals, 1);
  assert.equal(flow.isActive(), false);
  await flow.next();
  await flow.back();
  assert.deepEqual([p.remembered.length, p.finals], [1, 1], 'a finished tour does nothing more');
});

test('each step is announced once, as its counter and text', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  await flow.next();
  assert.equal(p.announced.length, 2);
  assert.match(p.announced[0], /^Step 1 of 9\. Kiro, an AI coding agent/);
  assert.match(p.announced[1], /^Step 2 of 9\. VERIFIED means/);
  await flow.back();
  assert.equal(p.announced.length, 3);
  for (let i = 0; i < 8; i++) await flow.next();
  assert.match(p.announced.at(-1), /Step 9 of 9\. Tell-Tale records from the moment you run init.*telltale init, then kiro-cli chat, then telltale verdict, then telltale open\..*Nothing is uploaded\..*Open a session file\./);
});

test('back goes to the step before, selecting it again, and does nothing at the first step', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  await flow.back();
  assert.equal(p.shown.length, 1);
  await flow.next(); await flow.next(); await flow.next();
  p.selected.length = 0;
  await flow.back();
  assert.equal(p.card.title, 'The heartbeat');
  assert.equal(p.card.canGoBack, true);
});

test('restart goes to the first step, also from the middle', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 5; i++) await flow.next();
  await flow.restart();
  assert.equal(counterOf(p.card), '1 of 9');
  assert.deepEqual(p.ensured.at(-1), ['caught.export.json', true]);
});

test('pressing Take the tour while a tour runs starts it from the first step', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 4; i++) await flow.next();
  await flow.start();
  assert.equal(counterOf(p.card), '1 of 9');
  assert.equal(p.cards, 1);
  assert.equal(flow.isActive(), true);
});

// --- steps that cannot be shown ---

test('a sample missing at the start leaves its steps out and the counter counts the rest', async () => {
  const p = page({ loadPlan: async () => ({ caught: session('caught'), untested: null }) });
  const flow = createTourFlow(p.deps);
  await flow.start();
  assert.equal(counterOf(p.card), '1 of 8');
  for (let i = 0; i < 7; i++) await flow.next();
  assert.equal(counterOf(p.card), '8 of 8');
  assert.equal(p.card.title, 'Try it on your own project');
});

test('no sample at all leaves the last step alone, and a plan that fails to load does too', async () => {
  for (const loadPlan of [async () => ({ caught: null, untested: null }), async () => { throw new Error('offline'); }]) {
    const p = page({ loadPlan });
    const flow = createTourFlow(p.deps);
    await flow.start();
    assert.equal(counterOf(p.card), '1 of 1');
    assert.equal(p.card.last, true);
  }
});

test('a sample that cannot be shown when its step comes is skipped, going on and going back', async () => {
  const p = page({
    ensureSample: async (file, fresh) => {
      p.ensured.push([file, fresh]);
      return file !== 'untested.export.json';
    },
  });
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 6; i++) await flow.next();
  assert.equal(p.card.title, 'The tests run');
  assert.equal(counterOf(p.card), '7 of 9');
  await flow.next();
  assert.equal(p.card.title, 'Try it on your own project');
  assert.equal(counterOf(p.card), '8 of 8', 'the skipped step no longer counts');
  assert.equal(p.cards, 1);
  const before = p.ensured.length;
  await flow.back();
  assert.equal(p.card.title, 'The tests run');
  assert.equal(p.ensured.length, before + 1, 'going back does not try the skipped step again');
});

test('a step whose event cannot be selected is skipped', async () => {
  const p = page({ selectStep: (n) => { p.selected.push(n); return n !== 5; } });
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 4; i++) await flow.next();
  assert.equal(p.card.title, 'Tell-Tale speaks');
  assert.equal(counterOf(p.card), '5 of 8');
});

test('a page action that throws is a step that cannot be shown', async () => {
  const p = page({ ensureSample: async (file) => { if (file === 'untested.export.json') throw new Error('boom'); return true; } });
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 7; i++) await flow.next();
  assert.equal(p.card.title, 'Try it on your own project');
});

test('a first step that cannot be shown is skipped at the start', async () => {
  const p = page({ ensureSample: async (file) => file !== 'untested.export.json', loadPlan: async () => ({ caught: null, untested: session('untested') }) });
  const flow = createTourFlow(p.deps);
  await flow.start();
  assert.equal(p.card.title, 'Try it on your own project');
  assert.equal(counterOf(p.card), '1 of 1');
});

// --- one card or none ---

test('Take the tour pressed twice quickly gives one tour: the older plan is dropped', async () => {
  const first = deferred();
  const second = deferred();
  const queue = [first, second];
  const p = page({ loadPlan: () => queue.shift().promise });
  const flow = createTourFlow(p.deps);
  const a = flow.start();
  const b = flow.start();
  second.resolve(plan());
  await b;
  first.resolve(plan());
  await a;
  assert.equal(p.shown.length, 1, 'one card was painted');
  assert.equal(p.ensured.length, 1, 'one tour began');
  assert.equal(p.announced.length, 1);
  assert.equal(counterOf(p.card), '1 of 9');
});

test('the older press finishing first changes nothing: the later one still shows', async () => {
  const first = deferred();
  const second = deferred();
  const queue = [first, second];
  const p = page({ loadPlan: () => queue.shift().promise });
  const flow = createTourFlow(p.deps);
  const a = flow.start();
  const b = flow.start();
  first.resolve(plan());
  await a;
  assert.equal(p.card, null, 'the older result is stale and shows nothing');
  second.resolve(plan());
  await b;
  assert.equal(p.shown.length, 1);
});

test('starting while a sample is still loading shows the card once the sample is there, and only once', async () => {
  const slow = deferred();
  const p = page({ ensureSample: (file, fresh) => { p.ensured.push([file, fresh]); return slow.promise; } });
  const flow = createTourFlow(p.deps);
  const started = flow.start();
  await tick();
  assert.equal(p.card, null, 'no card before the first step is ready');
  slow.resolve(true);
  await started;
  assert.equal(p.shown.length, 1);
});

test('Next pressed twice quickly lands on the second step, with one card showing', async () => {
  const gates = [];
  const p = page({
    ensureSample: (file, fresh) => {
      p.ensured.push([file, fresh]);
      if (p.ensured.length === 1) return Promise.resolve(true);
      const d = deferred();
      gates.push(d);
      return d.promise;
    },
  });
  const flow = createTourFlow(p.deps);
  await flow.start();
  const a = flow.next();
  const b = flow.next();
  gates[1].resolve(true);
  await b;
  gates[0].resolve(true);
  await a;
  assert.equal(p.card.title, 'The heartbeat');
  assert.deepEqual(titles(p), ['What you are looking at', 'The heartbeat']);
  assert.equal(p.announced.length, 2);
});

test('ending a tour while a step is still loading leaves no card', async () => {
  const gate = deferred();
  let calls = 0;
  const p = page({ ensureSample: () => (++calls === 1 ? Promise.resolve(true) : gate.promise) });
  const flow = createTourFlow(p.deps);
  await flow.start();
  const moving = flow.next();
  flow.endQuietly();
  gate.resolve(true);
  await moving;
  assert.equal(p.card, null);
  assert.equal(p.shown.length, 1);
  assert.equal(flow.isActive(), false);
});

test('ending quietly while the tour is still loading starts nothing and remembers nothing', async () => {
  const gate = deferred();
  const p = page({ loadPlan: () => gate.promise });
  const flow = createTourFlow(p.deps);
  const started = flow.start();
  flow.endQuietly();
  gate.resolve(plan());
  await started;
  assert.deepEqual([p.card, p.shown.length, p.remembered, flow.isActive()], [null, 0, [], false]);
});

// --- ending ---

test('End tour hides the card, remembers a dismissal, cleans the address and returns focus to the button', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  await flow.next();
  flow.end({ focus: true });
  assert.equal(p.card, null);
  assert.deepEqual(p.remembered, ['dismissed']);
  assert.equal(p.addressCleared, 1);
  assert.equal(p.focusedButton, 1);
  assert.equal(p.finals, 0, 'ending early does not reload the sample');
  assert.equal(flow.isActive(), false);
});

test('a tour ended because the visitor chose something else keeps the focus where it is', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  flow.endQuietly();
  assert.deepEqual([p.card, p.remembered, p.focusedButton, p.finals], [null, ['dismissed'], 0, 0]);
});

test('ending twice, or ending when no tour runs, does nothing the second time', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  flow.end({ focus: true });
  flow.endQuietly();
  assert.deepEqual([p.remembered, p.focusedButton, p.addressCleared], [[], 0, 0]);
  await flow.start();
  flow.end({ focus: true });
  flow.end({ focus: true });
  assert.deepEqual([p.remembered, p.focusedButton, p.addressCleared], [['dismissed'], 1, 1]);
});

test('a tour can be taken again after it ended', async () => {
  const p = page();
  const flow = createTourFlow(p.deps);
  await flow.start();
  flow.end({ focus: true });
  await flow.start();
  assert.equal(counterOf(p.card), '1 of 9');
  assert.equal(flow.isActive(), true);
});

test('finishing while the sample reloads, then starting again, shows the new tour', async () => {
  const gate = deferred();
  const p = page({ loadFinal: async () => { p.finals += 1; await gate.promise; } });
  const flow = createTourFlow(p.deps);
  await flow.start();
  for (let i = 0; i < 8; i++) await flow.next();
  const finishing = flow.next();
  await tick();
  await flow.start();
  gate.resolve();
  await finishing;
  assert.equal(counterOf(p.card), '1 of 9');
  assert.equal(flow.isActive(), true);
});
