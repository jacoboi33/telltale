import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { detailModel, parseOutput, UNAVAILABLE, MASKED_FAILURE, GUARD_NOTE } from '../js/detail.js';
import { titleFor } from '../js/rows.js';
import { fixture, sessionOf } from './fixtures.mjs';
import { mulberry32, int, pick } from './rng.mjs';
import { foldSteps } from '../js/steps.js';

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/legacy-median-fix.export.json', import.meta.url)), 'utf8'));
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

test('parseOutput unwraps Kiro\'s "Output: ... Exit Code: N" wrapper', () => {
  assert.deepEqual(parseOutput('Output:\nok  \tpkg\t0.1s\n\n\nExit Code: 0'), { output: 'ok  \tpkg\t0.1s', exitCode: 0, wrapped: true });
  assert.deepEqual(parseOutput('Output:\n--- FAIL\nFAIL\n\nExit Code: 1'), { output: '--- FAIL\nFAIL', exitCode: 1, wrapped: true });
  assert.deepEqual(parseOutput('Output:\n\n\nExit Code: 0'), { output: '', exitCode: 0, wrapped: true });
  assert.deepEqual(parseOutput('Output:\nx\n\nExit Code: -1\n'), { output: 'x', exitCode: -1, wrapped: true });
});

test('parseOutput leaves text without the wrapper as it is', () => {
  for (const t of ['ls output with no wrapper', 'Output: inline\n\nExit Code: 0', 'Output:\nx\nExit Code: 0', 'Output:\nx\n\nExit Code: zero', '']) {
    assert.deepEqual(parseOutput(t), { output: t, exitCode: null, wrapped: false }, JSON.stringify(t));
  }
  assert.deepEqual(parseOutput(null), { output: null, exitCode: null, wrapped: false });
});

// Feature: viewer-design, Property 17: Output unwrapping loses nothing
test('Property 17: output unwrapping gives back the output and the exit code (seeded)', () => {
  const parts = ['ok', 'FAIL', '\t', ' ', 'Exit Code: 3', 'Output:', '<b>x</b>', '\n', 'é'];
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const t = Array.from({ length: int(rng, 0, 12) }, () => pick(rng, parts)).join('');
    const n = int(rng, -2, 255);
    const r = parseOutput(`Output:\n${t}\n\nExit Code: ${n}`);
    assert.equal(r.wrapped, true, `seed ${seed}`);
    assert.equal(r.exitCode, n, `seed ${seed}`);
    assert.equal(r.output, t.replace(/\n+$/, ''), `seed ${seed}`);
  }
});

const fx = (name) => sessionOf(fixture(name));

test('detailModel: command output without the wrapper, and the raw string kept for Record details', () => {
  const s = fx('change-by-command');
  const m = detailModel(s.steps[2], s.export.events);
  assert.equal(m.output.text, '--- FAIL: TestMedian (0.00s)\nFAIL\nFAIL\texample.com/toy/mathx\t0.004s\nFAIL');
  assert.equal(m.output.wrapped, true);
  assert.ok(m.raw.some((r) => r.toolResponse === s.steps[2].post.tool_response), 'the whole tool_response is under Record details');
  assert.ok(!m.output.text.includes('Exit Code'));
});

test('detailModel: a read keeps its response as it is; a command without the wrapper too', () => {
  const read = detailModel(bySeq(7), sample.events);
  assert.equal(read.output, null, 'read output is shown from tool_response as recorded');
  const s = fx('sanitized');
  const m = detailModel(s.steps[2], s.export.events);
  assert.equal(m.output.text, 'ls output with no wrapper');
  assert.equal(m.output.wrapped, false);
});

test('detailModel: masked failure, changed files and the change chip', () => {
  const m = fx('masked-failure');
  const masked = detailModel(m.steps[3], m.export.events);
  assert.equal(masked.maskedFailure, MASKED_FAILURE);
  assert.equal(MASKED_FAILURE, "The command's exit code was 0, but its output shows the tests failed.");
  assert.equal(masked.changedFiles, null);
  const change = detailModel(m.steps[2], m.export.events);
  assert.equal(change.maskedFailure, null);
  assert.deepEqual(change.changedFiles, { files: ['mathx/median.go', 'mathx/sum.go'] });
  const limited = fx('tracking-limited');
  assert.deepEqual(detailModel(limited.steps[2], limited.export.events).changedFiles, { files: null });
  assert.equal(detailModel(bySeq(5), sample.events).changedFiles, null, 'not a change: no list at all');
});

