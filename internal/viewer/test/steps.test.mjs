import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps, evidenceIndex, field } from '../js/steps.js';
import { mulberry32, int, pick } from './rng.mjs';

const sample = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/legacy-median-fix.export.json', import.meta.url)), 'utf8'),
);

// Minimal export-shaped event. Every field the viewer reads is present, null when unsent.
function ev(seq, hook, kind, extra = {}) {
  return {
    seq,
    arrived_at: `2026-01-01T00:00:${String(seq % 60).padStart(2, '0')}.000000Z`,
    hook_event_name: hook,
    kind,
    tool_name: null,
    tool_input: null,
    tool_response: null,
    applied: false,
    exit_code: null,
    is_cached: false,
    diff: null,
    prompt: null,
    reason: null,
    path: null,
    command: null,
    payload: null,
    ...extra,
  };
}
const pre = (seq, kind, input = { command: 'x' }, tool = 'execute_bash', extra = {}) =>
  ev(seq, 'PreToolUse', kind, { tool_name: tool, tool_input: input, ...extra });
const post = (seq, kind, input = { command: 'x' }, tool = 'execute_bash', extra = {}) =>
  ev(seq, 'PostToolUse', kind, { tool_name: tool, tool_input: input, ...extra });
const perm = (seq, input = { command: 'x' }, tool = 'execute_bash') =>
  ev(seq, 'PermissionRequest', 'permission', { tool_name: tool, tool_input: input });
const pair = (pre_seq, post_seq) => ({ pre_seq, post_seq });

test('median-fix fixture folds to exactly 8 steps with the expected seqs', () => {
  const { steps, ignoredPairings } = foldSteps(sample.events, sample.pairings);
  assert.equal(ignoredPairings, 0);
  assert.equal(steps.length, 8);
  assert.deepEqual(
    steps.map((s) => s.kind),
    ['prompt', 'session_start', 'test_run', 'read', 'edit', 'test_run', 'stop', 'session_end'],
  );
  assert.deepEqual(
    steps.map((s) => s.seqs),
    [[1], [2], [3, 4, 5], [6, 7], [8, 9, 10], [11, 12, 13], [14], [15]],
  );
  assert.deepEqual(steps.map((s) => s.stepNumber), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('on the fixture each permission matches its step although it omits cwd and timeout', () => {
  const { steps } = foldSteps(sample.events, sample.pairings);
  assert.deepEqual(steps[2].permissions, [4]);
  assert.deepEqual(steps[4].permissions, [9]);
  assert.deepEqual(steps[5].permissions, [12]);
  for (const s of steps) assert.deepEqual(s.unmatchedPermissions, []);
});

test('a paired step holds both events and is not marked unpaired', () => {
  const { steps } = foldSteps([pre(1, 'test_run'), post(2, 'test_run', undefined, undefined, { exit_code: 0 })], [pair(1, 2)]);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].pre.seq, 1);
  assert.equal(steps[0].post.seq, 2);
  assert.equal(steps[0].unpaired, null);
  assert.equal(steps[0].kind, 'test_run');
});

test('an unpaired PreToolUse is a step marked "pre"', () => {
  const { steps } = foldSteps([pre(1, 'edit', { path: 'a' }, 'str_replace')], []);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].unpaired, 'pre');
  assert.equal(steps[0].post, null);
  assert.equal(steps[0].kind, 'edit');
});

test('an unpaired PostToolUse is a step marked "post"', () => {
  const { steps } = foldSteps([post(4, 'command')], []);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].unpaired, 'post');
  assert.equal(steps[0].pre, null);
  assert.equal(steps[0].kind, 'command');
});

test('command kind is kept as its own step kind', () => {
  const { steps } = foldSteps([pre(1, 'command'), post(2, 'command')], [pair(1, 2)]);
  assert.equal(steps[0].kind, 'command');
});

test('an unknown kind becomes "other", for tool and lifecycle events alike', () => {
  const { steps } = foldSteps(
    [ev(1, 'Surprise', 'mystery'), pre(2, 'weird'), post(3, 'weird'), ev(4, 'Else', null)],
    [pair(2, 3)],
  );
  assert.deepEqual(steps.map((s) => s.kind), ['other', 'other', 'other']);
  assert.equal(steps[0].event.hook_event_name, 'Surprise');
});

