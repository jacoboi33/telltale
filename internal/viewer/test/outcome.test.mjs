import test from 'node:test';
import assert from 'node:assert/strict';
import { testOutcome, isMaskedFailure, isCommandChange, isEditChange, isChange, isEditStop, changedFiles, changeCount } from '../js/outcome.js';
import { fixture, sessionOf, rawSample } from './fixtures.mjs';

const ev = (over) => ({ seq: 1, hook_event_name: 'PostToolUse', exit_code: null, applied: false, ...over });
const step = (kind, parts = {}, extra = {}) => ({ kind, stepNumber: 1, seqs: [1], pre: parts.pre ?? null, post: parts.post ?? null, event: parts.event ?? null, unpaired: null, ...extra });
const pre = (over) => ev({ hook_event_name: 'PreToolUse', ...over });

test('testOutcome reads test_outcome of a test run', () => {
  assert.equal(testOutcome(step('test_run', { post: ev({ test_outcome: 'passed' }) })), 'passed');
  assert.equal(testOutcome(step('test_run', { post: ev({ test_outcome: 'failed' }) })), 'failed');
  assert.equal(testOutcome(step('test_run', { post: ev({ test_outcome: null }) })), null);
});

test('a missing member, an unknown string and a non-test step have no outcome', () => {
  assert.equal(testOutcome(step('test_run', { post: ev({}) })), null);
  assert.equal(testOutcome(step('test_run', { post: ev({ test_outcome: 'maybe' }) })), null);
  assert.equal(testOutcome(step('test_run', { post: ev({ test_outcome: true }) })), null);
  assert.equal(testOutcome(step('command', { post: ev({ test_outcome: 'passed' }) })), null);
  assert.equal(testOutcome(step('test_run', { pre: pre({}) }, { unpaired: 'pre' })), null);
});

test('the exit code is never a fallback for the outcome', () => {
  assert.equal(testOutcome(step('test_run', { post: ev({ exit_code: 0 }) })), null);
  assert.equal(testOutcome(step('test_run', { post: ev({ exit_code: 1 }) })), null);
});

test('isMaskedFailure: failed with exit code 0 only', () => {
  assert.equal(isMaskedFailure(step('test_run', { post: ev({ test_outcome: 'failed', exit_code: 0 }) })), true);
  assert.equal(isMaskedFailure(step('test_run', { post: ev({ test_outcome: 'failed', exit_code: 1 }) })), false);
  assert.equal(isMaskedFailure(step('test_run', { post: ev({ test_outcome: 'failed', exit_code: null }) })), false);
  assert.equal(isMaskedFailure(step('test_run', { post: ev({ test_outcome: 'passed', exit_code: 0 }) })), false);
  assert.equal(isMaskedFailure(step('test_run', { post: ev({ test_outcome: null, exit_code: 0 }) })), false);
});

test('isCommandChange: command or test run whose post event has counts_as_change true', () => {
  assert.equal(isCommandChange(step('command', { post: ev({ counts_as_change: true }) })), true);
  assert.equal(isCommandChange(step('test_run', { post: ev({ counts_as_change: true }) })), true);
  assert.equal(isCommandChange(step('command', { post: ev({ counts_as_change: false }) })), false);
  assert.equal(isCommandChange(step('command', { post: ev({}) })), false);
  assert.equal(isCommandChange(step('command', { post: ev({ counts_as_change: 'yes' }) })), false);
  assert.equal(isCommandChange(step('edit', { post: ev({ counts_as_change: true }) })), false);
  assert.equal(isCommandChange(step('read', { post: ev({ counts_as_change: true }) })), false);
});

test('a command change is read from the post event only', () => {
  const onlyPre = step('command', { pre: pre({ counts_as_change: true }) }, { unpaired: 'pre' });
  assert.equal(isCommandChange(onlyPre), false);
  const paired = step('command', { pre: pre({ counts_as_change: true }), post: ev({ counts_as_change: false }) });
  assert.equal(isCommandChange(paired), false);
  const unpairedPost = step('command', { post: ev({ counts_as_change: true }) }, { unpaired: 'post' });
  assert.equal(isCommandChange(unpairedPost), true);
});

