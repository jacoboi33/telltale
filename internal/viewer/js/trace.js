// DOM: the heart monitor. Built with createElement, createElementNS and setAttribute only;
// every string goes in as an attribute value or textContent.
import { flagsFor } from './verdict.js';
import { beatFor, tailFor, traceLabel } from './beats.js';
import { assemble, layoutFor, scrollLeftFor, PLOT_HEIGHT, SLOT_WIDTH } from './ecg.js';
import { formatClock } from './format.js';
import { prefersLessMotion } from './link.js';
import { isSameShown } from './sessions.js';
import { markFor } from './live.js';
import { overviewModel, needsOverview, bracketFor, scrollForFraction, firstStepAt, scrollForStep, sliderMove, sliderValue, OVERVIEW_HEIGHT } from './overview.js';

const SVG = 'http://www.w3.org/2000/svg';
const LONG_STRIP = 150;

let root = null;
let onSelect = () => {};
let current = null; // { session, verdictLabel, slots, strip, layout, ... } for the strip on screen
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

// The ECG drawing for the strip's measured width. The slots and the tail are laid out by CSS
// (flex), so the drawing follows the layout `layoutFor` computes for the same width.
function buildSvg(session, verdictLabel, layout, drawClass) {
  const rest = tailFor(verdictLabel).kind !== 'pulse';
  const a = assemble(current.beats.map((b) => b.shape), rest ? 'rest' : 'beat', layout.tailSlots, layout.slotWidth, layout.beatWidth);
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
    const centre = (slot.x1 - slot.x0) / SLOT_WIDTH;
    for (const m of current.beats[i].wave.marks) {
      if (m.type === 'circle') {
        marks.append(svgEl('circle', { class: m.class, cx: slot.x0 + m.cx * centre, cy: 100 + m.cy, r: m.r, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }));
      } else {
        marks.append(svgEl('path', { class: m.class, d: m.d, transform: `translate(${slot.x0 + m.tx * centre},${100 + m.ty})`, fill: 'currentColor' }));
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
  const label = htmlEl('span', 'tick-label');
  if (beat.changed) {
    const pencil = htmlEl('span', 'tick-pencil', '✎');
    pencil.setAttribute('aria-hidden', 'true');
    label.append(pencil);
  }
  label.append(htmlEl('span', 'tick-kind', beat.tag));
  tick.append(htmlEl('span', 'tick-num', String(step.stepNumber)), label, htmlEl('span', 'tick-glyph', beat.glyph));
  b.append(tick);
  b.addEventListener('click', () => onSelect(index));
  return b;
}

// The strip's width as laid out, or the estimate before the page has laid it out.
function measuredWidth(strip, stepCount) {
  const w = strip.getBoundingClientRect().width;
  return w > 0 ? w : Math.max(estimatedWidth(), (stepCount + 4) * SLOT_WIDTH);
}

// Draws the ECG for the strip as it is laid out now. `draw` adds the one-time reveal animation.
function drawEcg(draw) {
  const { strip, steps, session, verdictLabel } = current;
  const layout = layoutFor(measuredWidth(strip, steps.length), steps.length);
  current.layout = layout;
  const svg = buildSvg(session, verdictLabel, layout, draw);
  if (current.svg) current.svg.replaceWith(svg);
  else strip.prepend(svg);
  current.svg = svg;
}

// The overview bar: a slider over the strip, shown only when the strip is wider than the monitor.
function buildOverview() {
  const el = htmlEl('div', 'overview');
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', 'Session overview');
  el.setAttribute('aria-orientation', 'horizontal');
  el.tabIndex = 0;
  el.hidden = true;
  const seek = (event) => {
    const box = el.getBoundingClientRect();
    if (box.width <= 0) return;
    const sc = current.scroller;
    sc.scrollLeft = scrollForFraction((event.clientX - box.left) / box.width, sc.scrollWidth, sc.clientWidth);
  };
  el.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      // No active pointer to capture (a synthetic event): dragging still works while the pointer stays over the bar.
    }
    el.dataset.dragging = '';
    seek(event);
  });
  el.addEventListener('pointermove', (event) => {
    if ('dragging' in el.dataset) seek(event);
  });
  const stop = () => delete el.dataset.dragging;
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('keydown', (event) => {
    const sc = current.scroller;
    const first = firstStepAt(sc.scrollLeft, current.layout.slotWidth);
    const next = sliderMove(event.key, first, current.steps.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    sc.scrollLeft = scrollForStep(next, current.layout.slotWidth, sc.scrollWidth, sc.clientWidth);
  });
  return el;
}