test('the guard kind with hook TelltaleGuard stays "guard"; mystery and weird still become "other"', () => {
  const { steps } = foldSteps(
    [ev(1, 'TelltaleGuard', 'guard'), ev(2, 'Surprise', 'mystery'), pre(3, 'weird'), post(4, 'weird')],
    [pair(3, 4)],
  );
  assert.deepEqual(steps.map((s) => s.kind), ['guard', 'other', 'other']);
});

test('a pairing naming a missing seq is ignored and counted, and its events stay unpaired', () => {
  const events = [pre(1, 'read'), post(2, 'read')];
  const { steps, ignoredPairings } = foldSteps(events, [pair(1, 99), pair(98, 2)]);
  assert.equal(ignoredPairings, 2);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps.map((s) => s.unpaired), ['pre', 'post']);
});

test('a pairing the events do not support is ignored: wrong hook, wrong order, reused seq', () => {
  const events = [pre(1, 'read'), post(2, 'read'), pre(3, 'read'), post(4, 'read')];
  const { steps, ignoredPairings } = foldSteps(events, [pair(2, 1), pair(1, 2), pair(1, 4), pair(3, 2)]);
  assert.equal(ignoredPairings, 3);
  assert.deepEqual(steps.map((s) => s.seqs), [[1, 2], [3], [4]]);
});

test('a missing pairings value counts as no pairings', () => {
  const { steps, ignoredPairings } = foldSteps([pre(1, 'read')], undefined);
  assert.equal(steps.length, 1);
  assert.equal(ignoredPairings, 0);
});

test('a permission with another tool_input is unmatched and goes to the nearest preceding step', () => {
  const events = [
    pre(1, 'command', { command: 'a' }),
    post(2, 'command', { command: 'a' }),
    ev(3, 'Stop', 'stop'),
    perm(4, { command: 'other' }),
  ];
  const { steps } = foldSteps(events, [pair(1, 2)]);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[1].seqs, [3, 4]);
  assert.deepEqual(steps[1].unmatchedPermissions, [4]);
  assert.deepEqual(steps[1].permissions, []);
});

test('a permission before every step goes to the first step', () => {
  const events = [perm(1, { command: 'a' }), ev(2, 'Stop', 'stop'), ev(3, 'SessionEnd', 'session_end')];
  const { steps } = foldSteps(events, []);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[0].seqs, [1, 2]);
  assert.deepEqual(steps[0].unmatchedPermissions, [1]);
  assert.deepEqual(steps[1].seqs, [3]);
});

test('a permission never becomes a step, matched or not', () => {
  const events = [ev(1, 'UserPromptSubmit', 'prompt'), perm(2, { command: 'zzz' }), ev(3, 'Stop', 'stop')];
  const { steps } = foldSteps(events, []);
  assert.equal(steps.length, 2);
  assert.ok(steps.every((s) => s.kind !== 'permission'));
});

test('tool_input matches regardless of key order, and null equals absent', () => {
  const events = [
    pre(1, 'command', { command: 'a', cwd: null, timeout: null }),
    perm(2, { timeout: undefined, command: 'a' }),
    post(3, 'command', { command: 'a', cwd: null, timeout: null }),
  ];
  const { steps } = foldSteps(events, [pair(1, 3)]);
  assert.deepEqual(steps[0].permissions, [2]);
});

test('a permission with a different non-null value in tool_input does not match', () => {
  const events = [
    pre(1, 'command', { command: 'a', cwd: '/x' }),
    perm(2, { command: 'a', cwd: '/y' }),
    post(3, 'command', { command: 'a', cwd: '/x' }),
  ];
  const { steps } = foldSteps(events, [pair(1, 3)]);
  assert.deepEqual(steps[0].permissions, []);
  assert.deepEqual(steps[0].unmatchedPermissions, [2]);
});

test('a permission with null tool_input never matches', () => {
  const events = [pre(1, 'command', null), ev(2, 'PermissionRequest', 'permission', { tool_name: 'execute_bash' }), post(3, 'command', null)];
  const { steps } = foldSteps(events, [pair(1, 3)]);
  assert.deepEqual(steps[0].permissions, []);
  assert.deepEqual(steps[0].unmatchedPermissions, [2]);
});

