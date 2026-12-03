import test from 'node:test';
import assert from 'node:assert/strict';
import { beatFor, tailFor, traceLabel, SHAPES } from '../js/beats.js';
import { waveFor } from '../js/ecg.js';
import { mulberry32, int, pick } from './rng.mjs';

// Minimal Step: only the fields beats.js reads.
function step(kind, o = {}) {
  const { exit_code = null, applied = false, unpaired = null, n = 1, command = 'x' } = o;
  const e = { seq: n, exit_code, applied, command };
  const s = { stepNumber: n, kind, seqs: [n], pre: null, post: null, event: null, unpaired, permissions: [], unmatchedPermissions: [] };
  if (['prompt', 'session_start', 'stop', 'session_end', 'guard'].includes(kind)) s.event = e;
  else if (unpaired === 'pre') s.pre = e;
  else if (unpaired === 'post') s.post = e;
  else {
    s.pre = { ...e, exit_code: null, applied: false };
    s.post = e;
  }
  return s;
}

const rows = [
  ['prompt', step('prompt'), 'prompt'],
  ['session_start', step('session_start'), 'session-start'],
  ['read', step('read'), 'read'],
  ['command', step('command'), 'command'],
  ['test pass', step('test_run', { exit_code: 0 }), 'test-pass'],
  ['test fail', step('test_run', { exit_code: 1 }), 'test-fail'],
  ['test unavailable', step('test_run'), 'test-unknown'],
  ['edit applied', step('edit', { applied: true }), 'edit-applied'],
  ['edit cancelled', step('edit', { applied: false }), 'edit-cancelled'],
  ['unpaired pre', step('command', { unpaired: 'pre' }), 'unpaired-pre'],
  ['unpaired post', step('command', { unpaired: 'post' }), 'unpaired-post'],
  ['stop', step('stop'), 'stop'],
  ['session_end', step('session_end'), 'session-end'],
  ['other', step('other'), 'other'],
  ['command non-zero exit', step('command', { exit_code: 2 }), 'command-fail'],
  ['guard', step('guard'), 'guard'],
];

for (const [name, s, shape] of rows) {
  test(`beat table row: ${name}`, () => {
    const b = beatFor(s);
    assert.equal(b.shape, shape);
    assert.ok(b.parts.length > 0);
    assert.ok(b.nonColourCue.length > 0);
    assert.ok(SHAPES.includes(shape));
  });
}

test('the eight shapes of Requirement 2.2 are pairwise different, in id and in drawing', () => {
  const eight = ['prompt', 'read', 'command', 'test pass', 'test fail', 'edit applied', 'edit cancelled', 'stop'];
  const beats = rows.filter((r) => eight.includes(r[0])).map((r) => beatFor(r[1]));
  assert.equal(beats.length, 8);
  for (let i = 0; i < beats.length; i++) {
    for (let j = i + 1; j < beats.length; j++) {
      assert.notEqual(beats[i].shape, beats[j].shape);
      assert.notDeepEqual(beats[i].parts, beats[j].parts);
    }
  }
});

test('all shape drawings in the table are pairwise different', () => {
  const beats = rows.map((r) => beatFor(r[1]));
  const drawings = new Set(beats.map((b) => JSON.stringify(b.parts)));
  assert.equal(drawings.size, rows.length);
});

test('unavailable exit code draws a gapped spike: two separate line segments', () => {
  const b = beatFor(step('test_run'));
  const paths = b.parts.filter((p) => p.type === 'path');
  assert.equal(paths.length, 2);
  assert.notEqual(paths[0].d, paths[1].d);
});

test('only the edit-cancelled shape and the other rows are unfilled/filled as the table says', () => {
  assert.ok(beatFor(step('edit', { applied: true })).parts.some((p) => p.fill === 'solid'));
  assert.ok(beatFor(step('edit', { applied: false })).parts.every((p) => p.fill !== 'solid'));
  assert.ok(beatFor(step('session_start')).parts.every((p) => p.fill !== 'solid'));
});

test('accessible names state step number, type and outcome', () => {
  assert.equal(beatFor(step('test_run', { n: 3, exit_code: 1 })).accessibleName, 'Step 3, test run, failed, exit code 1');
  assert.equal(beatFor(step('test_run', { n: 4, exit_code: 0 })).accessibleName, 'Step 4, test run, passed, exit code 0');
  assert.equal(beatFor(step('test_run', { n: 5 })).accessibleName, 'Step 5, test run, exit code unavailable');
  assert.equal(beatFor(step('edit', { n: 2, applied: true })).accessibleName, 'Step 2, edit, applied');
  assert.equal(beatFor(step('edit', { n: 2, applied: false })).accessibleName, 'Step 2, edit, not applied');
  assert.equal(beatFor(step('command', { n: 6, unpaired: 'pre' })).accessibleName, 'Step 6, command, no result recorded');
  assert.equal(beatFor(step('read', { n: 7, unpaired: 'post' })).accessibleName, 'Step 7, read, no start recorded');
  assert.equal(beatFor(step('session_start', { n: 1 })).accessibleName, 'Step 1, session start');
  assert.equal(beatFor(step('other', { n: 9 })).accessibleName, 'Step 9, other');
  assert.equal(beatFor(step('command', { n: 8, exit_code: 2 })).accessibleName, 'Step 8, command, exit code 2');
});