// Redraws the ticks when the bar's width changed, and moves the bracket and the slider values.
function refreshOverview() {
  if (!current) return;
  const { overview: el, scroller, steps } = current;
  const show = needsOverview(scroller.scrollWidth, scroller.clientWidth);
  el.hidden = !show;
  if (!show) return;
  const width = el.clientWidth || scroller.clientWidth;
  if (current.overviewWidth !== width) {
    current.overviewWidth = width;
    const m = overviewModel(steps, width);
    const svg = svgEl('svg', { class: 'overview-svg', width, height: OVERVIEW_HEIGHT, viewBox: `0 0 ${width} ${OVERVIEW_HEIGHT}`, 'aria-hidden': 'true', focusable: 'false' });
    for (const t of m.ticks) {
      if (t.cls === 'guard') {
        svg.append(svgEl('path', { class: 'ov-guard', d: 'M0,2.5 A2.2,2.2 0 0 1 4,1.2 A2.2,2.2 0 0 1 8,2.5 C8,5 4,7.5 4,7.5 C4,7.5 0,5 0,2.5Z', transform: `translate(${Math.max(0, t.x + m.width / 2 - 4)},5)` }));
      } else {
        const tall = t.cls !== 'rest';
        svg.append(svgEl('rect', { class: `ov-${t.cls}`, x: t.x, y: tall ? 3 : 6, width: m.width, height: tall ? 12 : 6 }));
      }
    }
    current.bracket = svgEl('rect', { class: 'ov-bracket', y: 0.5, height: OVERVIEW_HEIGHT - 1 });
    svg.append(current.bracket);
    el.replaceChildren(svg);
  }
  const b = bracketFor(scroller.scrollLeft, scroller.clientWidth, scroller.scrollWidth);
  current.bracket.setAttribute('x', String(b.left * width));
  current.bracket.setAttribute('width', String(Math.max(6, b.width * width)));
  const first = Math.min(steps.length - 1, firstStepAt(scroller.scrollLeft, current.layout.slotWidth));
  const last = Math.min(steps.length - 1, firstStepAt(scroller.scrollLeft + scroller.clientWidth - 1, current.layout.slotWidth));
  const v = sliderValue(first, Math.max(first, last), steps.length);
  el.setAttribute('aria-valuemin', String(v.min));
  el.setAttribute('aria-valuemax', String(v.max));
  el.setAttribute('aria-valuenow', String(v.now));
  el.setAttribute('aria-valuetext', v.text);
}

function build(session, verdictLabel, draw) {
  const steps = session.steps;
  const tail = tailFor(verdictLabel);
  const rest = tail.kind !== 'pulse';
  const beats = steps.map(beatFor);

  const head = htmlEl('div', 'monitor-head');
  const clock = formatClock(session.export.session?.first_seen);
  // The mark's text and class are set in update(): "● LIVE" while the page follows the session.
  const rec = htmlEl('span', 'rec');
  head.append(rec, htmlEl('span', 'monitor-count', `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`));

  const strip = htmlEl('div', steps.length + 4 > LONG_STRIP ? 'strip strip--long' : 'strip');
  const group = htmlEl('div', 'slots');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', traceLabel(steps.length, verdictLabel));
  const slots = steps.map((s, i) => buildSlot(s, i, beats[i]));
  group.append(...slots);
  const tailCell = htmlEl('span', 'tail');
  if (tail.text !== '') tailCell.append(htmlEl('span', `tail-label ${rest ? 'tail-label--rest' : 'tail-label--beat'}`, rest ? 'at rest' : 'still beating'));
  group.append(tailCell);

  const scroller = htmlEl('div', 'monitor-scroll');
  current = { session, verdictLabel, clock, rec, steps, beats, slots, scroller, strip, svg: null, layout: null, overview: buildOverview(), overviewWidth: 0, bracket: null };
  scroller.addEventListener('scroll', refreshOverview);
  strip.append(group);
  scroller.append(strip);

  const panel = htmlEl('div', 'monitor-panel');
  panel.append(head, current.overview, scroller);
  root.replaceChildren(panel, htmlEl('p', 'trace-note', tail.text));
  drawEcg(draw);
  refreshOverview();
  return scroller;
}

// The monitor's first mark: the time the session started, or "● LIVE" while the page follows it.
function updateMark(status) {
  const mark = markFor(status);
  current.rec.textContent = mark ?? `● REC ${current.clock ?? 'unavailable'}`;
  current.rec.className = `rec${status === 'live' && mark ? ' rec--live' : status === 'lost' && mark ? ' rec--lost' : ''}`;
}

function update(state) {
  updateMark(state.liveStatus);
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
  return prefersLessMotion(document.documentElement, typeof matchMedia === 'function' ? matchMedia : undefined);
}

// When the panel is resized the CSS lays the slots out again; only the drawing is rebuilt, and
// without the reveal animation.
function watchSize(scroller) {
  if (typeof ResizeObserver !== 'function') return;
  if (observer) observer.disconnect();
  observedWidth = scroller.clientWidth;
  observer = new ResizeObserver(() => {
    const w = scroller.clientWidth;
    if (!current || !lastState || w === observedWidth) return;
    observedWidth = w;
    drawEcg(false);
    current.overviewWidth = 0;
    refreshOverview();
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
    // The same session loaded again (the page follows it): no new reveal, and the strip stays where the person left it.
    const again = current !== null && isSameShown(current.session, session);
    const left = again ? current.scroller.scrollLeft : 0;
    const draw = !reducedMotion() && !again && drawnSession !== session;
    drawnSession = session;
    const scroller = build(session, verdictLabel, draw);
    watchSize(scroller);
    if (again) scroller.scrollLeft = left;
    else lastScrolled = null;
  }
  update(state);

  if (state.selection !== lastScrolled) {
    lastScrolled = state.selection;
    if (state.selection !== null) {
      const sc = current.scroller;
      sc.scrollLeft = scrollLeftFor(state.selection, sc.clientWidth || estimatedWidth(), sc.scrollLeft, current.layout.slotWidth);
    }
  }
}
