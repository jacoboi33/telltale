// Pure: the guided tour. The step list is built from the two bundled recordings the tour tells its
// story with, and a small state machine moves through it. No DOM, no fetch, no storage object of
// its own (js/tourflow.js and js/tourview.js do the doing). Every text is a plain sentence.
import { field, prepareSession } from './steps.js';
import { isEditChange, testOutcome } from './outcome.js';

export const CAUGHT_FILE = 'caught.export.json';
export const UNTESTED_FILE = 'untested.export.json';

/** The one localStorage key. Its value is 'finished' or 'dismissed'. */
export const TOUR_KEY = 'telltale-tour';
const ANSWERS = new Set(['finished', 'dismissed']);

/** The listed samples the tour uses, found by file name. */
export function tourSamples(samples) {
  const list = Array.isArray(samples) ? samples : [];
  return {
    caught: list.find((e) => e?.file === CAUGHT_FILE) ?? null,
    untested: list.find((e) => e?.file === UNTESTED_FILE) ?? null,
  };
}

/** True when at least one sample the tour uses can be loaded. */
export function canTour(samples) {
  const { caught, untested } = tourSamples(samples);
  return caught !== null || untested !== null;
}

/**
 * What the tour needs of a loaded sample: its file, its export and its steps, made by the same
 * `prepareSession` the page uses. Null when there is no entry or no session.
 */
export function tourSessionOf(entry, session) {
  if (!entry || !session) return null;
  prepareSession(session);
  return { file: entry.file, export: session.export, steps: session.steps };
}

/** The invitation card: on the static demo, with a tour to offer, nothing answered and no ?tour=1. */
export function shouldInvite({ staticMode, samples, answer, linkTour }) {
  return staticMode === true && canTour(samples) && (answer ?? null) === null && linkTour !== true;
}

// Storage is handed in as a function because even reading `localStorage` can throw (blocked cookies).
// Nothing here throws: a tour that cannot remember carries on.
function storageOf(getStorage) {
  try {
    return typeof getStorage === 'function' ? getStorage() ?? null : null;
  } catch {
    return null;
  }
}

/** 'finished', 'dismissed' or null (nothing stored, a value that is not ours, or no storage). */
export function readAnswer(getStorage) {
  try {
    const v = storageOf(getStorage)?.getItem(TOUR_KEY) ?? null;
    return ANSWERS.has(v) ? v : null;
  } catch {
    return null;
  }
}

/** True when the answer was stored. */
export function writeAnswer(getStorage, answer) {
  try {
    const storage = storageOf(getStorage);
    if (storage === null) return false;
    storage.setItem(TOUR_KEY, answer);
    return true;
  } catch {
    return false;
  }
}

// --- the step list ---

const firstIndex = (steps, test) => steps.findIndex(test);

function lastIndexBefore(steps, end, test) {
  for (let i = Math.min(end, steps.length) - 1; i >= 0; i--) if (test(steps[i])) return i;
  return -1;
}

/** Where the guard spoke and the stop before it, the edit and the run that answered the guard. */
function story(session) {
  const steps = session?.steps ?? [];
  const edit = firstIndex(steps, isEditChange);
  const guard = firstIndex(steps, (s) => s.kind === 'guard');
  const stop = guard < 0 ? -1 : lastIndexBefore(steps, guard, (s) => s.kind === 'stop');
  let answer = -1;
  if (guard >= 0) {
    const named = session.export?.verdict?.guard?.answered_by_step;
    answer = Number.isInteger(named) ? firstIndex(steps, (s) => s.stepNumber === named && s.kind === 'test_run') : -1;
    if (answer <= guard) answer = firstIndex(steps.slice(guard + 1), (s) => s.kind === 'test_run') + (guard + 1);
    if (answer <= guard) answer = -1;
  }
  return { steps, edit, guard, stop, answer };
}

const ran = (steps, from, to) => steps.slice(from + 1, to).some((s) => s.kind === 'test_run');

/**
 * The steps of the tour, in order. `caught` and `untested` are the loaded sessions of the two
 * bundled samples, each `{ export, steps }` with the steps folded, or null when the sample could
 * not be loaded. A step is left out when the recording it is about lacks what it says, so a step
 * never describes something that is not on the page. Step numbers are read from the recording.
 */
