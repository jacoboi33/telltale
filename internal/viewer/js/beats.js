// Pure: maps a Step to its Beat drawing (design.md, "Beat shapes"). No DOM.
// Coordinates are local to one beat: x 0..14 left to right, the baseline is y = 0 and
// peaks go up (negative y). trace.js draws `parts` inside a viewBox that fits them.
import { field } from './steps.js';

export const BEAT_VIEWBOX = { x: -4, y: -32, width: 22, height: 36 };

const path = (d, fill = 'none') => ({ type: 'path', d, fill });
const circle = (cx, cy, r, fill = 'solid') => ({ type: 'circle', cx, cy, r, fill });
const rect = (x, y, width, height, fill = 'solid') => ({ type: 'rect', x, y, width, height, fill });

const TABLE = {
  prompt: {
    cue: 'dot above a short line',
    parts: [path('M7,0 L7,-8'), circle(7, -12, 2.5)],
  },
  'session-start': {
    cue: 'outline-only diamond',
    parts: [path('M0,0 L6,-6 L12,0 L6,6 Z')],
  },
  read: {
    cue: 'flattest profile',
    parts: [path('M0,0 L4,-6 L10,-6 L14,0')],
  },
  command: {
    cue: 'medium height, smooth sides',
    parts: [path('M0,0 L6,-14 L12,0')],
  },
  'test-pass': {
    cue: 'tallest smooth spike',
    parts: [path('M0,0 L4,-28 L8,0')],
  },
  'test-fail': {
    cue: 'tall spike with zig-zag notches',
    parts: [path('M0,0 L3,-20 L5,-10 L7,-28 L9,-14 L11,0')],
  },
  'test-unknown': {
    cue: 'tall spike with a gap at the peak',
    parts: [path('M0,0 L3.5,-24.5'), path('M4.5,-24.5 L8,0')],
  },
  'edit-applied': {
    cue: 'solid filled chevron',
    parts: [path('M0,0 L6,-16 L12,0 Z', 'solid')],
  },
  'edit-cancelled': {
    cue: 'outline chevron with a slash',
    parts: [path('M0,0 L6,-16 L12,0 Z'), path('M2,-3 L10,-13')],
  },
  'unpaired-pre': {
    cue: 'stops in mid-air, no return to the baseline',
    parts: [path('M0,0 L4,-10 L8,-10')],
  },
  'unpaired-post': {
    cue: 'starts in mid-air, not on the baseline',
    parts: [path('M0,-10 L4,-10 L8,0')],
  },
  stop: {
    cue: 'square flag on a stem',
    parts: [path('M6,0 L6,-10'), rect(3, -16, 6, 6)],
  },
  'session-end': {
    cue: 'filled circle',
    parts: [circle(6, -3, 3)],
  },
  other: {
    cue: 'short flat dash',
    parts: [path('M4,0 L8,0')],
  },
};

export const SHAPES = Object.keys(TABLE);

const KIND_LABEL = {
  test_run: 'test run',
  command: 'command',
  edit: 'edit',
  read: 'read',
  prompt: 'prompt',
  session_start: 'session start',
  stop: 'stop',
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
    case 'prompt':
    case 'read':
    case 'command':
    case 'stop':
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
 *             nonColourCue: string, parts: object[] }}
 */
export function beatFor(step) {
  const exitCode = field(step, 'exit_code');
  const shape = shapeOf(step, exitCode);
  const label = KIND_LABEL[step.kind] ?? 'other';
  const outcome = outcomeText(step, shape, exitCode);
  const accessibleName = ['Step ' + step.stepNumber, label, outcome].filter(Boolean).join(', ');
  return { shape, label, outcome, accessibleName, nonColourCue: TABLE[shape].cue, parts: TABLE[shape].parts };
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