test('guard: the title says Tell-Tale spoke, and the note explains the hook', () => {
  const s = fx('sanitized');
  const guard = s.steps.find((st) => st.kind === 'guard');
  assert.equal(titleFor(guard, s.export.session.cwd), 'Step 4 · Guard · Tell-Tale spoke');
  assert.equal(detailModel(guard, s.export.events).guardNote, GUARD_NOTE);
  assert.equal(GUARD_NOTE, 'Kiro runs this hook when the agent tries to finish. Tell-Tale exits 1 with this message, and Kiro hands it to the agent.');
  assert.equal(detailModel(bySeq(5), sample.events).guardNote, null);
});

// ---- Long commands and outputs (viewer-design task 27) ----
import { commandModel, COMMAND_LINES } from '../js/detail.js';
import { prop, rule } from './cssrules.mjs';

test('commandModel counts lines and says when the block is cut', () => {
  assert.deepEqual(commandModel('go test ./...'), { lines: 1, cut: false });
  const ten = Array.from({ length: COMMAND_LINES }, (_, i) => `line ${i}`).join('\n');
  assert.deepEqual(commandModel(ten), { lines: COMMAND_LINES, cut: false });
  assert.deepEqual(commandModel(ten + '\nmore'), { lines: COMMAND_LINES + 1, cut: true });
  assert.deepEqual(commandModel('a\nb\n'), { lines: 2, cut: false }, 'a closing newline is not a line');
  assert.deepEqual(commandModel(''), { lines: 0, cut: false });
  assert.deepEqual(commandModel(null), { lines: 0, cut: false });
});

test('a command step carries its command block, and only a test run opens its output at the end', () => {
  const script = "python3 - <<'EOF'\n" + 'print(1)\n'.repeat(30) + 'EOF';
  const run = (kind) => post(ev(1, { kind, command: script, tool_response: 'Output:\nok\n\nExit Code: 0', exit_code: 0 }));
  const t = model(run('test_run'));
  assert.deepEqual(t.commandBlock, { lines: 32, cut: true });
  assert.equal(t.output.opensAtEnd, true);
  const c = model(run('command'));
  assert.equal(c.output.opensAtEnd, false);
  assert.equal(model(post(ev(1, { kind: 'edit', path: 'a.go', applied: true }))).commandBlock, null);
});

test('a long test output is cut at its start, so the result stays in view', () => {
  const body = Array.from({ length: 6000 }, (_, i) => `line ${i}`).join('\n') + '\n--- FAIL: TestLast';
  const t = model(post(ev(1, { kind: 'test_run', command: 'go test ./...', tool_response: `Output:\n${body}\n\nExit Code: 1`, exit_code: 1 })));
  assert.equal(t.output.opensAtEnd, true);
  assert.equal(t.output.tail.truncated, true);
  assert.match(t.output.tail.shown, /--- FAIL: TestLast$/);
  assert.equal(t.output.tail.head + t.output.tail.shown, body);
  const c = model(post(ev(1, { kind: 'command', command: 'cat big', tool_response: `Output:\n${body}\n\nExit Code: 0`, exit_code: 0 })));
  assert.equal(c.output.tail, null, 'a plain command still shows its start');
});

test('the title is 18 px on at most two lines; the command, output and quotation have height limits', () => {
  assert.equal(prop('.detail-title', 'font-size'), '18px');
  assert.equal(prop('.detail-title', '-webkit-line-clamp'), '2');
  assert.match(prop('.command-text', 'white-space'), /^pre$/);
  assert.match(prop('.command-text', 'overflow'), /auto/);
  assert.equal(prop('.command-text', 'max-height'), '220px');
  assert.equal(prop('.command-block--all .command-text', 'max-height'), 'none');
  assert.equal(prop('.terminal-body', 'max-height'), '420px');
  assert.match(prop('.terminal-body', 'overflow'), /auto/);
  assert.equal(prop('.quote', 'max-height'), '420px');
  assert.match(prop('.quote', 'overflow'), /auto/);
  assert.match(rule('.quote'), /white-space:\s*pre-wrap/, 'a prompt keeps its line breaks');
});

test('the detail panel scrolls back to its top when another step is selected', () => {
  const src = readFileSync(fileURLToPath(new URL('../js/detail.js', import.meta.url)), 'utf8');
  assert.match(src, /root\.scrollTop\s*=\s*0/);
});

test('detail.js takes header and hunk rows from parseDiff and does not detect them again', () => {
  const src = readFileSync(new URL('../js/detail.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /startsWith\('@@'\)/);
  assert.doesNotMatch(src, /startsWith\('--- '\)/);
});
