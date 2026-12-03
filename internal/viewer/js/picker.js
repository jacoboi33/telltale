// DOM: session picker, sample switch, file picker and drop area.
// Built once in mount and updated in render, so a render triggered by choosing an
// option does not rebuild the control and drop keyboard focus.
// Files are read with the File API by the caller and never uploaded.
import { sessionOptions, sampleChoice } from './sessions.js';
import { renderNoSession } from './errors.js';

let parts = null;
let handlers = { onFiles: () => {}, onSession: () => {}, onSample: () => {} };
let optionsKey = '';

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

export function mount(root, h) {
  handlers = h;
  const notice = el('div', 'no-session');
  const session = selectField('Session', 'session-select', (v) => handlers.onSession(Number(v)));
  const sample = selectField('Sample', 'sample-select', (v) => handlers.onSample(v));

  const drop = el('label', 'drop-area');
  const text = el('span', null, 'Choose export files or drop them here');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.multiple = true;
  input.addEventListener('change', () => {
    handlers.onFiles(Array.from(input.files ?? []));
    input.value = '';
  });
  drop.addEventListener('dragover', (e) => e.preventDefault());
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    handlers.onFiles(Array.from(e.dataTransfer?.files ?? []));
  });
  drop.append(text, input);

  root.replaceChildren(notice, session.wrap, sample.wrap, drop);
  parts = { notice, session, sample };
  optionsKey = '';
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
  const { notice, session, sample } = parts;

  if (state.sessions.length === 0) renderNoSession(notice);
  else notice.replaceChildren();

  // Requirement 6.2: hidden for one session.
  session.wrap.hidden = state.sessions.length < 2;
  if (state.sessions.length >= 2) {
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
  const choice = sampleChoice(state.samples, active && active.isSample ? active.fileName : null);
  sample.wrap.hidden = choice === null;
  if (choice !== null) {
    const entries = choice.options.map((o) => ({ value: o.file, text: o.label }));
    if (sample.select.options.length !== entries.length) fill(sample.select, entries, choice.selected);
    sample.select.value = choice.selected ?? '';
  }
}
