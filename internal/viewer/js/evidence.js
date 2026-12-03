// Evidence list, step controls and key legend. `rowModel` and `announcement` are pure.
import { field } from './steps.js';
import { beatFor } from './beats.js';
import { controls } from './nav.js';
import { KEY_LEGEND } from './keyboard.js';
import { findingMarks } from './verdict.js';

export function rowModel(step) {
  const beat = beatFor(step);
  const first = step.seqs[0];
  const last = step.seqs.at(-1);
  const subject = field(step, 'command') ?? field(step, 'path');
  return {
    number: step.stepNumber,
    seqRange: first === last ? String(first) : `${first}–${last}`,
    type: beat.label,
    subject: subject === null ? null : String(subject),
    outcome: beat.outcome,
  };
}

/** Text for the polite live region: step number, type and outcome. */
export function announcement(step) {
  return step ? beatFor(step).accessibleName : '';
}

let root = null;
let handlers = { onAction: () => {}, onSelect: () => {} };
let lastScrolled = null;

export function mount(el, h) {
  root = el;
  handlers = h;
}

function h(tag, className, content) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (content !== undefined) e.textContent = content;
  return e;
}

function controlBar(steps, selection) {
  const bar = h('div', 'step-controls');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Step controls');
  for (const c of controls(steps, selection)) {
    const b = h('button', 'step-control', c.label);
    b.type = 'button';
    b.dataset.action = c.action;
    b.disabled = c.disabled;
    b.addEventListener('click', () => handlers.onAction(c.action));
    bar.append(b);
  }
  return bar;
}

function legend() {
  const ul = h('ul', 'key-legend');
  ul.setAttribute('aria-label', 'Keyboard shortcuts');
  for (const l of KEY_LEGEND) {
    const li = h('li');
    li.append(h('kbd', null, l.keys), ` ${l.action}`);
    ul.append(li);
  }
  return ul;
}

function rowItem(step, index, selected, mark) {
  const m = rowModel(step);
  const li = h('li', `evidence-row${selected ? ' evidence-row--selected' : ''}`);
  li.dataset.index = String(index);
  const b = h('button', 'evidence-open');
  b.type = 'button';
  b.setAttribute('aria-pressed', selected ? 'true' : 'false');
  b.append(
    h('span', 'row-number', String(m.number)),
    h('span', 'row-seq mono-inline', `seq ${m.seqRange}`),
    h('span', 'row-type', m.type),
    h('span', m.subject === null ? 'row-subject unavailable' : 'row-subject mono-inline', m.subject ?? 'unavailable'),
    h('span', 'row-outcome', m.outcome || '\u2014'),
  );
  if (mark) {
    li.dataset.finding = mark;
    b.append(h('span', 'finding-mark', mark));
  }
  b.addEventListener('click', () => handlers.onSelect(index));
  li.append(b);
  return li;
}

export function render(state) {
  const session = state.sessions[state.activeSessionIndex];
  if (!session) {
    root.replaceChildren();
    return;
  }
  const marks = findingMarks(session, state.activeFindingIndex);
  const list = h('ol', 'evidence-list');
  session.steps.forEach((s, i) => list.append(rowItem(s, i, state.selection === i, marks.get(i) ?? null)));
  const focusedAction = root.contains(document.activeElement) ? document.activeElement.dataset?.action : undefined;
  root.replaceChildren(controlBar(session.steps, state.selection), legend(), list);
  if (focusedAction) {
    const b = root.querySelector(`.step-control[data-action="${focusedAction}"]`);
    if (b && !b.disabled) b.focus({ preventScroll: true });
  }
  if (state.selection !== lastScrolled) {
    lastScrolled = state.selection;
    const row = list.querySelector('.evidence-row--selected');
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }
}
