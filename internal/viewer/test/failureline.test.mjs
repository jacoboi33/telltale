// V8: a failed test run opens at its first failure marker, not at the end of the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { firstFailureLine } from '../js/outcome.js';
import { splitAtLine, focusWindow, TRUNCATE_AT } from '../js/format.js';
import { detailModel } from '../js/detail.js';

const lines = (...l) => l.join('\n');

test('firstFailureLine finds each marker the recorder reads', () => {
  const cases = [
    ['--- FAIL: TestMedian (0.00s)', 0],
    ['FAIL', 0],
    ['FAIL\tgithub.com/x/mathx\t0.004s', 0],
    ['FAIL github.com/x/mathx', 0],
    ['not ok 2 - median', 0],
    ['panic: runtime error: index out of range', 0],
    ['  --- FAIL: TestSub (0.00s)', 0],
    ['=== 2 failed, 3 passed in 0.12s', 0],
  ];
  for (const [text, want] of cases) assert.equal(firstFailureLine(text), want, text);
  assert.equal(firstFailureLine(lines('a', 'b', '--- FAIL: TestX', 'c')), 2);
});

test('the first marker wins, wherever the output goes on', () => {
  const out = lines('go test ./...', 'ok  \tpkg/a\t0.1s', '--- FAIL: TestFirst (0.00s)', 'FAIL', 'FAIL\tpkg/b', 'README.md', 'main.go');
  assert.equal(firstFailureLine(out), 2);
});

test('lines that merely contain the words are not markers', () => {
  for (const text of [
    'ok  \tpkg\t0.1s',
    'All tests passed',
    'the FAIL word in the middle of a line',
    'FAILURE is not FAIL',
    'notok',
    'panicking is not panic:',
    '5 passed, 0 failed',
    '',
  ]) assert.equal(firstFailureLine(text), null, JSON.stringify(text));
  assert.equal(firstFailureLine(null), null);
  assert.equal(firstFailureLine(undefined), null);
});

test('splitAtLine cuts the text into before, the line and after, and they join back', () => {
  const text = 'one\ntwo\nthree\nfour\n';
  for (let i = 0; i < 5; i++) {
    const p = splitAtLine(text, i);
    assert.equal(p.before + p.marked + p.after, text, `line ${i}`);
  }
  assert.deepEqual(splitAtLine(text, 1), { before: 'one\n', marked: 'two', after: '\nthree\nfour\n' });
  assert.deepEqual(splitAtLine('only', 0), { before: '', marked: 'only', after: '' });
  assert.deepEqual(splitAtLine('a\nb', 1), { before: 'a\n', marked: 'b', after: '' });
});

test('focusWindow keeps a short text whole', () => {
  const w = focusWindow('a\nb\nc', 1);
  assert.deepEqual(w, { before: 'a\n', marked: 'b', after: '\nc', truncated: false, length: 5 });
});

test('focusWindow of a long text shows a window around the line, with the line inside it', () => {
  const filler = 'x'.repeat(99) + '\n';
  const text = filler.repeat(500) + '--- FAIL: TestDeep\n' + filler.repeat(500);
  const w = focusWindow(text, 500, 2000);
  assert.equal(w.truncated, true);
  assert.equal(w.length, Array.from(text).length);
  assert.equal(Array.from(w.before + w.marked + w.after).length, 2000);
  assert.equal(w.marked, '--- FAIL: TestDeep');
  assert.ok(text.includes(w.before + w.marked + w.after), 'the window is a piece of the text');
  assert.ok(w.before.length > 0 && w.after.length > 0);
  assert.equal(w.to - w.from, 2000);
});

test('focusWindow near the start and the end stays inside the text', () => {
  const text = ['--- FAIL: first', ...Array.from({ length: 500 }, (_, i) => `line ${i}`)].join('\n');
  const head = focusWindow(text, 0, 1000);
  assert.equal(head.before, '');
  assert.equal(head.marked, '--- FAIL: first');
  assert.equal(head.from, 0);
  const tailText = [...Array.from({ length: 500 }, (_, i) => `line ${i}`), '--- FAIL: last'].join('\n');
  const tail = focusWindow(tailText, 500, 1000);
  assert.equal(tail.after, '');
  assert.equal(tail.marked, '--- FAIL: last');
  assert.equal(tail.to, Array.from(tailText).length);
});