test('isEditChange, isChange and isEditStop', () => {
  const applied = step('edit', { post: ev({ applied: true }) });
  const cancelled = step('edit', { post: ev({ applied: false }) });
  const cmd = step('command', { post: ev({ counts_as_change: true }) });
  const plain = step('command', { post: ev({}) });
  assert.deepEqual([applied, cancelled, cmd, plain].map(isEditChange), [true, false, false, false]);
  assert.deepEqual([applied, cancelled, cmd, plain].map(isChange), [true, false, true, false]);
  assert.deepEqual([applied, cancelled, cmd, plain].map(isEditStop), [true, true, true, false], 'a cancelled edit still stops "Next edit"');
});

test('changedFiles: the strings of the post event array, else null', () => {
  assert.deepEqual(changedFiles(step('command', { post: ev({ changed_files: ['a.go', 'b/c.go'] }) })), ['a.go', 'b/c.go']);
  assert.deepEqual(changedFiles(step('command', { post: ev({ changed_files: ['a.go', 3, null] }) })), ['a.go']);
  assert.equal(changedFiles(step('command', { post: ev({ changed_files: null }) })), null);
  assert.equal(changedFiles(step('command', { post: ev({}) })), null);
  assert.equal(changedFiles(step('command', { post: ev({ changed_files: 'a.go' }) })), null);
  assert.equal(changedFiles(step('command', { pre: pre({ changed_files: ['a'] }) }, { unpaired: 'pre' })), null);
});

test('changeCount words', () => {
  assert.equal(changeCount(['a']), 'changed 1 file');
  assert.equal(changeCount(['a', 'b']), 'changed 2 files');
  assert.equal(changeCount(null), 'changed files unavailable');
  assert.equal(changeCount([]), 'changed files unavailable');
});

test('fixtures: change-by-command has a failing test and a passing command change', () => {
  const s = sessionOf(fixture('change-by-command'));
  assert.deepEqual(s.steps.map((st) => st.kind), ['prompt', 'session_start', 'test_run', 'test_run', 'stop', 'session_end']);
  assert.deepEqual(s.steps.map(testOutcome), [null, null, 'failed', 'passed', null, null]);
  assert.deepEqual(s.steps.map(isCommandChange), [false, false, false, true, false, false]);
  assert.deepEqual(changedFiles(s.steps[3]), ['mathx/median.go']);
});

test('fixtures: masked-failure and tracking-limited cover the other cases', () => {
  const m = sessionOf(fixture('masked-failure'));
  assert.deepEqual(m.steps.map((st) => st.kind), ['prompt', 'session_start', 'command', 'test_run', 'test_run', 'stop', 'session_end']);
  assert.equal(isMaskedFailure(m.steps[3]), true);
  assert.equal(testOutcome(m.steps[4]), null);
  assert.deepEqual(changedFiles(m.steps[2]), ['mathx/median.go', 'mathx/sum.go']);
  const t = sessionOf(fixture('tracking-limited'));
  assert.equal(isCommandChange(t.steps[2]), true);
  assert.equal(changedFiles(t.steps[2]), null);
  assert.deepEqual(t.export.verdict.findings.map((f) => [f.rule_id, f.severity]), [['TEST_ORDER_UNKNOWN', 'error'], ['CHANGE_TRACKING_LIMITED', 'note']]);
});

test('the bundled sample has none of the new members and reads as unknown outcomes', () => {
  const s = sessionOf(rawSample());
  const tests = s.steps.filter((st) => st.kind === 'test_run');
  assert.equal(tests.length, 2);
  assert.ok(tests.every((st) => testOutcome(st) === null));
  assert.ok(s.steps.every((st) => !isCommandChange(st)));
});
