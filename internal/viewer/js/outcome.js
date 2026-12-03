// Pure: reads the recorder's `test_outcome`, `counts_as_change` and `changed_files` members.
// An export made before the recorder wrote them has none of the three, so each reads as
// null, false and null. The exit code is never a fallback for the outcome. No DOM.
import { field } from './steps.js';

const COMMAND_KINDS = new Set(['command', 'test_run']);

/** `passed`, `failed` or null for a test run. Any other value, or no member, is null. */
export function testOutcome(step) {
  if (step.kind !== 'test_run') return null;
  const v = field(step, 'test_outcome');
  return v === 'passed' || v === 'failed' ? v : null;
}

/** A test run the recorder ruled failed although the command exited with 0. */
export function isMaskedFailure(step) {
  return testOutcome(step) === 'failed' && field(step, 'exit_code') === 0;
}

/**
 * A command or test run the recorder counted as a change to the code. Only the result
 * event proves it, so a command with just a PreToolUse is not a change.
 */
export function isCommandChange(step) {
  return COMMAND_KINDS.has(step.kind) && step.post?.counts_as_change === true;
}

/** An applied edit made with an edit tool. */
export function isEditChange(step) {
  return step.kind === 'edit' && field(step, 'applied') === true;
}

export function isChange(step) {
  return isEditChange(step) || isCommandChange(step);
}

/** Where "Next edit" stops: any edit (as before) or a command change. */
export function isEditStop(step) {
  return step.kind === 'edit' || isCommandChange(step);
}

/** The path strings of the result event's `changed_files`, or null when it is not an array. */
export function changedFiles(step) {
  const files = step.post?.changed_files;
  return Array.isArray(files) ? files.filter((f) => typeof f === 'string') : null;
}

/** `changed 1 file`, `changed N files`, or `changed files unavailable`. */
export function changeCount(files) {
  if (files === null || files === undefined || files.length === 0) return 'changed files unavailable';
  return `changed ${files.length} ${files.length === 1 ? 'file' : 'files'}`;
}

// The lines of a test run's output that say it failed, as the recorder reads them (internal/norm
// outcome.go): a line that starts with "not ok", "--- FAIL", "FAIL" (alone or followed by a tab or
// a space) or "panic:", or says " failed" ("2 failed, 3 passed"; "0 failed" is not a failure).
const FAILED_WORD = / failed/;
const ZERO_FAILED = /(?:^|\D)0 failed/;

function isFailureLine(raw) {
  const line = raw.replace(/^[ \t]+/, '').replace(/\r$/, '');
  return (
    line.startsWith('not ok') ||
    line.startsWith('--- FAIL') ||
    line === 'FAIL' ||
    line.startsWith('FAIL\t') ||
    line.startsWith('FAIL ') ||
    line.startsWith('panic:') ||
    (FAILED_WORD.test(line) && !ZERO_FAILED.test(line))
  );
}

/** The 0-based index of the first line of `text` that is a failure marker, or null. */
export function firstFailureLine(text) {
  if (typeof text !== 'string') return null;
  const found = text.split('\n').findIndex(isFailureLine);
  return found === -1 ? null : found;
}
