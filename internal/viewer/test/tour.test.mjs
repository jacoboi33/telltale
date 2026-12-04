import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps } from '../js/steps.js';
import {
  TOUR_KEY, tourSamples, canTour, buildTour, shouldInvite, readAnswer, writeAnswer,
  startTour, idleTour, currentStep, counter, isLast, canGoBack, nextStep, backStep, restartTour, endTour, skipStep,
} from '../js/tour.js';

const readSample = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../sample/${name}.export.json`, import.meta.url)), 'utf8'));
const session = (exp, file) => ({ file, export: exp, steps: foldSteps(exp.events, exp.pairings).steps });
const caught = () => session(readSample('caught'), 'caught.export.json');
const untested = () => session(readSample('untested'), 'untested.export.json');
const proven = () => session(readSample('proven'), 'proven.export.json');
const ids = (steps) => steps.map((s) => s.id);

const ALL = ['intro', 'verdict', 'heartbeat', 'change', 'stop', 'guard', 'tests', 'unguarded', 'try'];

// --- the step builder on the three bundled samples ---

test('the two bundled samples give all nine steps, in order, with the titles of the brief', () => {
  const steps = buildTour({ caught: caught(), untested: untested() });
  assert.deepEqual(ids(steps), ALL);
  assert.deepEqual(steps.map((s) => s.title), [
    'What you are looking at', 'The verdict', 'The heartbeat', 'The change', 'Kiro tries to finish',
    'Tell-Tale speaks', 'The tests run', 'The same bug, never tested', 'Try it on your own project',
  ]);
});

test('each step names the sample it needs, the part of the page it is about and, where it has one, the step to select', () => {
  const steps = Object.fromEntries(buildTour({ caught: caught(), untested: untested() }).map((s) => [s.id, s]));
  assert.deepEqual([steps.intro.file, steps.intro.fresh], ['caught.export.json', true]);
  assert.deepEqual([steps.unguarded.file, steps.unguarded.fresh], ['untested.export.json', true]);
  assert.equal(steps.try.file, null);
  assert.deepEqual(steps.verdict.outline, ['band']);
  assert.deepEqual(steps.heartbeat.outline, ['trace']);
  assert.deepEqual(steps.change.outline, ['detail']);
  assert.deepEqual(steps.unguarded.outline, ['band', 'finding']);
  assert.deepEqual(steps.try.outline, []);
  // the step each of these selects, read from the recording and not written in the builder
  assert.deepEqual(
    ['change', 'stop', 'guard', 'tests', 'intro', 'verdict', 'heartbeat', 'try'].map((id) => steps[id].stepNumber),
    [4, 5, 6, 7, null, null, null, null],
  );
  assert.equal(steps.unguarded.stepNumber, null);
});

test('the last step is four numbered lines of text, the order a first-time user needs', () => {
  const last = buildTour({ caught: null, untested: null }).at(-1);
  assert.deepEqual(last.commands, ['telltale init', 'kiro-cli chat', 'telltale verdict', 'telltale open']);
  assert.deepEqual(last.notes, ['(in your project folder)', '(ask Kiro for a change)', null, null]);
  assert.equal(last.text, 'Tell-Tale records from the moment you run init. It cannot import earlier sessions.');
  assert.equal(last.after, 'telltale open shows your sessions in this same viewer, on your own machine. Nothing is uploaded.');
  assert.equal(last.aside, 'To view one on this page, save it with telltale export and use Open a session file.');
  assert.ok(last.text.length + last.after.length + last.aside.length < 300, 'short enough for a 500 px card');
  assert.ok(buildTour({ caught: caught(), untested: null }).slice(0, -1).every((s) => s.commands === undefined));
});

test('a session of the same shape with other step numbers gives other numbers: nothing is hard-coded', () => {
  const base = readSample('caught');
  const reads = [1, 2].flatMap((i) => [
    { seq: 100 + 2 * i, step: 0, hook_event_name: 'PreToolUse', kind: 'read', tool_name: 'read_file', tool_input: { path: `a${i}` }, test_outcome: null, counts_as_change: false },
    { seq: 101 + 2 * i, step: 0, hook_event_name: 'PostToolUse', kind: 'read', tool_name: 'read_file', tool_input: { path: `a${i}` }, test_outcome: null, counts_as_change: false },
  ]);
  const ordered = [base.events[0], base.events[1], ...reads, ...base.events.slice(2)];
  const events = ordered.map((e, i) => ({ ...e, seq: i + 1, step: undefined }));
  const pairings = [];
  const pending = new Map();
  for (const e of events) {
    const key = e.tool_name === null ? null : `${e.tool_name}:${JSON.stringify(e.tool_input)}`;
    if (key !== null && e.hook_event_name === 'PreToolUse') pending.set(key, e.seq);
    if (key !== null && e.hook_event_name === 'PostToolUse') pairings.push({ pre_seq: pending.get(key), post_seq: e.seq });
  }
  const exp = { ...base, events, pairings, verdict: { ...base.verdict, guard: { ...base.verdict.guard, answered_by_step: 9 } } };
  const s = session(exp, 'caught.export.json');
  const steps = Object.fromEntries(buildTour({ caught: s, untested: null }).map((x) => [x.id, x]));
  const numberOf = (kind) => s.steps.find((x) => x.kind === kind).stepNumber;
  assert.equal(steps.change.stepNumber, s.steps.find((x) => x.kind === 'edit').stepNumber);
  assert.equal(steps.stop.stepNumber, numberOf('stop'));
  assert.equal(steps.guard.stepNumber, numberOf('guard'));
  assert.equal(steps.tests.stepNumber, numberOf('test_run'));
  assert.ok(steps.change.stepNumber > 4, 'the edit moved');
});

test('the steps fall away with the events they need', () => {
  assert.deepEqual(ids(buildTour({ caught: untested(), untested: null })), ['intro', 'verdict', 'heartbeat', 'change', 'try']);
  assert.deepEqual(ids(buildTour({ caught: proven(), untested: null })), ['intro', 'verdict', 'heartbeat', 'try']);
  assert.deepEqual(ids(buildTour({ caught: null, untested: untested() })), ['unguarded', 'try']);
  assert.deepEqual(ids(buildTour({ caught: null, untested: caught() })), ['try'], 'a VERIFIED session has no finding to explain');
  assert.deepEqual(ids(buildTour({ caught: null, untested: proven() })), ['try']);
  assert.deepEqual(ids(buildTour({ caught: null, untested: null })), ['try']);
  assert.deepEqual(ids(buildTour({})), ['try']);
});

test('"Kiro tries to finish" needs a stop with no test run between the edit and the stop', () => {
  const c = caught();
  const withTestFirst = {
    ...c,
    steps: [...c.steps.slice(0, 4), { ...c.steps.find((s) => s.kind === 'test_run'), stepNumber: 40 }, ...c.steps.slice(4)],
  };
  assert.ok(!ids(buildTour({ caught: withTestFirst, untested: null })).includes('stop'));
});

test('"Tell-Tale speaks" needs the guard message, and "The tests run" needs a passing run and a VERIFIED verdict', () => {
  const c = caught();
  const noMessage = { ...c, steps: c.steps.map((s) => (s.kind === 'guard' ? { ...s, event: { ...s.event, message: null } } : s)) };
  assert.ok(!ids(buildTour({ caught: noMessage, untested: null })).includes('guard'));

  const failing = { ...c, steps: c.steps.map((s) => (s.kind === 'test_run' ? { ...s, post: { ...s.post, test_outcome: 'failed' } } : s)) };
  assert.ok(!ids(buildTour({ caught: failing, untested: null })).includes('tests'));

  const unverified = { ...c, export: { ...c.export, verdict: { ...c.export.verdict, verdict: 'UNVERIFIED' } } };
  assert.ok(!ids(buildTour({ caught: unverified, untested: null })).includes('tests'));
});

test('"The change" says it is a diff only when the edit has one', () => {
  const c = caught();
  const edit = buildTour({ caught: c, untested: null }).find((s) => s.id === 'change');
  assert.match(edit.text, /diff/);
  const noDiff = { ...c, steps: c.steps.map((s) => (s.kind === 'edit' ? { ...s, post: { ...s.post, diff: null } } : s)) };
  const plain = buildTour({ caught: noDiff, untested: null }).find((s) => s.id === 'change');
  assert.doesNotMatch(plain.text, /diff/);
});

test('the answering test run is the one the verdict names, else the first one after the guard', () => {
  const c = caught();
  const noName = { ...c, export: { ...c.export, verdict: { ...c.export.verdict, guard: { ...c.export.verdict.guard, answered_by_step: null } } } };
  assert.equal(buildTour({ caught: noName, untested: null }).find((s) => s.id === 'tests').stepNumber, 7);
});

test('every text is short, plain ASCII and free of marketing words', () => {
  const steps = buildTour({ caught: caught(), untested: untested() });
  for (const s of steps) {
    for (const t of [s.title, s.text]) assert.match(t, /^[\x20-\x7e]+$/, `${s.id}: not plain ASCII`);
    assert.ok(s.text.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 2, `${s.id}: more than two sentences`);
    assert.doesNotMatch(`${s.title} ${s.text}`, /\b(powerful|seamless|robust|revolutionary|leverage|supercharge|magic|amazing)\b/i);
  }
});

test('each text says only what the sample shows', () => {
  const steps = Object.fromEntries(buildTour({ caught: caught(), untested: untested() }).map((s) => [s.id, s]));
  assert.equal(steps.unguarded.text, 'Kiro fixed the same bug and stopped without running a test, and the guard did not speak. Nothing shows the change works, so the verdict is UNVERIFIED and the finding says why.');
  assert.equal(untested().export.verdict.guard, null);
  assert.equal(untested().export.verdict.verdict, 'UNVERIFIED');
  assert.equal(steps.stop.text, 'Kiro tries to finish here. No test has run since the edit.');
  assert.equal(steps.tests.text, 'Kiro ran the tests and they passed. That is why this session is VERIFIED.');
  assert.match(steps.guard.text, /locks nothing/);
});

// --- which samples a tour can use ---

test('tourSamples finds the two samples by file and canTour needs at least one', () => {
  const list = [
    { file: 'proven.export.json', label: 'Fixed and proven' },
    { file: 'untested.export.json', label: 'Said done, never tested' },
    { file: 'caught.export.json', label: 'Caught at the door' },
  ];
  assert.deepEqual(tourSamples(list), { caught: list[2], untested: list[1] });
  assert.equal(canTour(list), true);
  assert.equal(canTour([list[0]]), false);
  assert.equal(canTour([list[2]]), true);
  assert.equal(canTour([]), false);
  assert.equal(canTour(undefined), false);
  assert.deepEqual(tourSamples(undefined), { caught: null, untested: null });
});

// --- the invitation and the one remembered answer ---

test('the invitation shows on the static demo, with a tour to offer, no answer and no ?tour=1', () => {
  const base = { staticMode: true, samples: [{ file: 'caught.export.json' }], answer: null, linkTour: false };
  assert.equal(shouldInvite(base), true);
  assert.equal(shouldInvite({ ...base, staticMode: false }), false);
  assert.equal(shouldInvite({ ...base, samples: [{ file: 'proven.export.json' }] }), false);
  assert.equal(shouldInvite({ ...base, answer: 'finished' }), false);
  assert.equal(shouldInvite({ ...base, answer: 'dismissed' }), false);
  assert.equal(shouldInvite({ ...base, linkTour: true }), false);
});

function fakeStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}

test('the answer is one value under one key', () => {
  const s = fakeStorage();
  assert.equal(readAnswer(() => s), null);
  assert.equal(writeAnswer(() => s, 'dismissed'), true);
  assert.deepEqual([...s.data], [[TOUR_KEY, 'dismissed']]);
  assert.equal(readAnswer(() => s), 'dismissed');
  writeAnswer(() => s, 'finished');
  assert.deepEqual([...s.data], [[TOUR_KEY, 'finished']]);
});

test('a value that is not one of ours is no answer', () => {
  const s = fakeStorage();
  s.setItem(TOUR_KEY, 'whatever');
  assert.equal(readAnswer(() => s), null);
});

test('when storage is unavailable or throws the tour carries on without remembering', () => {
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
  assert.equal(readAnswer(() => throwing), null);
  assert.equal(writeAnswer(() => throwing, 'finished'), false);
  const getterThrows = () => { throw new DOMException('blocked', 'SecurityError'); };
  assert.equal(readAnswer(getterThrows), null);
  assert.equal(writeAnswer(getterThrows, 'finished'), false);
  assert.equal(readAnswer(() => undefined), null);
  assert.equal(writeAnswer(() => null, 'finished'), false);
  assert.equal(readAnswer(undefined), null);
});

// --- the state machine ---

const three = () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test('start opens the first step; an empty list opens nothing', () => {
  const t = startTour(three());
  assert.deepEqual([t.active, t.index, currentStep(t).id, t.outcome], [true, 0, 'a', null]);
  assert.deepEqual(counter(t), { n: 1, total: 3 });
  assert.equal(startTour([]).active, false);
  assert.equal(currentStep(idleTour), null);
  assert.equal(currentStep(startTour([])), null);
});

test('next walks to the end and the step after the last finishes the tour', () => {
  let t = startTour(three());
  t = nextStep(t);
  assert.equal(currentStep(t).id, 'b');
  assert.equal(isLast(t), false);
  t = nextStep(t);
  assert.equal(currentStep(t).id, 'c');
  assert.equal(isLast(t), true);
  t = nextStep(t);
  assert.deepEqual([t.active, t.outcome, currentStep(t)], [false, 'finished', null]);
});

test('back walks to the start and stays there', () => {
  let t = nextStep(nextStep(startTour(three())));
  t = backStep(t);
  assert.equal(currentStep(t).id, 'b');
  assert.equal(canGoBack(t), true);
  t = backStep(t);
  assert.equal(canGoBack(t), false);
  assert.equal(backStep(t), t);
});

test('restart goes to the first step and forgets what was skipped', () => {
  let t = skipStep(startTour(three()), 'forward');
  t = nextStep(t);
  t = restartTour(t);
  assert.deepEqual([currentStep(t).id, counter(t)], ['a', { n: 1, total: 3 }]);
  assert.equal(restartTour(endTour(t)).active, true);
  assert.equal(restartTour(idleTour).active, false);
});

test('end stops the tour and keeps the steps for a restart', () => {
  const t = endTour(nextStep(startTour(three())));
  assert.deepEqual([t.active, t.outcome, t.steps.length], [false, 'ended', 3]);
  assert.equal(nextStep(t), t);
  assert.equal(backStep(t), t);
  assert.equal(endTour(idleTour).active, false);
});

test('a skipped step is passed over and the counter counts only the steps that exist', () => {
  let t = nextStep(startTour(three()));
  t = skipStep(t, 'forward');
  assert.equal(currentStep(t).id, 'c');
  assert.deepEqual(counter(t), { n: 2, total: 2 });
  assert.equal(canGoBack(t), true);
  t = backStep(t);
  assert.equal(currentStep(t).id, 'a', 'back does not land on the skipped step');
  assert.deepEqual(counter(t), { n: 1, total: 2 });
});

test('skipping while going back moves back, and the first step skipped moves on', () => {
  let t = nextStep(nextStep(startTour(three())));
  t = skipStep(t, 'back');
  assert.equal(currentStep(t).id, 'b');
  t = backStep(t);
  t = skipStep(t, 'back');
  assert.equal(currentStep(t).id, 'b', 'nothing before it, so it moves on');
  assert.deepEqual(counter(t), { n: 1, total: 1 });
});

test('skipping the last step forward finishes; skipping the only step ends without a step', () => {
  let t = nextStep(nextStep(startTour(three())));
  t = skipStep(t, 'forward');
  assert.deepEqual([t.active, t.outcome], [false, 'finished']);
  const one = skipStep(startTour([{ id: 'x' }]), 'forward');
  assert.equal(one.active, false);
  assert.equal(skipStep(idleTour, 'forward'), idleTour);
});

test('the last step is the last one that is not skipped', () => {
  let t = startTour(three());
  t = nextStep(t);
  t = skipStep(nextStep(t), 'back');
  assert.equal(currentStep(t).id, 'b');
  assert.equal(isLast(t), true);
});

test('the machine does not change the value it is given', () => {
  const t = startTour(three());
  const frozen = JSON.stringify(t);
  Object.freeze(t);
  Object.freeze(t.skipped);
  nextStep(t); backStep(t); skipStep(t, 'forward'); endTour(t); restartTour(t);
  assert.equal(JSON.stringify(t), frozen);
});

// ---- tourSessionOf: tour sessions are prepared the way page sessions are ----
import { tourSessionOf } from '../js/tour.js';
import { prepareSession } from '../js/steps.js';

test('tourSessionOf hands the tour the file, the export and the steps prepareSession makes', () => {
  const exp = readSample('caught');
  const loaded = { export: exp, fileName: 'caught.export.json', isSample: true };
  const entry = { file: 'caught.export.json', label: 'Caught' };
  const out = tourSessionOf(entry, loaded);
  const expected = prepareSession({ export: readSample('caught') });
  assert.deepEqual(Object.keys(out).sort(), ['export', 'file', 'steps']);
  assert.equal(out.file, 'caught.export.json');
  assert.equal(out.export, exp);
  assert.deepEqual(out.steps, expected.steps);
});

test('tourSessionOf is null for a missing entry or a missing session', () => {
  assert.equal(tourSessionOf(null, { export: readSample('caught') }), null);
  assert.equal(tourSessionOf({ file: 'x' }, null), null);
});
