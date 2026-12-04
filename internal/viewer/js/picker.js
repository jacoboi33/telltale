// DOM: header tools (Open a session file button, sample and session switches) and the page-wide drop.
// Built once in mount and updated in render, so a render triggered by choosing an
// option does not rebuild the control and drop keyboard focus.
// Files are read with the File API by the caller and never uploaded.
import { sessionOptions, sampleChoice, showSessionSwitch, projectSessionChoice } from './sessions.js';
import { renderNoSession, renderWaiting } from './errors.js';
import { canTour } from './tour.js';
import { markFor } from './live.js';

let parts = null;
let handlers = { onFiles: () => {}, onSession: () => {}, onSample: () => {}, onProjectSession: () => {}, onTour: () => {} };
let optionsKey = '';
let projectKey = '';

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function selectField(labelText, id, onChange) {
  const wrap = el('div', 'picker-field');
  wrap.hidden = true;
  const label = el('label', null, labelText);
  label.htmlFor = id;
  const select = el('select');
  select.id = id;
  select.addEventListener('change', () => onChange(select.value));
  wrap.append(label, select);
  return { wrap, select };
}

/** True when a drag carries files (not text or links). */
export function carriesFiles(dataTransfer) {
  const types = dataTransfer?.types;
  return types !== undefined && types !== null && Array.from(types).includes('Files');
}

/**
 * Page-wide drop: shows `veil` while files are dragged over the page and hands dropped
 * files to `onFiles`. A depth counter copes with enter/leave events from child elements.
 */
export function attachDrop(doc, veil, onFiles) {
  let depth = 0;
  const hide = () => {
    depth = 0;
    veil.hidden = true;
  };
  doc.addEventListener('dragenter', (e) => {
    if (!carriesFiles(e.dataTransfer)) return;
    e.preventDefault();
    depth += 1;
    veil.hidden = false;
  });
  doc.addEventListener('dragover', (e) => {
    if (!carriesFiles(e.dataTransfer)) return;
    e.preventDefault();
    veil.hidden = false;
  });
  doc.addEventListener('dragleave', (e) => {
    if (!carriesFiles(e.dataTransfer)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) veil.hidden = true;
  });
  doc.addEventListener('drop', (e) => {
    if (!carriesFiles(e.dataTransfer)) return;
    e.preventDefault();
    hide();
    onFiles(Array.from(e.dataTransfer.files ?? []));
  });
}

let dropAttached = false;

/** `noticeRoot` receives the "No session loaded" notice; it defaults to the picker itself. */
export function mount(root, h, noticeRoot) {
  handlers = h;
  const notice = noticeRoot ?? el('div', 'no-session');
  const session = selectField('Session', 'session-select', (v) => handlers.onSession(Number(v)));
  const sample = selectField('Sample', 'sample-select', (v) => handlers.onSample(v));
  const project = selectField('Session', 'project-session-select', (v) => handlers.onProjectSession(v));

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.multiple = true;
  input.hidden = true;
  input.setAttribute('aria-label', 'Session files');
  input.addEventListener('change', () => {
    handlers.onFiles(Array.from(input.files ?? []));
    input.value = '';
  });
  const open = el('button', 'open-export', 'Open a session file');
  open.type = 'button';
  open.addEventListener('click', () => input.click());

  // Hidden until a render finds a sample the tour can use (see render).
  const tour = el('button', 'open-export take-tour', 'Take the tour');
  tour.type = 'button';
  tour.id = 'take-tour';
  tour.hidden = true;
  tour.addEventListener('click', () => handlers.onTour());

  root.replaceChildren(...(noticeRoot ? [] : [notice]), project.wrap, sample.wrap, session.wrap, open, tour, input);
  if (!dropAttached) {
    const veil = document.getElementById('dropveil');
    if (veil) attachDrop(document, veil, (files) => handlers.onFiles(files));
    dropAttached = true;
  }
  parts = { notice, session, sample, project, tour };
  optionsKey = '';
  projectKey = '';
}

function fill(select, entries, selectedValue) {
  select.replaceChildren();
  for (const { value, text } of entries) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    select.append(o);
  }
  select.value = selectedValue ?? '';
}

export function render(state) {
  if (!parts) return;
  const { notice, session, sample, project, tour } = parts;
  tour.hidden = !canTour(state.samples);

  if (state.sessions.length === 0) state.waiting ? renderWaiting(notice, markFor(state.liveStatus)) : renderNoSession(notice);
  else notice.replaceChildren();

  // Requirement 16.2: hidden unless more than one session is loaded.
  const showSessions = showSessionSwitch(state.sessions);
  session.wrap.hidden = !showSessions;
  if (showSessions) {
    const entries = sessionOptions(state.sessions).map((o) => ({ value: String(o.index), text: o.text }));
    const key = JSON.stringify(entries);
    if (key !== optionsKey) {
      optionsKey = key;
      fill(session.select, entries, String(state.activeSessionIndex));
    }
    session.select.value = String(state.activeSessionIndex);
  } else {
    optionsKey = '';
  }

  const active = state.sessions[state.activeSessionIndex];
  const listed = projectSessionChoice(state.projectSessions ?? [], active && active.fromServer ? active.export.session?.session_id : null);
  project.wrap.hidden = listed === null;
  if (listed !== null) {
    const key = JSON.stringify(listed.options);
    if (key !== projectKey) {
      projectKey = key;
      fill(project.select, listed.options, listed.selected);
    }
    project.select.value = listed.selected ?? '';
  } else {
    projectKey = '';
  }

  const choice = sampleChoice(state.samples, active && active.isSample ? active.fileName : null);
  sample.wrap.hidden = choice === null;
  if (choice !== null) {
    const entries = choice.options.map((o) => ({ value: o.file, text: o.label }));
    if (sample.select.options.length !== entries.length) fill(sample.select, entries, choice.selected);
    sample.select.value = choice.selected ?? '';
  }
}