test('a permission outside the seq range of a paired step does not match it', () => {
  const events = [pre(1, 'command'), post(2, 'command'), perm(3)];
  const { steps } = foldSteps(events, [pair(1, 2)]);
  assert.deepEqual(steps[0].permissions, []);
  assert.deepEqual(steps[0].unmatchedPermissions, [3]);
});

test('a permission after an unpaired PreToolUse matches it (A4)', () => {
  const { steps } = foldSteps([pre(1, 'command'), perm(2)], []);
  assert.deepEqual(steps[0].permissions, [2]);
  assert.deepEqual(steps[0].seqs, [1, 2]);
});

test('a permission after an unpaired PreToolUse does not match when a same-input tool event lies between', () => {
  const events = [pre(1, 'command'), pre(2, 'command'), post(3, 'command'), perm(4)];
  const { steps } = foldSteps(events, [pair(2, 3)]);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[0].permissions, []);
  // The paired step ends at 3, so 4 is unmatched and lands on the nearest preceding step.
  assert.deepEqual(steps[1].unmatchedPermissions, [4]);
});

test('a permission inside a paired step of identical input prefers it over an earlier unpaired pre', () => {
  const events = [pre(1, 'command'), pre(2, 'command'), perm(3), post(4, 'command')];
  const { steps } = foldSteps(events, [pair(2, 4)]);
  assert.deepEqual(steps[0].permissions, []);
  assert.deepEqual(steps[1].permissions, [3]);
});

test('evidenceIndex maps every step seq to its step and has no entry for a seq in no step', () => {
  const { steps } = foldSteps(sample.events, sample.pairings);
  const map = evidenceIndex(steps);
  assert.equal(map.get(1), 0);
  assert.equal(map.get(4), 2);
  assert.equal(map.get(5), 2);
  assert.equal(map.get(10), 4);
  assert.equal(map.get(13), 5);
  assert.equal(map.get(15), 7);
  assert.equal(map.size, 15);
  assert.equal(map.has(999), false);
  assert.equal(map.get(999), undefined);
});

test('field() takes the post value, and falls back to pre when post is null', () => {
  const step = {
    pre: { path: '/pre', command: 'c-pre', exit_code: null, applied: false },
    post: { path: null, command: 'c-post', exit_code: 1, applied: true },
    event: null,
  };
  assert.equal(field(step, 'command'), 'c-post');
  assert.equal(field(step, 'path'), '/pre');
  assert.equal(field(step, 'exit_code'), 1);
  assert.equal(field(step, 'applied'), true);
});

test('field() keeps a falsy but non-null post value (0, false, "")', () => {
  const step = { pre: { exit_code: 5, applied: true, command: 'x' }, post: { exit_code: 0, applied: false, command: '' }, event: null };
  assert.equal(field(step, 'exit_code'), 0);
  assert.equal(field(step, 'applied'), false);
  assert.equal(field(step, 'command'), '');
});

test('field() returns null when neither event has the value, and reads a lifecycle event', () => {
  assert.equal(field({ pre: { a: null }, post: null, event: null }, 'a'), null);
  assert.equal(field({ pre: null, post: null, event: null }, 'a'), null);
  assert.equal(field({ pre: { x: 1 }, post: { x: 2 }, event: null }, 'missing'), null);
  assert.equal(field({ pre: null, post: null, event: { prompt: 'hi' } }, 'prompt'), 'hi');
});

// ---- property tests -------------------------------------------------------

const ITER = 150;
const BASE_SEED = 20260101;

