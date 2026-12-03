// Pure: the overview bar of a long session. Every step is a thin tick coloured by what it is, a
// bracket shows the part of the strip in view, and the bar is a slider over the strip. No DOM.
import { testOutcome, isChange } from './outcome.js';

export const OVERVIEW_HEIGHT = 18;
/** The arrow keys move the strip by this many steps. */
export const KEY_STEP = 10;

const PRIORITY = ['fail', 'guard', 'change', 'pass', 'rest'];

/** `fail`, `pass`, `change`, `guard` or `rest`. */
export function tickClass(step) {
  if (step.kind === 'guard') return 'guard';
  const outcome = testOutcome(step);
  if (outcome === 'failed') return 'fail';
  if (outcome === 'passed') return 'pass';
  if (isChange(step)) return 'change';
  return 'rest';
}

/** The width of a tick in px: the bar's width shared by the steps, between 2 and 4. */
export function tickWidth(count, barWidth) {
  if (count <= 0) return 4;
  return Math.min(4, Math.max(2, barWidth / count));
}

/**
 * The ticks of a bar `barWidth` px wide: `{ width, ticks: [{ x, cls, first, last }] }`. `x` is the
 * left edge in px, `first` and `last` the step indexes the tick stands for. When the steps do not
 * fit at 2 px each they share ticks, and a tick takes the most telling class of its steps.
 */
export function overviewModel(steps, barWidth) {
  const count = steps.length;
  const width = tickWidth(count, barWidth);
  const classes = steps.map(tickClass);
  const slots = Math.max(1, Math.min(count, Math.floor(barWidth / width)));
  const room = Math.max(0, barWidth - width);
  const ticks = [];
  for (let k = 0; k < slots && count > 0; k++) {
    const first = Math.floor((k * count) / slots);
    const last = Math.max(first, Math.floor(((k + 1) * count) / slots) - 1);
    let best = 'rest';
    for (let i = first; i <= last; i++) if (PRIORITY.indexOf(classes[i]) < PRIORITY.indexOf(best)) best = classes[i];
    ticks.push({ x: slots === 1 ? 0 : (k / (slots - 1)) * room, cls: best, first, last });
  }
  return { width, ticks };
}

/** True when the strip is wider than the monitor (a pixel of rounding is not wider). */
export function needsOverview(scrollWidth, clientWidth) {
  return clientWidth > 0 && scrollWidth > clientWidth + 1;
}

/** The part of the strip in view, as fractions of its width. */
export function bracketFor(scrollLeft, clientWidth, scrollWidth) {
  if (scrollWidth <= 0) return { left: 0, width: 1 };
  const width = Math.min(1, clientWidth / scrollWidth);
  const left = Math.min(1 - width, Math.max(0, scrollLeft / scrollWidth));
  return { left, width };
}

/** The scrollLeft that centres the view on `fraction` of the strip. */
export function scrollForFraction(fraction, scrollWidth, clientWidth) {
  const max = Math.max(0, scrollWidth - clientWidth);
  return Math.min(max, Math.max(0, fraction * scrollWidth - clientWidth / 2));
}

/** Index of the first step in view. */
export function firstStepAt(scrollLeft, slotWidth) {
  return slotWidth > 0 ? Math.max(0, Math.floor(scrollLeft / slotWidth)) : 0;
}

/** The scrollLeft that puts step `index` at the left edge of the view. */
export function scrollForStep(index, slotWidth, scrollWidth, clientWidth) {
  const max = Math.max(0, scrollWidth - clientWidth);
  return Math.min(max, Math.max(0, index * slotWidth));
}

/** The first step in view after a key, or null for a key the slider does not use. */
export function sliderMove(key, first, count) {
  if (count <= 0) return null;
  const last = count - 1;
  const clamp = (n) => Math.min(last, Math.max(0, n));
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(first + KEY_STEP);
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(first - KEY_STEP);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/** The slider's value for the steps in view (indexes `first` to `last`) of `count`. */
export function sliderValue(first, last, count) {
  const text = last > first ? `steps ${first + 1} to ${last + 1} of ${count}` : `step ${first + 1} of ${count}`;
  return { now: first + 1, min: 1, max: count, text };
}