test('a command with exit code 0 or no exit code stays "command"; unpaired wins over the exit code', () => {
  assert.equal(beatFor(step('command', { exit_code: 0 })).shape, 'command');
  assert.equal(beatFor(step('command')).shape, 'command');
  assert.equal(beatFor(step('command', { exit_code: 1, unpaired: 'post' })).shape, 'unpaired-post');
});

test('guard has the label "guard", no outcome and the name "Step 9, guard"', () => {
  const b = beatFor(step('guard', { n: 9 }));
  assert.equal(b.label, 'guard');
  assert.equal(b.outcome, '');
  assert.equal(b.accessibleName, 'Step 9, guard');
});

test('beatFor returns the waveform from ecg.js, plus tag and glyph', () => {
  const b = beatFor(step('test_run', { exit_code: 1 }));
  assert.equal(b.wave, waveFor('test-fail'));
  assert.equal(b.nonColourCue, waveFor('test-fail').cue);
  const cases = [
    [step('prompt'), 'PROMPT', ''],
    [step('session_start'), 'START', ''],
    [step('session_end'), 'END', ''],
    [step('read'), 'READ', ''],
    [step('command', { exit_code: 1 }), 'CMD', ''],
    [step('test_run', { exit_code: 0 }), 'TEST', '✓'],
    [step('test_run', { exit_code: 3 }), 'TEST', '✗'],
    [step('test_run'), 'TEST', '?'],
    [step('edit', { applied: true }), 'EDIT', ''],
    [step('stop'), 'STOP', ''],
    [step('guard'), 'GUARD', ''],
    [step('other'), 'OTHER', ''],
  ];
  for (const [s, tag, glyph] of cases) {
    const r = beatFor(s);
    assert.equal(r.tag, tag, s.kind);
    assert.equal(r.glyph, glyph, s.kind);
  }
});

test('exit code falls back from post to pre', () => {
  const s = step('test_run', { exit_code: null });
  s.pre.exit_code = 0;
  assert.equal(beatFor(s).shape, 'test-pass');
});

test('tail: pulse for UNVERIFIED, flat otherwise, with the Requirement 2.11 text', () => {
  const u = tailFor('UNVERIFIED');
  assert.equal(u.kind, 'pulse');
  assert.equal(u.text, 'The heart is still beating: the session ended with unproven changes.');
  for (const l of ['VERIFIED', 'NO_CHANGES']) {
    const t = tailFor(l);
    assert.equal(t.kind, 'flat');
    assert.equal(t.text, 'The heart is at rest.');
  }
  const unknown = tailFor('SOMETHING_NEW');
  assert.equal(unknown.kind, 'flat');
  assert.equal(unknown.text, '');
});

test('trace label gives the step count and the verdict label', () => {
  assert.equal(traceLabel(8, 'VERIFIED'), 'Heartbeat trace: 8 steps, verdict VERIFIED');
  assert.equal(traceLabel(1, 'UNVERIFIED'), 'Heartbeat trace: 1 step, verdict UNVERIFIED');
});

// Property 4 of the heartbeat-viewer spec, updated for viewer-design: a command with a
// non-zero exit code now has its own shape `command-fail`, and the `guard` kind exists.
// Property 6 of viewer-design adds `wave`, `tag` and `glyph` to what must be pure.
test('Property 6: beat shape, wave, tag and glyph are a pure function of kind and outcome', () => {
  const kinds = ['test_run', 'command', 'edit', 'read', 'prompt', 'session_start', 'stop', 'guard', 'session_end', 'other'];
  const tools = new Set(['test_run', 'command', 'edit', 'read', 'other']);
  const seen = new Map();
  for (let seed = 1; seed <= 300; seed++) {
    const rng = mulberry32(seed);
    const kind = pick(rng, kinds);
    const unpaired = tools.has(kind) ? pick(rng, [null, null, 'pre', 'post']) : null;
    const exit_code = pick(rng, [null, 0, 1, 2, 127]);
    const applied = pick(rng, [true, false]);
    const a = step(kind, { exit_code, applied, unpaired, n: int(rng, 1, 50), command: 'a' });
    const b = step(kind, { exit_code, applied, unpaired, n: int(rng, 1, 50), command: 'b' });
    b.seqs = [99, 100];
    b.permissions = [7];
    const msg = `seed ${seed}`;
    assert.equal(beatFor(a).shape, beatFor(b).shape, msg);
    assert.deepEqual(beatFor(a).parts, beatFor(b).parts, msg);
    assert.equal(beatFor(a).wave, beatFor(b).wave, msg);
    assert.equal(beatFor(a).tag, beatFor(b).tag, msg);
    assert.equal(beatFor(a).glyph, beatFor(b).glyph, msg);

    // Independent expectation of the table.
    let want;
    if (unpaired === 'pre') want = 'unpaired-pre';
    else if (unpaired === 'post') want = 'unpaired-post';
    else if (kind === 'test_run') want = exit_code === null ? 'test-unknown' : exit_code === 0 ? 'test-pass' : 'test-fail';
    else if (kind === 'edit') want = applied ? 'edit-applied' : 'edit-cancelled';
    else if (kind === 'command') want = exit_code !== null && exit_code !== 0 ? 'command-fail' : 'command';
    else want = kind.replace('_', '-');
    assert.equal(beatFor(a).shape, want, msg);
    seen.set(want, true);
  }
  assert.ok(seen.size >= 14, 'generator should reach most shapes');
});
