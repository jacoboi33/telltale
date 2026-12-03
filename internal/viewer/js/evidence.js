// Evidence list, step controls and key hint. `announcement` is pure.
import { rowViewModel } from './rows.js';
import { beatFor } from './beats.js';
import { controls } from './nav.js';
import { KEY_LEGEND } from './keyboard.js';
import { findingMarks } from './verdict.js';
import { nearestScroll } from './scroll.js';

/** Text for the polite live region: step number, type and outcome. */
export function announcement(step) {
  return step ? beatFor(step).accessibleName : '';
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const KEY_HINT = 'Keys: arrows or j/k to step, t next test, e next edit';

let root = null;
let handlers = { onAction: () => {}, onSelect: () => {} };
let lastScrolled = null;
let lastSession = null;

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

const ICONS = {
  first: 'M5 4v8M12 4L6.5 8 12 12z',
  prev: 'M11 4L5.5 8 11 12z',
  next: 'M5 4l5.5 4L5 12z',
  last: 'M11 4v8M4 4l5.5 4L4 12z',
  testRun: 'M2 8h3l1.5-4 3 8 1.5-4H14',
  edit: 'M3 13l1-3 7-7 2 2-7 7z',
};

function icon(action) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'control-icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[action]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.5');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function keysFor(label) {
  return KEY_LEGEND.find((l) => l.action === label)?.keys ?? '';
}

function controlBar(steps, selection) {
  const bar = h('div', 'step-controls');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Step controls');
  for (const c of controls(steps, selection)) {
    const b = h('button', 'step-control');
    b.append(icon(c.action), h('span', null, c.label));
    b.type = 'button';
    b.dataset.action = c.action;
    b.disabled = c.disabled;
    const keys = keysFor(c.label);
    if (keys) b.title = `Key: ${keys}`;
    b.addEventListener('click', () => handlers.onAction(c.action));
    bar.append(b);
  }
  return bar;
}

function rowItem(step, index, selected, mark, projectDir) {
  const m = rowViewModel(step, projectDir);
  const li = h('li', `evidence-row${selected ? ' evidence-row--selected' : ''}`);
  li.dataset.index = String(index);
  const b = h('button', 'evidence-open');
  b.type = 'button';
  b.setAttribute('aria-pressed', selected ? 'true' : 'false');
  const text = h('span', 'row-text');
  if (m.primary.unavailable) {
    text.append(h('span', 'unavailable', 'unavailable'));
  } else {
    if (m.primary.prefix) text.append(h('span', 'muted-prefix', m.primary.prefix));
    if (m.primary.text) text.append(h('span', 'mono-inline', m.primary.text));
  }
  b.append(h('span', 'row-number', String(m.number)), h('span', 'row-tag', m.tag), text);
  if (m.chips.length > 0) {
    const chips = h('span', 'chips');
    for (const c of m.chips) chips.append(h('span', `chip chip--${c.tone}${c.unavailable ? ' unavailable' : ''}`, c.text));
    b.append(chips);
  }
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
  session.steps.forEach((s, i) => list.append(rowItem(s, i, state.selection === i, marks.get(i) ?? null, session.export.session?.cwd)));
  const focusedAction = root.contains(document.activeElement) ? document.activeElement.dataset?.action : undefined;
  const sameSession = lastSession === session;
  const before = root.querySelector('.evidence-list')?.scrollTop ?? 0;
  root.replaceChildren(controlBar(session.steps, state.selection), h('p', 'key-hint', KEY_HINT), list);
  if (focusedAction) {
    const b = root.querySelector(`.step-control[data-action="${focusedAction}"]`);
    if (b && !b.disabled) b.focus({ preventScroll: true });
  }
  // The list scrolls inside its own box, and only to show the selected row. The window never moves.
  list.scrollTop = sameSession ? before : 0;
  if (state.selection !== lastScrolled || !sameSession) {
    lastScrolled = state.selection;
    const row = list.querySelector('.evidence-row--selected');
    if (row) list.scrollTop = nearestScroll(row.offsetTop, row.offsetHeight, list.scrollTop, list.clientHeight);
  }
  lastSession = session;
}
