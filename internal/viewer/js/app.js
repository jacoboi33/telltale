// Entry point. Owns the single state object. All mutation goes through the
// named functions below; later tasks add select, selectFinding and the renderers.
import { createState } from './state.js';
import { loadInitial, loadFiles, loadSample, loadProjectSessions, loadServerSession, isStaticMode } from './loader.js';
import { mergeSessions, switchSample } from './sessions.js';
import { createLatest } from './latest.js';
import * as picker from './picker.js';
import * as trace from './trace.js';
import * as detail from './detail.js';
import * as verdict from './verdict.js';
import * as evidence from './evidence.js';
import * as keyboard from './keyboard.js';
import * as tourview from './tourview.js';
import { CAUGHT_FILE, tourSamples, canTour } from './tour.js';
import { target } from './nav.js';
import { initialSelection } from './story.js';
import { foldSteps, evidenceIndex } from './steps.js';
import { renderErrors, renderSourceNote, clearStartNote, guarded, renderFailure } from './errors.js';
import { parseLink, stepIndex, sampleName, linkUpdate } from './link.js';

const state = createState();
let localMode = false;

export function getState() {
  return state;
}

export function isLocalMode() {
  return localMode;
}

// With `replaceSample` the one session is a sample that takes the place of the loaded sample.
export function addSessions(sessions, replaceSample = false) {
  if (sessions.length === 0) return;
  for (const s of sessions) {
    const { steps, ignoredPairings } = foldSteps(s.export.events, s.export.pairings);
    s.steps = steps;
    s.ignoredPairings = ignoredPairings;
    s.evidence = evidenceIndex(steps);
  }
  const merged = replaceSample ? switchSample(state.sessions, sessions[0]) : mergeSessions(state.sessions, sessions);
  state.sessions = merged.sessions;
  setActiveSession(merged.activeIndex);
}

// Choosing another session resets the active finding (Requirement 6.3) and selects the most
// useful step of that session instead of leaving the detail panel empty (Requirement 15.5).
export function setActiveSession(index) {
  if (!Number.isInteger(index) || index < 0 || index >= state.sessions.length) return;
  state.activeSessionIndex = index;
  state.selection = initialSelection(state.sessions[index]);
  state.activeFindingIndex = null;
}

const chooseSession = guarded((index) => {
  setActiveSession(index);
  render();
}, showFailure);

// A choice made over the network may be made twice quickly. Both switches share one counter: a
// result that is not the newest choice's is dropped, so the older load cannot overwrite the newer.
const latestChoice = createLatest();

// Shows a listed sample in place of the loaded one. Resolves true when it is on screen. The sample
// switch and the guided tour both come through here, so they share the one counter above.
export async function showSample(file) {
  const entry = state.samples.find((e) => e.file === file);
  if (!entry) return false;
  let shown = false;
  const applied = await latestChoice(() => loadSample((u) => fetch(u), entry), (r) => {
    if (r.ok) {
      addSessions([r.session], true);
      setError([]);
      shown = true;
    } else {
      setError([r.error]);
    }
    render();
  });
  return applied && shown;
}

// The sample switch replaces the loaded sample, so the Session switch does not collect them.
const chooseSample = guarded((file) => showSample(file), showFailure);

// The switch over the project's sessions. The page shows one server session at a time, so the
// chosen one replaces the one before it. A failed load keeps what is on screen.
const chooseProjectSession = guarded(async (id) => {
  await latestChoice(() => loadServerSession((u) => fetch(u), id), (r) => {
    if (r.ok) {
      state.sessions = state.sessions.filter((s) => !s.fromServer);
      addSessions([r.session]);
      setError([]);
    } else {
      setError([r.error]);
    }
    render();
  });
}, showFailure);

export function select(index) {
  state.selection = index;
  render();
}

// What the guided tour does on the page. Each goes through what a click uses: the sample switch's
// load, and select(). The plan is loaded apart from the page, so building the tour shows nothing.
async function loadTourSession(entry) {
  if (!entry) return null;
  const r = await loadSample((u) => fetch(u), entry);
  if (!r.ok) return null;
  const { events, pairings } = r.session.export;
  return { file: entry.file, export: r.session.export, steps: foldSteps(events, pairings).steps };
}

const tourActions = {
  loadPlan: async () => {
    const { caught, untested } = tourSamples(state.samples);
    const [c, u] = await Promise.all([loadTourSession(caught), loadTourSession(untested)]);
    return { caught: c, untested: u };
  },
  ensureSample: (file, fresh) => {
    const active = state.sessions[state.activeSessionIndex];
    return !fresh && active?.isSample && active.fileName === file ? Promise.resolve(true) : showSample(file);
  },
  selectStep: (n) => {
    const index = stepIndex(state.sessions[state.activeSessionIndex]?.steps ?? [], n);
    if (index === null) return false;
    select(index);
    return true;
  },
  // Finish: the page as a visitor finds it, with "Caught at the door" and the step the page selects on load.
  loadFinal: async () => {
    if (await showSample(CAUGHT_FILE)) window.scrollTo(0, 0);
  },
};

// A sample, session or export chosen by hand ends a running tour, so the two never fight over the page.
const byHand = (fn) => (...args) => {
  tourview.endQuietly();
  return fn(...args);
};

// n is a 1-based finding number, or null to clear. Selects the finding's first
// evidence step when there is one.
export function selectFinding(n) {
  const session = state.sessions[state.activeSessionIndex];
  const index = n === null ? null : n - 1;
  const known = session && index !== null && index >= 0 && index < session.export.verdict.findings.length;
  state.activeFindingIndex = known ? index : null;
  const evidenceStep = known ? verdict.findingTarget(session, index) : null;
  if (evidenceStep !== null) state.selection = evidenceStep;
  render();
}

