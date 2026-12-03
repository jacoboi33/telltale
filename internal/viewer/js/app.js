// Entry point. Owns the single state object. All mutation goes through the
// named functions below; later tasks add select, selectFinding and the renderers.
import { createState } from './state.js';
import { loadInitial, loadFiles } from './loader.js';
import * as trace from './trace.js';
import * as detail from './detail.js';
import * as verdict from './verdict.js';
import { foldSteps, evidenceIndex } from './steps.js';
import { renderErrors, renderNoSession, renderSourceNote } from './errors.js';

const state = createState();
let localMode = false;

export function getState() {
  return state;
}

export function isLocalMode() {
  return localMode;
}

export function addSessions(sessions) {
  if (sessions.length === 0) return;
  for (const s of sessions) {
    const { steps, ignoredPairings } = foldSteps(s.export.events, s.export.pairings);
    s.steps = steps;
    s.ignoredPairings = ignoredPairings;
    s.evidence = evidenceIndex(steps);
  }
  const first = state.sessions.length;
  state.sessions.push(...sessions);
  state.activeSessionIndex = first;
  state.selection = null;
  state.activeFindingIndex = null;
}

export function select(index) {
  state.selection = index;
  render();
}

// n is a 1-based finding number, or null to clear. Selects the finding's first
// evidence step when there is one.
export function selectFinding(n) {
  const session = state.sessions[state.activeSessionIndex];
  const index = n === null ? null : n - 1;
  const known = session && index !== null && index >= 0 && index < session.export.verdict.findings.length;
  state.activeFindingIndex = known ? index : null;
  const target = known ? verdict.findingTarget(session, index) : null;
  if (target !== null) state.selection = target;
  render();
}

// An evidence link inside finding n: marks that finding and selects the owning step.
function selectEvidence(n, stepIndex) {
  state.activeFindingIndex = n - 1;
  select(stepIndex);
}

export function setError(errors) {
  state.error = errors.length > 0 ? errors : null;
}

function el(id) {
  return document.getElementById(id);
}

function render() {
  renderErrors(el('alert'), state.error ?? []);
  renderSourceNote(el('source'), state.sessions[state.activeSessionIndex]);
  document.title = verdict.pageTitle(state.sessions[state.activeSessionIndex]);
  verdict.render(state);
  trace.render(state);
  detail.render(state);
  if (state.sessions.length === 0) renderNoSession(el('picker'), openFiles);
  else el('picker').replaceChildren();
}

async function openFiles(files) {
  const { sessions, errors } = await loadFiles(files);
  addSessions(sessions);
  setError(errors);
  render();
}

async function start() {
  verdict.mount(el('verdict'), { onEvidence: selectEvidence, onFinding: selectFinding });
  trace.mount(el('trace'), { onSelect: select });
  detail.mount(el('detail'));
  state.loading = true;
  const result = await loadInitial((u) => fetch(u), (t) => {
    el('status').textContent = t;
  });
  state.loading = false;
  localMode = result.localMode;
  document.body.dataset.mode = localMode ? 'local' : 'static';
  addSessions(result.sessions);
  setError(result.error ? [result.error] : []);
  render();
}

if (typeof document !== 'undefined') start();
