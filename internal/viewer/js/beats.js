// Pure: maps a Step to its Beat (shape id, waveform, tag, glyph, accessible name). No DOM.
// The drawing itself is the waveform in ecg.js; trace.js assembles the one ECG path.
import { field } from './steps.js';
import { waveFor, WAVES } from './ecg.js';

// Every shape id a Step can have; the two tail shapes of the waveform table are not Steps.
export const SHAPES = Object.keys(WAVES).filter((id) => !id.startsWith('tail-'));

const TAGS = {
  prompt: 'PROMPT',
  session_start: 'START',
  session_end: 'END',
  read: 'READ',
  command: 'CMD',
  test_run: 'TEST',
  edit: 'EDIT',
  stop: 'STOP',
  guard: 'GUARD',
};

function glyphOf(step, exitCode) {
  if (step.kind !== 'test_run') return '';
  return exitCode === null ? '?' : exitCode === 0 ? '✓' : '✗';
}

const KIND_LABEL = {
  test_run: 'test run',
  command: 'command',
  edit: 'edit',
  read: 'read',
  prompt: 'prompt',
  session_start: 'session start',
  stop: 'stop',
  guard: 'guard',
  session_end: 'session end',
  other: 'other',
};

function shapeOf(step, exitCode) {
  if (step.unpaired === 'pre') return 'unpaired-pre';
  if (step.unpaired === 'post') return 'unpaired-post';
  switch (step.kind) {
    case 'test_run':
      return exitCode === null ? 'test-unknown' : exitCode === 0 ? 'test-pass' : 'test-fail';
    case 'edit':
      return field(step, 'applied') === true ? 'edit-applied' : 'edit-cancelled';
    case 'command':
      return exitCode !== null && exitCode !== 0 ? 'command-fail' : 'command';
    case 'prompt':
    case 'read':
    case 'stop':
    case 'guard':
    case 'other':
      return step.kind;
    case 'session_start':
      return 'session-start';
    case 'session_end':
      return 'session-end';
    default:
      return 'other';
  }
}

function outcomeText(step, shape, exitCode) {
  if (step.unpaired === 'pre') return 'no result recorded';
  if (step.unpaired === 'post') return 'no start recorded';
  if (step.kind === 'test_run') {
    if (exitCode === null) return 'exit code unavailable';
    return `${exitCode === 0 ? 'passed' : 'failed'}, exit code ${exitCode}`;
  }
  if (step.kind === 'edit') return shape === 'edit-applied' ? 'applied' : 'not applied';
  if (step.kind === 'command' && exitCode !== null) return `exit code ${exitCode}`;
  return '';
}

/**
 * @returns {{ shape: string, label: string, outcome: string, accessibleName: string,
 *             nonColourCue: string, wave: object, tag: string, glyph: string }}
 */
export function beatFor(step) {
  const exitCode = field(step, 'exit_code');
  const shape = shapeOf(step, exitCode);
  const label = KIND_LABEL[step.kind] ?? 'other';
  const outcome = outcomeText(step, shape, exitCode);
  const accessibleName = ['Step ' + step.stepNumber, label, outcome].filter(Boolean).join(', ');
  return {
    shape,
    label,
    outcome,
    accessibleName,
    nonColourCue: waveFor(shape).cue,
    wave: waveFor(shape),
    tag: TAGS[step.kind] ?? 'OTHER',
    glyph: glyphOf(step, exitCode),
  };
}

/** The line after the last Beat: a pulse while UNVERIFIED, a flat line otherwise. */
export function tailFor(verdictLabel) {
  if (verdictLabel === 'UNVERIFIED') {
    return { kind: 'pulse', text: 'The heart is still beating: the session ended with unproven changes.' };
  }
  if (verdictLabel === 'VERIFIED' || verdictLabel === 'NO_CHANGES') {
    return { kind: 'flat', text: 'The heart is at rest.' };
  }
  // Unknown label: draw no pulse and claim nothing.
  return { kind: 'flat', text: '' };
}

export function traceLabel(stepCount, verdictLabel) {
  return `Heartbeat trace: ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}, verdict ${verdictLabel}`;
}