// Builds a random well-formed event list. Returns the events, the pairings, and
// for each permission the owning tool-step's seq range (or null when it matches none).
function generate(rng) {
  const events = [];
  const pairings = [];
  const perms = []; // { seq, owner: preSeq | null }
  let seq = 0;
  const next = () => {
    seq += int(rng, 1, 3);
    return seq;
  };
  events.push(ev(next(), 'UserPromptSubmit', 'prompt', { prompt: 'p' }));
  const count = int(rng, 0, 14);
  for (let i = 0; i < count; i++) {
    const input = { command: `cmd-${i}`, cwd: pick(rng, [null, '/w']) };
    const kind = pick(rng, ['test_run', 'command', 'edit', 'read']);
    const what = int(rng, 0, 7);
    if (what <= 2) {
      // paired call, optional matching permission inside it
      const a = pre(next(), kind, input);
      events.push(a);
      let p = null;
      if (rng() < 0.6) {
        p = perm(next(), input.cwd === null ? { command: input.command } : { ...input });
        events.push(p);
      }
      const b = post(next(), kind, input);
      events.push(b);
      pairings.push(pair(a.seq, b.seq));
      if (p) perms.push({ seq: p.seq, owner: a.seq });
    } else if (what === 3) {
      events.push(pre(next(), kind, input));
    } else if (what === 4) {
      events.push(post(next(), kind, input));
    } else if (what === 5) {
      events.push(ev(next(), pick(rng, ['Stop', 'SessionStart', 'SessionEnd']), pick(rng, ['stop', 'session_start', 'session_end'])));
    } else if (what === 6) {
      events.push(ev(next(), 'Strange', 'kind-' + int(rng, 0, 3)));
    } else {
      const p = perm(next(), { command: 'nobody-calls-this' }, 'ghost_tool');
      events.push(p);
      perms.push({ seq: p.seq, owner: null });
    }
  }
  // Pairings that point nowhere must not disturb the partition.
  if (rng() < 0.3) pairings.push(pair(seq + 50, seq + 51));
  return { events, pairings, perms };
}

const coreFirst = (s) => Math.min(...[s.pre, s.post, s.event].filter(Boolean).map((e) => e.seq));

// Feature: heartbeat-viewer, Property 1: step partition
test('Property 1: every input seq appears in exactly one step, and no step is a permission', () => {
  for (let i = 0; i < ITER; i++) {
    const seed = BASE_SEED + i;
    const { events, pairings } = generate(mulberry32(seed));
    const { steps } = foldSteps(events, pairings);
    const seen = new Map();
    for (const s of steps) {
      assert.notEqual(s.kind, 'permission', `seed ${seed}`);
      for (const q of s.seqs) seen.set(q, (seen.get(q) ?? 0) + 1);
    }
    for (const e of events) assert.equal(seen.get(e.seq), 1, `seed ${seed}: seq ${e.seq} owned ${seen.get(e.seq)} times`);
    assert.equal(seen.size, events.length, `seed ${seed}: step seqs not in events`);
    const map = evidenceIndex(steps);
    assert.equal(map.size, events.length, `seed ${seed}: index size`);
    for (const s of steps) assert.deepEqual(s.seqs, [...s.seqs].sort((a, b) => a - b), `seed ${seed}: seqs ascending`);
    steps.forEach((s, k) => assert.equal(s.stepNumber, k + 1, `seed ${seed}`));
    for (let k = 1; k < steps.length; k++) assert.ok(coreFirst(steps[k - 1]) < coreFirst(steps[k]), `seed ${seed}: step order`);
  }
});

// Feature: heartbeat-viewer, Property 3: permission attaches to exactly one step
test('Property 3: each permission attaches to exactly one step, matched or by nearest-preceding fallback', () => {
  for (let i = 0; i < ITER; i++) {
    const seed = BASE_SEED + 1000 + i;
    const { events, pairings, perms } = generate(mulberry32(seed));
    const { steps } = foldSteps(events, pairings);
    const withoutPerms = steps.map((s) => s.seqs.filter((q) => !perms.some((p) => p.seq === q)));
    for (const p of perms) {
      const owners = steps.filter((s) => s.seqs.includes(p.seq));
      assert.equal(owners.length, 1, `seed ${seed}: perm ${p.seq} owned by ${owners.length} steps`);
      const [step] = owners;
      if (p.owner !== null) {
        assert.equal(coreFirst(step), p.owner, `seed ${seed}: perm ${p.seq} matched the wrong step`);
        assert.ok(step.permissions.includes(p.seq), `seed ${seed}`);
        assert.ok(!step.unmatchedPermissions.includes(p.seq), `seed ${seed}`);
      } else {
        let expected = steps[0];
        for (const s of steps) if (coreFirst(s) < p.seq) expected = s;
        assert.equal(step, expected, `seed ${seed}: perm ${p.seq} fallback step`);
        assert.ok(step.unmatchedPermissions.includes(p.seq), `seed ${seed}`);
        assert.ok(!step.permissions.includes(p.seq), `seed ${seed}`);
      }
    }
    // Attaching permissions leaves every step's own seqs unchanged and creates no step.
    const nonPerm = events.filter((e) => e.kind !== 'permission');
    const expectedStepCount = foldSteps(nonPerm, pairings).steps.length;
    assert.equal(steps.length, expectedStepCount, `seed ${seed}: step count`);
    steps.forEach((s, k) => assert.deepEqual(s.seqs.filter((q) => !perms.some((p) => p.seq === q)), withoutPerms[k], `seed ${seed}`));
  }
});

