// DOM: the heart monitor. Built with createElement, createElementNS and setAttribute only;
// every string goes in as an attribute value or textContent.
import { flagsFor } from './verdict.js';
import { beatFor, tailFor, traceLabel } from './beats.js';
import { assemble, tailSlotsFor, scrollLeftFor, PLOT_HEIGHT } from './ecg.js';
import { formatClock } from './format.js';

const SVG = 'http://www.w3.org/2000/svg';
const LONG_STRIP = 150;

let root = null;
let onSelect = () => {};
let current = null; // { session, tailSlots, verdictLabel, slots, ... } for the strip on screen
let lastState = null;
let lastScrolled = null;
let drawnSession = null;
let observer = null;
let observedWidth = 0;

function svgEl(name, attrs = {}) {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function htmlEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Width of the scroll area before it exists: the panel minus its padding and border.
function estimatedWidth() {
  const w = (root?.clientWidth || 0) - 18;
  return w > 0 ? w : (typeof window !== 'undefined' ? window.innerWidth : 0) || 0;
}

function gradient(id, x1, x2, stops) {
  const g = svgEl('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1, x2, y1: 0, y2: 0 });
  for (const s of stops) g.append(svgEl('stop', s));
  return g;
}

function buildSvg(a, rest, drawClass) {
  const svg = svgEl('svg', { class: `ecg${drawClass ? ' ecg--draw' : ''}`, viewBox: `0 0 ${a.width} ${PLOT_HEIGHT}`, width: a.width, height: PLOT_HEIGHT, 'aria-hidden': 'true', focusable: 'false' });
  const defs = svgEl('defs');
  defs.append(gradient('ecg-tone', 0, a.width, a.toneStops.map((s) => ({ offset: s.offset, class: `tone-${s.tone}` }))));
  if (rest) {
    const mask = svgEl('mask', { id: 'ecg-mask', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: a.width, height: PLOT_HEIGHT });
    mask.append(
      svgEl('rect', { x: 0, y: 0, width: a.tail.x0, height: PLOT_HEIGHT, fill: '#fff' }),
      svgEl('rect', { x: a.tail.x0, y: 0, width: a.tail.x1 - a.tail.x0, height: PLOT_HEIGHT, fill: 'url(#ecg-fade)' }),
    );
    defs.append(
      gradient('ecg-fade', a.tail.x0, a.tail.x1, [
        { offset: 0, 'stop-color': '#fff' },
        { offset: 1, 'stop-color': '#000' },
      ]),
      mask,
    );
  }
  svg.append(defs);

  const marks = svgEl('g', { class: 'ecg-marks' });
  a.slots.forEach((slot, i) => {
    if (i >= current.steps.length) return;
    for (const m of current.beats[i].wave.marks) {
      if (m.type === 'circle') {
        marks.append(svgEl('circle', { class: m.class, cx: slot.x0 + m.cx, cy: 100 + m.cy, r: m.r, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }));
      } else {
        marks.append(svgEl('path', { class: m.class, d: m.d, transform: `translate(${slot.x0 + m.tx},${100 + m.ty})`, fill: 'currentColor' }));
      }
    }
  });
  svg.append(marks);

  const line = svgEl('path', { class: 'ecg-line', id: 'ecg-path', d: a.d, fill: 'none', stroke: 'url(#ecg-tone)', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'butt' });
  if (rest) line.setAttribute('mask', 'url(#ecg-mask)');
  svg.append(line);
  if (!rest && a.tailD) {
    svg.append(svgEl('path', { class: 'ecg-beat', d: a.tailD, fill: 'none', stroke: 'var(--red)', 'stroke-width': 4, 'stroke-linejoin': 'round', 'aria-hidden': 'true' }));
  }
  svg.addEventListener('animationend', () => svg.classList.remove('ecg--draw'));
  return svg;
}

function buildSlot(step, index, beat) {
  const b = htmlEl('button', 'slot');
  b.type = 'button';
  b.dataset.index = String(index);
  b.append(htmlEl('span', 'slot-flags'));
  const tick = htmlEl('span', 'tick');
  tick.append(htmlEl('span', 'tick-num', String(step.stepNumber)), htmlEl('span', 'tick-kind', beat.tag), htmlEl('span', 'tick-glyph', beat.glyph));
  b.append(tick);
  b.addEventListener('click', () => onSelect(index));
  return b;
}

function build(session, tailSlots, verdictLabel, draw) {
  const steps = session.steps;
  const tail = tailFor(verdictLabel);
  const rest = tail.kind !== 'pulse';
  const beats = steps.map(beatFor);
  const a = assemble(beats.map((b) => b.shape), rest ? 'rest' : 'beat', tailSlots);

  const head = htmlEl('div', 'monitor-head');
  const clock = formatClock(session.export.session?.first_seen);
  head.append(htmlEl('span', 'rec', `● REC ${clock ?? 'unavailable'}`), htmlEl('span', 'monitor-count', `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`));

  const strip = htmlEl('div', steps.length + tailSlots > LONG_STRIP ? 'strip strip--long' : 'strip');
  const group = htmlEl('div', 'slots');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', traceLabel(steps.length, verdictLabel));
  const slots = steps.map((s, i) => buildSlot(s, i, beats[i]));
  group.append(...slots);
  for (let i = 0; i < tailSlots; i++) {
    const cell = htmlEl('span', 'tail-cell');
    if (i === 0 && tail.text !== '') cell.append(htmlEl('span', `tail-label ${rest ? 'tail-label--rest' : 'tail-label--beat'}`, rest ? 'at rest' : 'still beating'));
    group.append(cell);
  }

  const scroller = htmlEl('div', 'monitor-scroll');
  current = { session, tailSlots, verdictLabel, steps, beats, slots, scroller };
  strip.append(buildSvg(a, rest, draw), group);
  scroller.append(strip);

  const panel = htmlEl('div', 'monitor-panel');
  panel.append(head, scroller);
  root.replaceChildren(panel, htmlEl('p', 'trace-note', tail.text));
  return scroller;
}

function update(state) {
  const flags = flagsFor(current.session, state.activeFindingIndex);
  current.slots.forEach((b, i) => {
    b.setAttribute('aria-pressed', state.selection === i ? 'true' : 'false');
    const fl = flags.get(i) ?? [];
    const name = [current.beats[i].accessibleName, ...fl.map((f) => `finding ${f.number}`)].join(', ');
    b.setAttribute('aria-label', name);
    b.title = name;
    const holder = b.children[0];
    holder.replaceChildren(...fl.map((f) => htmlEl('span', `flag${f.active ? ' flag--active' : ''}`, `F${f.number}`)));
  });
}

function reducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function watchSize(scroller) {
  if (typeof ResizeObserver !== 'function') return;
  if (observer) observer.disconnect();
  observedWidth = scroller.clientWidth;
  observer = new ResizeObserver(() => {
    const w = scroller.clientWidth;
    if (!current || !lastState || w === observedWidth) return;
    observedWidth = w;
    const want = tailSlotsFor(w, current.steps.length);
    if (want === current.tailSlots) return;
    const scrollLeft = scroller.scrollLeft;
    const next = build(current.session, want, current.verdictLabel, false);
    update(lastState);
    next.scrollLeft = scrollLeft;
    watchSize(next);
  });
  observer.observe(scroller);
}

export function mount(el, handlers) {
  root = el;
  onSelect = handlers.onSelect;
}

export function render(state) {
  lastState = state;
  const session = state.sessions[state.activeSessionIndex];
  if (!session) {
    if (observer) observer.disconnect();
    current = null;
    root.replaceChildren();
    return;
  }
  const verdictLabel = session.export.verdict.verdict;
  if (!current || current.session !== session || current.verdictLabel !== verdictLabel) {
    const draw = !reducedMotion() && drawnSession !== session;
    drawnSession = session;
    let scroller = build(session, tailSlotsFor(estimatedWidth(), session.steps.length), verdictLabel, draw);
    // The scroll area now has its real width; the estimate may be a slot short.
    const real = tailSlotsFor(scroller.clientWidth, session.steps.length);
    if (scroller.clientWidth > 0 && real > current.tailSlots) scroller = build(session, real, verdictLabel, draw);
    watchSize(scroller);
    lastScrolled = null;
  }
  update(state);

  if (state.selection !== lastScrolled) {
    lastScrolled = state.selection;
    if (state.selection !== null) {
      const sc = current.scroller;
      sc.scrollLeft = scrollLeftFor(state.selection, sc.clientWidth || estimatedWidth(), sc.scrollLeft);
    }
  }
}
