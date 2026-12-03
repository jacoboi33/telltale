// Pure: the "story" path through a session (Requirement 5). No DOM, no I/O.
import { testOutcome, isChange } from './outcome.js';
import { findingTarget } from './verdict.js';

// A failing test run is a test run whose recorded outcome is `failed`; a passing one has
// the outcome `passed`. An unknown outcome is neither, and the exit code is not consulted.
const isFailingTest = (step) => testOutcome(step) === 'failed';
const isPassingTest = (step) => testOutcome(step) === 'passed';

function firstAfter(steps, from, test) {
  for (let i = from + 1; i < steps.length; i++) if (test(steps[i])) return i;
  return null;
}

/** Index of the first change (applied edit or command change) after a selected failing test run, else null. */
export function nextEditLink(steps, selection) {
  if (selection === null || !steps[selection] || !isFailingTest(steps[selection])) return null;
  return firstAfter(steps, selection, isChange);
}

/**
 * Index of the first test run after a selected change, else null. A change that is itself a
 * test run is its own rerun and has no link.
 */
export function nextRerunLink(steps, selection) {
  if (selection === null || !steps[selection] || !isChange(steps[selection]) || steps[selection].kind === 'test_run') return null;
  return firstAfter(steps, selection, (s) => s.kind === 'test_run');
}

const LABELS_THREE = ['1 The failing test', '2 The edit', '3 The passing rerun'];
const LABELS_TWO = ['1 The failing test', '2 The fix and rerun'];
const LABELS_ONE = ['1 The fix and rerun'];

/**
 * The story of a VERIFIED session: `{ indexes, labels }` or null.
 * The first failing test that has a change after it starts the story. When that change is also
 * a passing test run the story has two parts, else three (a later passing test closes it).
 * With no such failing test, the first change that is also a passing test run is a one-part story.
 */
export function storyPlan(session) {
  if (session?.export?.verdict?.verdict !== 'VERIFIED') return null;
  const { steps } = session;
  const fixAndRerun = (step) => isChange(step) && isPassingTest(step);
  for (let i = 0; i < steps.length; i++) {
    if (!isFailingTest(steps[i])) continue;
    const change = firstAfter(steps, i, isChange);
    if (change === null) continue;
    if (fixAndRerun(steps[change])) return { indexes: [i, change], labels: LABELS_TWO };
    const rerun = firstAfter(steps, change, isPassingTest);
    if (rerun !== null) return { indexes: [i, change, rerun], labels: LABELS_THREE };
  }
  const only = steps.findIndex(fixAndRerun);
  return only === -1 ? null : { indexes: [only], labels: LABELS_ONE };
}

/**
 * Where the story starts, or null when there is none. `form` is 'failing' (VERIFIED: a
 * failing test starts it), 'fix' (VERIFIED: one change that also passes) or 'finding'
 * (UNVERIFIED: the first step of the first finding's evidence).
 */
export function storyStart(session) {
  const label = session?.export?.verdict?.verdict;
  if (label === 'VERIFIED') {
    const plan = storyPlan(session);
    if (plan === null) return null;
    return { form: plan.indexes.length === 1 ? 'fix' : 'failing', index: plan.indexes[0] };
  }
  if (label === 'UNVERIFIED') {
    const index = findingTarget(session, 0);
    return index === null ? null : { form: 'finding', index };
  }
  return null;
}

/** The step indexes of the stepper parts (one to three, strictly increasing), or null. */
export function storySteps(session) {
  return storyPlan(session)?.indexes ?? null;
}

/**
 * The stepper parts `[{ label, index, current }]`, `current` for the part whose step is
 * selected, or null when there is no stepper.
 */
export function stepperModel(session, selection) {
  const plan = storyPlan(session);
  if (plan === null) return null;
  return plan.indexes.map((index, i) => ({ label: plan.labels[i], index, current: index === selection }));
}

/**
 * The step to select when a session opens with nothing selected: for UNVERIFIED the first step
 * cited by the first error finding (else by the first finding with evidence); for VERIFIED the
 * first step of the story, else the last change; otherwise the first step. Null with no steps.
 */
export function initialSelection(session) {
  const steps = session?.steps ?? [];
  if (steps.length === 0) return null;
  const label = session.export?.verdict?.verdict;
  if (label === 'UNVERIFIED') {
    const findings = Array.isArray(session.export.verdict.findings) ? session.export.verdict.findings : [];
    const targets = findings.map((_, i) => findingTarget(session, i));
    const error = findings.findIndex((f, i) => f?.severity === 'error' && targets[i] !== null);
    if (error !== -1) return targets[error];
    return targets.find((t) => t !== null) ?? 0;
  }
  if (label === 'VERIFIED') {
    const plan = storyPlan(session);
    if (plan !== null) return plan.indexes[0];
    for (let i = steps.length - 1; i >= 0; i--) if (isChange(steps[i])) return i;
  }
  return 0;
}