// ---- Step numbers come from the recorder (event.step) when every event has one ----

const withSteps = (events, steps) => events.map((e, i) => ({ ...e, step: steps[i] }));

test('every event has an integer step: a Step takes the number the recorder gave it', () => {
  // The recorder numbers a paired Pre and Post as one step, and may skip nothing, but the
  // viewer must not renumber: here the recorder says 5, 6, 7 and the viewer shows 5, 6, 7.
  const events = withSteps([ev(1, 'UserPromptSubmit', 'prompt'), pre(2, 'command'), post(3, 'command'), ev(4, 'Stop', 'stop')], [5, 6, 6, 7]);
  const { steps } = foldSteps(events, [pair(2, 3)]);
  assert.deepEqual(steps.map((s) => s.stepNumber), [5, 6, 7]);
});

test('an older export (no step) keeps the viewer\'s own numbering', () => {
  const events = [ev(1, 'UserPromptSubmit', 'prompt'), pre(2, 'command'), post(3, 'command'), ev(4, 'Stop', 'stop')];
  assert.deepEqual(foldSteps(events, [pair(2, 3)]).steps.map((s) => s.stepNumber), [1, 2, 3]);
});

test('a step missing on one event, or not an integer, means the whole export is numbered by the viewer', () => {
  const base = [ev(1, 'UserPromptSubmit', 'prompt'), pre(2, 'command'), post(3, 'command'), ev(4, 'Stop', 'stop')];
  for (const bad of [[9, 9, 9, undefined], [9, 9, 9, null], [9, 9, 9, '4'], [9, 9, 9, 4.5], [9, 9, 9, 0]]) {
    const events = withSteps(base, bad);
    assert.deepEqual(foldSteps(events, [pair(2, 3)]).steps.map((s) => s.stepNumber), [1, 2, 3], JSON.stringify(bad));
  }
});

// The recorder's golden export has steps and permission requests. The three bundled samples
// are checked too, once the recorder has re-exported them with the member (samples.test.mjs
// is the test that fails until then).
const stripSteps = (exp) => ({ ...exp, events: exp.events.map(({ step, ...rest }) => rest) });
const readExport = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'));
const sampleIndex = readExport('../sample/index.json');

for (const [name, rel] of [
  ['the recorder golden file', '../../../testdata/export/median-fix.export.json'],
  ...sampleIndex.map((e) => [`sample ${e.file}`, `../sample/${e.file}`]),
]) {
  test(`the recorder's step numbers and the viewer's own agree on ${name}`, (t) => {
    const exp = readExport(rel);
    if (!exp.events.every((e) => Number.isInteger(e.step))) {
      t.skip('no step member yet: samples.test.mjs reports that the sample needs re-export');
      return;
    }
    const own = foldSteps(stripSteps(exp).events, exp.pairings).steps;
    const recorded = foldSteps(exp.events, exp.pairings).steps;
    assert.deepEqual(recorded.map((s) => s.stepNumber), own.map((s) => s.stepNumber));
    const byStep = new Map();
    for (const e of exp.events) byStep.set(e.seq, e.step);
    for (const s of own) for (const q of s.seqs) assert.equal(byStep.get(q), s.stepNumber, `seq ${q}`);
    // The step numbers the recorder wrote into the findings are the viewer's step numbers too.
    const seqStep = new Map(own.flatMap((s) => s.seqs.map((q) => [q, s.stepNumber])));
    for (const f of exp.verdict.findings) {
      assert.deepEqual(f.evidence_steps, [...new Set(f.evidence.map((q) => seqStep.get(q)))].sort((a, b) => a - b));
    }
  });
}