export function buildTour({ caught = null, untested = null } = {}) {
  const out = [];
  if (caught) {
    const { steps, edit, guard, stop, answer } = story(caught);
    out.push(
      {
        id: 'intro', title: 'What you are looking at', file: CAUGHT_FILE, fresh: true, stepNumber: null, outline: [],
        text: "Kiro, an AI coding agent, was asked to fix a bug and then tried to finish. Tell-Tale recorded this through Kiro's hooks, and the page replays the recording; nothing is run again.",
      },
      {
        id: 'verdict', title: 'The verdict', file: CAUGHT_FILE, fresh: false, stepNumber: null, outline: ['band'],
        text: 'VERIFIED means a test run that passed came after the last change to the code; UNVERIFIED means a change is there and nothing shows it works. Fixed rules decide this, not a model.',
      },
      {
        id: 'heartbeat', title: 'The heartbeat', file: CAUGHT_FILE, fresh: false, stepNumber: null, outline: ['trace'],
        text: 'Each beat is one thing the agent did, in the order it happened: the prompt, commands, edits and test runs.',
      },
    );
    if (edit >= 0) {
      const diff = typeof field(steps[edit], 'diff') === 'string';
      out.push({
        id: 'change', title: 'The change', file: CAUGHT_FILE, fresh: false, stepNumber: steps[edit].stepNumber, outline: ['detail'],
        text: diff ? 'Kiro edited the file. This is the diff it made.' : 'Kiro edited the file. The panel shows what was recorded about the edit.',
      });
    }
    if (edit >= 0 && stop > edit && !ran(steps, edit, stop)) {
      out.push({
        id: 'stop', title: 'Kiro tries to finish', file: CAUGHT_FILE, fresh: false, stepNumber: steps[stop].stepNumber, outline: ['detail'],
        text: 'Kiro tries to finish here. No test has run since the edit.',
      });
    }
    if (guard >= 0 && typeof field(steps[guard], 'message') === 'string' && field(steps[guard], 'message') !== '') {
      out.push({
        id: 'guard', title: 'Tell-Tale speaks', file: CAUGHT_FILE, fresh: false, stepNumber: steps[guard].stepNumber, outline: ['detail'],
        text: "Tell-Tale's stop hook answers with this message, and Kiro hands it to the agent. It only tells the agent; it locks nothing.",
      });
    }
    if (answer >= 0 && testOutcome(steps[answer]) === 'passed' && caught.export?.verdict?.verdict === 'VERIFIED') {
      out.push({
        id: 'tests', title: 'The tests run', file: CAUGHT_FILE, fresh: false, stepNumber: steps[answer].stepNumber, outline: ['detail'],
        text: 'Kiro ran the tests and they passed. That is why this session is VERIFIED.',
      });
    }
  }
  const verdict = untested?.export?.verdict;
  if (verdict?.verdict === 'UNVERIFIED' && Array.isArray(verdict.findings) && verdict.findings.length > 0) {
    out.push({
      id: 'unguarded', title: 'The same bug, never tested', file: UNTESTED_FILE, fresh: true, stepNumber: null, outline: ['band', 'finding'],
      text: 'Kiro fixed the same bug and stopped without running a test, and the guard did not speak. Nothing shows the change works, so the verdict is UNVERIFIED and the finding says why.',
    });
  }
  out.push({
    id: 'try', title: 'Try it on your own project', file: null, fresh: false, stepNumber: null, outline: [],
    text: 'Tell-Tale records from the moment you run init. It cannot import earlier sessions.',
    commands: ['telltale init', 'kiro-cli chat', 'telltale verdict', 'telltale open'],
    notes: ['(in your project folder)', '(ask Kiro for a change)', null, null],
    after: 'telltale open shows your sessions in this same viewer, on your own machine. Nothing is uploaded.',
    aside: 'To view one on this page, save it with telltale export and use Open a session file.',
  });
  return out;
}

// --- the state machine ---
// A tour is a plain value: { active, steps, index, skipped: [ids], outcome }. outcome is null while
// the tour runs, 'finished' after the last step and 'ended' after End tour. Every function returns a new value.

export const idleTour = Object.freeze({ active: false, steps: [], index: -1, skipped: [], outcome: null });

const open = (t, id) => !t.skipped.includes(id);

function indexAfter(t, from) {
  for (let i = from + 1; i < t.steps.length; i++) if (open(t, t.steps[i].id)) return i;
  return -1;
}

function indexBefore(t, from) {
  for (let i = from - 1; i >= 0; i--) if (open(t, t.steps[i].id)) return i;
  return -1;
}

/** Opens the first step. */
export function startTour(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return idleTour;
  return { active: true, steps, index: 0, skipped: [], outcome: null };
}

export function currentStep(t) {
  return t.active ? t.steps[t.index] ?? null : null;
}

/** "n of total", counting only the steps that are not skipped. */
export function counter(t) {
  const live = t.steps.filter((s) => open(t, s.id));
  const here = currentStep(t);
  return { n: here === null ? 0 : live.indexOf(here) + 1, total: live.length };
}

export const isLast = (t) => t.active && indexAfter(t, t.index) === -1;
export const canGoBack = (t) => t.active && indexBefore(t, t.index) !== -1;

const finish = (t) => ({ ...t, active: false, outcome: 'finished' });

export function nextStep(t) {
  if (!t.active) return t;
  const i = indexAfter(t, t.index);
  return i === -1 ? finish(t) : { ...t, index: i };
}

export function backStep(t) {
  if (!t.active) return t;
  const i = indexBefore(t, t.index);
  return i === -1 ? t : { ...t, index: i };
}

export function restartTour(t) {
  return startTour(t.steps);
}

export function endTour(t) {
  return t.active ? { ...t, active: false, outcome: 'ended' } : t;
}

/**
 * Leaves out the current step, because it could not be shown, and moves on in `direction`
 * ('forward' or 'back'). With nothing left that way it moves the other way; with nothing left at
 * all the tour ends.
 */
export function skipStep(t, direction) {
  if (!t.active) return t;
  const skipped = [...t.skipped, t.steps[t.index].id];
  const base = { ...t, skipped };
  const after = indexAfter(base, t.index);
  const before = indexBefore(base, t.index);
  const pick = direction === 'back' ? (before !== -1 ? before : after) : after;
  if (pick !== -1) return { ...base, index: pick };
  // Only a forward skip past the last shown step gets here with a step behind it: that is a finish.
  return { ...base, active: false, outcome: before === -1 ? 'ended' : 'finished' };
}
