// DOM: the heartbeat trace. Built with createElementNS/createElement and setAttribute
// only; every string goes in as an attribute value or textContent.
import { findingMarks } from './verdict.js';
import { beatFor, tailFor, traceLabel, BEAT_VIEWBOX as VB } from './beats.js';

const SVG = 'http://www.w3.org/2000/svg';

let root = null;
let onSelect = () => {};
let lastScrolled = null;

function svgEl(name, attrs = {}) {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function drawPart(part) {
  if (part.type === 'circle') {
    return svgEl('circle', { cx: part.cx, cy: part.cy, r: part.r, fill: part.fill === 'solid' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 2 });
  }
  if (part.type === 'rect') {
    return svgEl('rect', { x: part.x, y: part.y, width: part.width, height: part.height, fill: part.fill === 'solid' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 2 });
  }
  return svgEl('path', { d: part.d, fill: part.fill === 'solid' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
}

function beatButton(step, index, selected, mark) {
  const beat = beatFor(step);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `beat beat--${beat.shape}`;
  b.dataset.index = String(index);
  b.setAttribute('aria-pressed', selected ? 'true' : 'false');
  const name = mark ? `${beat.accessibleName}, ${mark}` : beat.accessibleName;
  b.setAttribute('aria-label', name);
  b.title = name;
  const svg = svgEl('svg', { viewBox: `${VB.x} ${VB.y} ${VB.width} ${VB.height}`, width: VB.width * 2, height: VB.height * 2, 'aria-hidden': 'true', focusable: 'false' });
  svg.append(svgEl('line', { class: 'baseline', x1: VB.x, y1: 0, x2: VB.x + VB.width, y2: 0, stroke: 'currentColor', 'stroke-width': 1 }));
  for (const part of beat.parts) svg.append(drawPart(part));
  if (selected) {
    svg.append(svgEl('rect', { class: 'beat-ring', x: VB.x + 1, y: VB.y + 1, width: VB.width - 2, height: VB.height - 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-dasharray': '3 2' }));
  }
  b.append(svg);
  if (mark) {
    b.dataset.finding = mark;
    const m = document.createElement('span');
    m.className = 'finding-mark';
    m.textContent = mark;
    b.append(m);
  }
  b.addEventListener('click', () => onSelect(index));
  return b;
}

function tailSvg(kind, animate) {
  const svg = svgEl('svg', { class: 'trace-tail', viewBox: '0 -32 60 36', width: 120, height: 72, 'aria-hidden': 'true', focusable: 'false' });
  const d = kind === 'pulse' ? 'M0,0 q5,-8 10,0 t10,0 t10,0 t10,0 t10,0 t10,0' : 'M0,0 L60,0';
  const cls = kind === 'pulse' ? `pulse-line${animate ? ' pulse-line--animated' : ''}` : 'flat-line';
  svg.append(svgEl('path', { class: cls, d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  return svg;
}

function reducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function mount(el, handlers) {
  root = el;
  onSelect = handlers.onSelect;
}

export function render(state) {
  const session = state.sessions[state.activeSessionIndex];
  if (!session) {
    root.replaceChildren();
    return;
  }
  const label = session.export.verdict.verdict;
  const steps = session.steps;

  const group = document.createElement('div');
  group.className = 'trace-line';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', traceLabel(steps.length, label));
  const marks = findingMarks(session, state.activeFindingIndex);
  steps.forEach((s, i) => group.append(beatButton(s, i, state.selection === i, marks.get(i) ?? null)));
  const tail = tailFor(label);
  group.append(tailSvg(tail.kind, tail.kind === 'pulse' && !reducedMotion()));

  const scroller = document.createElement('div');
  scroller.className = 'trace-scroll';
  scroller.append(group);

  const note = document.createElement('p');
  note.className = 'trace-note';
  note.textContent = tail.text;

  const focused = root.contains(document.activeElement) ? document.activeElement.dataset?.index : undefined;
  const prevScroll = root.querySelector('.trace-scroll')?.scrollLeft ?? 0;
  root.replaceChildren(scroller, note);
  scroller.scrollLeft = prevScroll;
  if (focused !== undefined) group.querySelector(`.beat[data-index="${focused}"]`)?.focus({ preventScroll: true });

  if (state.selection !== lastScrolled) {
    lastScrolled = state.selection;
    const selected = group.querySelector('.beat[aria-pressed="true"]');
    if (selected && typeof selected.scrollIntoView === 'function') {
      selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}
