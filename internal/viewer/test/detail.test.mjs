import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { detailModel, UNAVAILABLE } from '../js/detail.js';
import { foldSteps } from '../js/steps.js';

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/median-fix.export.json', import.meta.url)), 'utf8'));
const { steps } = foldSteps(sample.events, sample.pairings);
const bySeq = (seq) => steps.find((s) => s.seqs.includes(seq));
const model = (step, events = sample.events) => detailModel(step, events);
const get = (m, label) => m.fields.find((f) => f.label === label);

function ev(seq, o = {}) {
  const base = {
    seq, arrived_at: `2026-01-01T00:00:0${seq}Z`, hook_event_name: 'PostToolUse', kind: 'command', tool_name: null,
    tool_input: null, tool_response: null, applied: false, exit_code: null, is_cached: false, diff: null,
    prompt: null, reason: null, path: null, command: null, payload: null,
  };
  return { ...base, ...o };
}
function lone(e) {
  return { stepNumber: 1, kind: e.kind, seqs: [e.seq], pre: null, post: null, event: e, unpaired: null, permissions: [], unmatchedPermissions: [] };
}
function post(e) {
  return { ...lone(e), event: null, post: e, unpaired: 'post' };
}
function pre(e) {
  return { ...lone(e), event: null, pre: e, unpaired: 'pre' };
}

test('test run shows command, response and exit code from the sample', () => {
  const m = model(bySeq(5));
  assert.match(get(m, 'command').value, /go test/);
  assert.match(get(m, 'tool_response').value, /FAIL: TestMedian/);
  assert.equal(get(m, 'exit_code').value, '1');
  assert.equal(m.cached, null);
});

test('exit code 0 is shown as "0", not unavailable', () => {
  assert.equal(get(model(bySeq(13)), 'exit_code').value, '0');
});

test('cached test run carries the Go test cache label', () => {
  const m = model(post(ev(1, { kind: 'test_run', command: 'go test', exit_code: 0, is_cached: true })));
  assert.equal(m.cached, "from Go's test cache");
});

test('edit shows path, applied state and diff rows with symbols', () => {
  const m = model(bySeq(10));
  assert.equal(get(m, 'path').value, '/work/toy-go/mathx/median.go');
  assert.equal(get(m, 'applied').value, 'applied');
  assert.equal(m.diff.kind, 'rows');
  assert.deepEqual(m.diff.rows.filter((r) => r.type !== 'context').map((r) => r.symbol + r.text), [
    '-\t\treturn (s[mid] + s[mid+1]) / 2',
    '+\t\treturn (s[mid-1] + s[mid]) / 2',
  ]);
  assert.ok(m.diff.rows.every((r) => typeof r.symbol === 'string' && r.symbol.length === 1));
});

test('edit not applied reads "not applied"; diff null reads unavailable', () => {
  const m = model(post(ev(1, { kind: 'edit', path: '/p', applied: false })));
  assert.equal(get(m, 'applied').value, 'not applied');
  assert.deepEqual(m.diff, { kind: 'unavailable' });
});

test('null fields are the word unavailable as null value, never a guess', () => {
  const m = model(post(ev(1, { kind: 'command' })));
  assert.equal(get(m, 'command').value, null);
  assert.equal(get(m, 'tool_response').value, null);
  assert.equal(get(m, 'exit_code').value, null);
  assert.equal(UNAVAILABLE, 'unavailable');
});

test('prompt, session_end and read show their own fields', () => {
  assert.equal(get(model(lone(ev(1, { hook_event_name: 'UserPromptSubmit', kind: 'prompt', prompt: 'hi' }))), 'prompt').value, 'hi');
  assert.equal(get(model(lone(ev(1, { hook_event_name: 'SessionEnd', kind: 'session_end', reason: 'done' }))), 'reason').value, 'done');
  const r = model(post(ev(1, { kind: 'read', path: '/a', tool_response: 'body' })));
  assert.equal(get(r, 'path').value, '/a');
  assert.equal(get(r, 'tool_response').value, 'body');
});

