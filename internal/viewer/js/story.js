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

const LABELS_GUARD = ['1 The change', '2 Tell-Tale speaks', '3 The tests run'];
const NEXT_GUARD = ['the change', 'Tell-Tale speaks', 'the tests run'];

/**
 * The story of a session in which the stop guard spoke (`verdict.guard`, step numbers from the
 * recorder): the change, the guard, and the test run that followed it. `{ indexes, answered, labels, nexts }`
 * with two parts when no test run followed (a third when one did, and `answered` only when it passed), or null when the member is missing or does not point at
 * steps of this session (an older export, or a malformed one).
 */
export function guardPlan(session) {
  const g = session?.export?.verdict?.guard;
  if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
  const steps = Array.isArray(session.steps) ? session.steps : [];
  const at = (n) => (Number.isInteger(n) ? steps.findIndex((s) => s.stepNumber === n) : -1);
  const change = at(g.change_step);
  const speaks = at(g.spoke_at_step);
  if (change === -1 || speaks === -1) return null;
  const answered = g.answered_by_step === null || g.answered_by_step === undefined ? null : at(g.answered_by_step);
  if (answered === -1) return null;
  // The test run that followed the guard is the third part even when it did not answer it
  // (it failed): `answered` says whether it did, so only an answered guard is "caught".
  const tested = Number.isInteger(g.tested_by_step) ? at(g.tested_by_step) : -1;
  const third = answered !== null ? answered : tested;
  const indexes = third === -1 ? [change, speaks] : [change, speaks, third];
  return { indexes, answered: answered !== null, labels: LABELS_GUARD.slice(0, indexes.length), nexts: NEXT_GUARD.slice(0, indexes.length) };
}

/**
 * The "Next: ..." link that follows the guard story from the selected step: `{ label, index }`,
 * null at its last part, and undefined when the session has no guard story or the selection is
 * not one of its parts (the other links apply there).
 */
export function guardNextLink(session, selection) {
  const plan = guardPlan(session);
  const at = plan === null ? -1 : plan.indexes.indexOf(selection);
  if (at === -1) return undefined;
  if (at === plan.indexes.length - 1) return null;
  return { label: `Next: ${plan.nexts[at + 1]}`, index: plan.indexes[at + 1] };
}

/**
 * The story of a session: `{ indexes, labels }` or null. A session in which the guard spoke
 * tells the guard story. Otherwise only a VERIFIED session has one:
 * The first failing test that has a change after it starts the story. When that change is also
 * a passing test run the story has two parts, else three (a later passing test closes it).
 * With no such failing test, the first change that is also a passing test run is a one-part story.
 */
export function storyPlan(session) {
  const guarded = guardPlan(session);
  if (guarded !== null) return guarded;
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
 * (UNVERIFIED: the first step of the first finding's evidence) or 'guard' (the guard spoke).
 */
export function storyStart(session) {
  const label = session?.export?.verdict?.verdict;
  const guarded = guardPlan(session);
  if (guarded !== null) return { form: 'guard', index: guarded.indexes[0] };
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
 * first step of the story, else the last change; otherwise the first step. When the guard spoke,
 * its step, whatever the verdict. Null with no steps.
 */
export function initialSelection(session) {
  const steps = session?.steps ?? [];
  if (steps.length === 0) return null;
  const guarded = guardPlan(session);
  if (guarded !== null) return guarded.indexes[1];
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
