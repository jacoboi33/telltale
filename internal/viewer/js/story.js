// Pure: the "story" path through a session (Requirement 5). No DOM, no I/O.
// A failing test run is a test_run step whose exit code is present and not 0;
// an unknown exit code is never treated as a failure.
import { field } from './steps.js';
import { findingTarget } from './verdict.js';

const exitCode = (step) => field(step, 'exit_code');
const isFailingTest = (step) => step.kind === 'test_run' && exitCode(step) !== null && exitCode(step) !== 0;
const isPassingTest = (step) => step.kind === 'test_run' && exitCode(step) === 0;
const isAppliedEdit = (step) => step.kind === 'edit' && field(step, 'applied') === true;

function firstAfter(steps, from, test) {
  for (let i = from + 1; i < steps.length; i++) if (test(steps[i])) return i;
  return null;
}

/** Index of the first applied edit after a selected failing test run, else null. */
export function nextEditLink(steps, selection) {
  if (selection === null || !steps[selection] || !isFailingTest(steps[selection])) return null;
  return firstAfter(steps, selection, isAppliedEdit);
}

/** Index of the first test run after a selected applied edit, else null. */
export function nextRerunLink(steps, selection) {
  if (selection === null || !steps[selection] || !isAppliedEdit(steps[selection])) return null;
  return firstAfter(steps, selection, (s) => s.kind === 'test_run');
}

/**
 * Where "Follow the story" starts, or null when the control is hidden.
 * `form` is 'failing' (VERIFIED: failing test, applied edit, passing test) or
 * 'finding' (UNVERIFIED: the first step of the first finding's evidence).
 */
export function storyStart(session) {
  const label = session?.export?.verdict?.verdict;
  if (label === 'VERIFIED') {
    const { steps } = session;
    for (let i = 0; i < steps.length; i++) {
      if (!isFailingTest(steps[i])) continue;
      const edit = firstAfter(steps, i, isAppliedEdit);
      if (edit !== null && firstAfter(steps, edit, isPassingTest) !== null) return { form: 'failing', index: i };
    }
    return null;
  }
  if (label === 'UNVERIFIED') {
    const index = findingTarget(session, 0);
    return index === null ? null : { form: 'finding', index };
  }
  return null;
}

/**
 * The three Steps of the stepper `[failing, edit, rerun]` (strictly increasing indexes),
 * or null when the session has no failing-test story.
 */
export function storySteps(session) {
  const start = storyStart(session);
  if (!start || start.form !== 'failing') return null;
  const { steps } = session;
  const edit = nextEditLink(steps, start.index);
  if (edit === null) return null;
  const rerun = firstAfter(steps, edit, isPassingTest);
  return rerun === null ? null : [start.index, edit, rerun];
}

const STEPPER_LABELS = ['1 The failing test', '2 The edit', '3 The passing rerun'];

/**
 * The stepper parts `[{ label, index, current }]`, `current` for the part whose step is
 * selected, or null when there is no stepper.
 */
export function stepperModel(session, selection) {
  const indexes = storySteps(session);
  if (indexes === null) return null;
  return indexes.map((index, i) => ({ label: STEPPER_LABELS[i], index, current: index === selection }));
}
