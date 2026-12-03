// Entry point. Owns the single state object. All mutation goes through the
// named functions below; later tasks add select, selectFinding and the renderers.
import { createState } from './state.js';
import { loadInitial, loadFiles } from './loader.js';
import * as trace from './trace.js';
import * as detail from './detail.js';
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

export function setError(errors) {
  state.error = errors.length > 0 ? errors : null;
}

function el(id) {
  return document.getElementById(id);
}

function render() {
  renderErrors(el('alert'), state.error ?? []);
  renderSourceNote(el('source'), state.sessions[state.activeSessionIndex]);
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