// V4: permissions are assigned in one ordered pass. The reference is the version that searched
// every step for every permission; the two must give the same steps.
import { foldStepsReference } from './steps.reference.mjs';

function randomSession(rng) {
  const inputs = [{ command: 'a' }, { command: 'b' }, { command: 'a', timeout: null }, { path: 'f.go' }];
  const tools = ['execute_bash', 'str_replace'];
  const events = [];
  const pairings = [];
  const open = [];
  const n = int(rng, 1, 40);
  for (let i = 0; i < n; i++) {
    const seq = events.length + 1;
    const input = pick(rng, inputs);
    const tool = pick(rng, tools);
    const roll = rng();
    if (roll < 0.3) {
      events.push(pre(seq, 'command', input, tool));
      open.push({ seq, input, tool });
    } else if (roll < 0.5 && open.length > 0) {
      const o = open.splice(int(rng, 0, open.length - 1), 1)[0];
      events.push(post(seq, 'command', rng() < 0.9 ? o.input : input, o.tool));
      if (rng() < 0.9) pairings.push(pair(o.seq, seq));
    } else if (roll < 0.8) {
      events.push(perm(seq, rng() < 0.1 ? null : input, tool));
    } else if (roll < 0.9) {
      events.push(post(seq, 'command', input, tool)); // a post nothing paired
    } else {
      events.push(ev(seq, pick(rng, ['UserPromptSubmit', 'Stop', 'SessionStart']), pick(rng, ['prompt', 'stop', 'session_start'])));
    }
  }
  return { events, pairings };
}

test('one ordered pass gives the same steps as searching every step for every permission', () => {
  const rng = mulberry32(20261203);
  let withPermissions = 0;
  for (let i = 0; i < 600; i++) {
    const { events, pairings } = randomSession(rng);
    const got = foldSteps(events, pairings);
    const want = foldStepsReference(events, pairings);
    assert.deepEqual(got, want, `session ${i}`);
    if (got.steps.some((s) => s.permissions.length > 0 || s.unmatchedPermissions.length > 0)) withPermissions++;
  }
  assert.ok(withPermissions > 200, `only ${withPermissions} random sessions had a permission`);
});

test('5,000 events with permissions fold in well under a second', () => {
  const events = [];
  const pairings = [];
  let permissions = 0;
  for (let i = 0; events.length < 5000; i++) {
    const seq = events.length + 1;
    const input = { command: `cmd ${i}` };
    events.push(pre(seq, 'command', input), perm(seq + 1, input), post(seq + 2, 'command', input));
    pairings.push(pair(seq, seq + 2));
    events.push(pre(events.length + 1, 'command', { command: `hung ${i}` })); // never answered
    events.push(perm(events.length + 1, { command: `hung ${i}` }));
    events.push(perm(events.length + 1, { command: 'never run' })); // belongs to no step
    permissions += 3;
  }
  const t0 = performance.now();
  const { steps } = foldSteps(events, pairings);
  const ms = performance.now() - t0;
  const placed = steps.reduce((n, s) => n + s.permissions.length + s.unmatchedPermissions.length, 0);
  assert.equal(placed, permissions);
  assert.equal(steps.reduce((n, s) => n + s.permissions.length, 0), 2 * permissions / 3);
  assert.ok(ms < 300, `folding took ${ms.toFixed(0)} ms`);
});

// ---- prepareSession: the one place a loaded session gets its steps ----
import { prepareSession } from '../js/steps.js';

test('prepareSession gives the session its steps, ignored pairings and evidence index, and returns the same object', () => {
  const exp = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/caught.export.json', import.meta.url)), 'utf8'));
  const loaded = { export: exp, fileName: 'x.json' };
  const out = prepareSession(loaded);
  assert.equal(out, loaded);
  const folded = foldSteps(exp.events, exp.pairings);
  assert.deepEqual(loaded.steps, folded.steps);
  assert.deepEqual(loaded.ignoredPairings, folded.ignoredPairings);
  assert.deepEqual([...loaded.evidence], [...evidenceIndex(folded.steps)]);
  assert.equal(loaded.fileName, 'x.json', 'what the loader set stays');
});