test('field resolution falls back to the PreToolUse when the post value is null', () => {
  const a = ev(1, { hook_event_name: 'PreToolUse', kind: 'edit', path: '/from-pre' });
  const b = ev(2, { kind: 'edit', path: null, applied: true });
  const step = { ...lone(a), event: null, pre: a, post: b, seqs: [1, 2] };
  assert.equal(get(model(step), 'path').value, '/from-pre');
});

test('unpaired steps say what is missing', () => {
  assert.deepEqual(model(pre(ev(1, { hook_event_name: 'PreToolUse' }))).notes, ['no result recorded']);
  assert.deepEqual(model(post(ev(1))).notes, ['no start recorded']);
  assert.deepEqual(model(bySeq(5)).notes, []);
});

test('Step_Seqs and first and last arrived_at', () => {
  const m = model(bySeq(5));
  assert.deepEqual(m.seqs, bySeq(5).seqs);
  assert.equal(m.first.seq, bySeq(5).seqs[0]);
  assert.equal(m.last.seq, bySeq(5).seqs.at(-1));
  assert.ok(m.first.arrivedAt && m.last.arrivedAt);
});

test('owned and unmatched permissions list seq and arrived_at', () => {
  const p1 = ev(2, { hook_event_name: 'PermissionRequest', kind: 'permission' });
  const p2 = ev(3, { hook_event_name: 'PermissionRequest', kind: 'permission', arrived_at: null });
  const e = ev(1, { kind: 'command' });
  const step = { ...post(e), seqs: [1, 2, 3], permissions: [2], unmatchedPermissions: [3] };
  const m = model(step, [e, p1, p2]);
  assert.deepEqual(m.permissions.map((p) => p.seq), [2]);
  assert.ok(m.permissions[0].arrivedAt);
  assert.deepEqual(m.unmatchedPermissions.map((p) => p.seq), [3]);
  assert.equal(m.unmatchedPermissions[0].arrivedAt, null);
});

test('raw payload and tool_input are listed; null payload is null', () => {
  const m = model(bySeq(5));
  assert.ok(m.raw.length >= 1);
  const post5 = m.raw.find((r) => r.seq === 5);
  assert.equal(post5.payload, null);
  assert.match(post5.toolInput, /"command": "cd \/work\/toy-go && go test/);
});

test('tool_response over 20,000 characters is cut with the full length', () => {
  const big = 'x'.repeat(20005);
  const m = model(post(ev(1, { tool_response: big })));
  const r = get(m, 'tool_response');
  assert.equal(r.shown.length, 20000);
  assert.equal(r.rest.length, 5);
  assert.equal(r.length, 20005);
  const small = get(model(post(ev(1, { tool_response: 'abc' }))), 'tool_response');
  assert.equal(small.rest, '');
});

test('an empty diff string gives no rows', () => {
  const m = model(post(ev(1, { kind: 'edit', diff: '' })));
  assert.equal(m.diff.kind, 'rows');
  assert.deepEqual(m.diff.rows, []);
});

test('guard step shows its message', () => {
  const g = ev(1, { kind: 'guard', hook_event_name: 'TelltaleGuard', message: 'Run the tests.' });
  const m = model(lone(g), [g]);
  assert.equal(get(m, 'message').value, 'Run the tests.');
  const none = model(lone(ev(2, { kind: 'guard' })));
  assert.equal(get(none, 'message').value, null);
});

test('diff rows carry meta: hunk headers and file headers before the first hunk only', () => {
  const diff = '--- a/f.go\n+++ b/f.go\n@@ -1,3 +1,3 @@\n ctx\n--- inside\n+++ inside\n @@ looks like a header\n';
  const m = model(post(ev(1, { kind: 'edit', diff })));
  assert.deepEqual(m.diff.rows.map((r) => [r.type, r.meta]), [
    ['context', true],
    ['context', true],
    ['context', true],
    ['context', false],
    ['remove', false],
    ['add', false],
    ['context', false],
  ]);
  assert.ok(m.diff.rows.every((r) => typeof r.meta === 'boolean'));
});