// ---- the detail model ----
function ev(over) {
  return {
    seq: 1, arrived_at: '2026-01-01T00:00:01Z', hook_event_name: 'PostToolUse', kind: 'test_run', tool_name: 'execute_bash',
    tool_input: null, tool_response: null, applied: false, exit_code: 1, is_cached: false, diff: null, prompt: null,
    reason: null, path: null, command: 'go test ./... | head -30; cat main.go', payload: null, test_outcome: 'failed', ...over,
  };
}
const stepOf = (e) => ({ stepNumber: 1, kind: 'test_run', seqs: [e.seq], pre: null, post: e, event: null, unpaired: 'post', permissions: [], unmatchedPermissions: [] });
const response = (body, code = 1) => `Output:\n${body}\n\nExit Code: ${code}`;
const listing = Array.from({ length: 60 }, (_, i) => `file${i}.go`).join('\n');
const goFailure = lines('ok  \tpkg/a\t0.1s', '--- FAIL: TestMedian (0.00s)', '    median_test.go:12: got 3 want 2', 'FAIL', 'FAIL\tpkg/b\t0.2s', listing);

test('a failed run opens at its first failure line, which is marked', () => {
  const m = detailModel(stepOf(ev({ tool_response: response(goFailure) })), []);
  assert.equal(m.output.opensAtEnd, false);
  assert.equal(m.output.tail, null);
  assert.equal(m.output.failure.line, 2, 'the 1-based line number in the output');
  assert.equal(m.output.failure.view.marked, '--- FAIL: TestMedian (0.00s)');
  assert.equal(m.output.failure.view.before, 'ok  \tpkg/a\t0.1s\n');
  assert.equal(m.output.failure.view.truncated, false);
});

test('a passing run still opens at its end, and so does a failed run with no marker', () => {
  const passed = detailModel(stepOf(ev({ test_outcome: 'passed', exit_code: 0, tool_response: response('ok  \tpkg\t0.1s\n' + listing, 0) })), []);
  assert.equal(passed.output.opensAtEnd, true);
  assert.equal(passed.output.failure, null);
  assert.notEqual(passed.output.tail, null);
  const unmarked = detailModel(stepOf(ev({ tool_response: response('something went wrong\n' + listing) })), []);
  assert.equal(unmarked.output.opensAtEnd, true);
  assert.equal(unmarked.output.failure, null);
  const unknown = detailModel(stepOf(ev({ test_outcome: null, tool_response: response(goFailure) })), []);
  assert.equal(unknown.output.failure, null, 'only a run the recorder ruled failed is focused');
});

test('a masked failure (exit 0, ruled failed) is focused too', () => {
  const m = detailModel(stepOf(ev({ exit_code: 0, tool_response: response(goFailure, 0) })), []);
  assert.equal(m.output.failure.line, 2);
});

test('a very long failed output gives a window, not all of it', () => {
  const big = lines('x'.repeat(TRUNCATE_AT * 2), '--- FAIL: TestDeep', 'y'.repeat(TRUNCATE_AT * 2));
  const m = detailModel(stepOf(ev({ tool_response: response(big) })), []);
  assert.equal(m.output.failure.view.truncated, true);
  assert.equal(Array.from(m.output.failure.view.before + m.output.failure.view.marked + m.output.failure.view.after).length, TRUNCATE_AT);
  assert.equal(m.output.failure.view.marked, '--- FAIL: TestDeep');
});

test('a command that is not a test run is never focused', () => {
  const e = ev({ kind: 'command', tool_response: response(goFailure) });
  const m = detailModel({ ...stepOf(e), kind: 'command' }, []);
  assert.equal(m.output.failure, null);
  assert.equal(m.output.opensAtEnd, false);
});

// ---- the page ----
const detailSrc = readFileSync(new URL('../js/detail.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

test('the panel scrolls a failed output to the marked line and the line is lightly highlighted', () => {
  assert.match(detailSrc, /data-open-at-failure|openAtFailure/);
  assert.match(detailSrc, /querySelectorAll\('\[data-open-at-failure\]'\)/);
  assert.match(detailSrc, /h\('mark', 'failure-line'/);
  assert.match(css, /\.failure-line\s*\{[^}]*background:\s*rgba\(/);
  assert.match(css, /\.terminal-body\s*\{[^}]*position:\s*relative/);
});

test('the marked line is text, never markup', () => {
  assert.doesNotMatch(detailSrc, /innerHTML|insertAdjacentHTML/);
});