// An evidence link inside finding n: marks that finding and selects the owning step.
function selectEvidence(n, stepIndex) {
  state.activeFindingIndex = n - 1;
  select(stepIndex);
}

// The Copy buttons (the session id, the prompt in the next-step box) share one clipboard call and one
// way to fail: a sentence in the live region, never an error box.
async function copyText(text, done, failed) {
  try {
    await navigator.clipboard.writeText(text);
    el('announce').textContent = done;
  } catch {
    el('announce').textContent = failed;
  }
}

const copySessionId = (id) => copyText(id, 'Session id copied', 'Could not copy the session id');
const copyPrompt = (prompt) => copyText(prompt, 'Prompt copied', 'Could not copy the prompt');

// Step controls and keys: both paths call this, so they share one disable rule.
export function navigate(action) {
  const session = state.sessions[state.activeSessionIndex];
  if (!session) return;
  const next = target(action, session.steps, state.selection);
  if (next !== null) select(next);
}

export const goFirst = () => navigate('first');
export const goPrev = () => navigate('prev');
export const goNext = () => navigate('next');
export const goLast = () => navigate('last');
export const goNextTestRun = () => navigate('testRun');
export const goNextEdit = () => navigate('edit');

export function setError(errors) {
  state.error = errors.length > 0 ? errors : null;
}

function el(id) {
  return document.getElementById(id);
}

// Whatever throws while a session is read or drawn ends in the error box, never a blank page.
function showFailure(err) {
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = true;
  renderErrors(el('alert'), [renderFailure(err)]);
}

const render = guarded(renderAll, showFailure);

function renderAll() {
  // The first render ends the loading line (js/boot.js shows a failure note if this never runs).
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = true;
  renderErrors(el('alert'), state.error ?? []);
  renderSourceNote(el('source'), state.sessions[state.activeSessionIndex]);
  document.title = verdict.pageTitle(state.sessions[state.activeSessionIndex]);
  el('band').hidden = !state.sessions[state.activeSessionIndex];
  verdict.render(state, { hostname: location.hostname });
  trace.render(state);
  evidence.render(state);
  detail.render(state);
  announceSelection();
  picker.render(state);
  tourview.refresh();
  syncLink();
}

// The address always names the view: ?sample=NAME for a bundled sample and #step=N for the selected
// step. replaceState adds no history entry.
function syncLink() {
  const session = state.sessions[state.activeSessionIndex];
  const step = session && state.selection !== null ? session.steps[state.selection] : null;
  const next = linkUpdate(location.search, location.hash, {
    sample: session && session.isSample ? sampleName(session.fileName) : null,
    step: step ? step.stepNumber : null,
  });
  if (next !== null) history.replaceState(null, '', location.pathname + next);
}

let announced = null;

function announceSelection() {
  if (state.selection === announced) return;
  announced = state.selection;
  const session = state.sessions[state.activeSessionIndex];
  const step = session && state.selection !== null ? session.steps[state.selection] : null;
  el('announce').textContent = evidence.announcement(step);
}

const openFiles = guarded(async (files) => {
  const { sessions, errors } = await loadFiles(files);
  addSessions(sessions);
  setError(errors);
  render();
}, showFailure);

async function start() {
  document.documentElement.setAttribute('data-telltale-started', '');
  clearStartNote(document);
  verdict.mount(el('verdict'), { onEvidence: selectEvidence, onFinding: selectFinding, onStoryStep: select, onCopy: copySessionId, onCopyPrompt: copyPrompt }, {
    warning: el('warning'),
    footerNote: el('footer-note'),
  });
  trace.mount(el('trace'), { onSelect: select });
  evidence.mount(el('evidence'), { onAction: navigate, onSelect: select });
  tourview.mount(tourActions);
  picker.mount(el('picker'), { onFiles: byHand(openFiles), onSession: byHand(chooseSession), onSample: byHand(chooseSample), onProjectSession: byHand(chooseProjectSession), onTour: () => tourview.start() }, el('empty'));
  keyboard.mount(navigate);
  detail.mount(el('detail'), { onSelect: select, onFinding: selectFinding });
  state.loading = true;
  const staticMode = isStaticMode(document);
  const link = parseLink(location.search, location.hash);
  if (link.motionOff) document.documentElement.setAttribute('data-motion', 'off');
  const result = await loadInitial((u) => fetch(u), (t) => {
    el('status').textContent = t;
  }, undefined, { staticMode, sample: link.sample });
  state.loading = false;
  localMode = result.localMode;
  state.waiting = result.waiting === true;
  state.samples = result.samples ?? [];
  if (localMode) state.projectSessions = await loadProjectSessions((u) => fetch(u), { staticMode });
  document.body.dataset.mode = localMode ? 'local' : 'static';
  addSessions(result.sessions);
  const linked = link.step === null ? null : stepIndex(state.sessions[state.activeSessionIndex]?.steps ?? [], link.step);
  if (linked !== null) state.selection = linked;
  setError(result.error ? [result.error] : []);
  render();
  // The tour never starts by itself: ?tour=1 asks for it, and otherwise the static demo only invites.
  if (link.tour) {
    if (canTour(state.samples)) tourview.start();
    else tourview.clearAddress();
  }
  tourview.invite({ staticMode, samples: state.samples, linkTour: link.tour });
}

if (typeof document !== 'undefined') guarded(start, showFailure)();
