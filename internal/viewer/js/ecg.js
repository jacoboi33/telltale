// Pure: waveforms of the heart monitor and the assembly of the one ECG path
// (design.md, "Waveforms" and "Assembling the one path"). No DOM.
// A waveform point is [x, y] or [x, y, 1] in slot-local pixels. y = 0 is the baseline,
// positive y is down. The third element 1 marks a gap: the segment ending at that point
// is not drawn.

export const SLOT_WIDTH = 84;
export const PLOT_HEIGHT = 160;
export const BASELINE_Y = 100;
export const TAIL_MIN_SLOTS = 4;
export const MAX_SLOT_WIDTH = 132;

// `tones` (optional) lists [x, tone] pairs: the line changes colour, with a hard edge, at each x.
// Without it the whole slot has `tone`.
const wave = (tone, cue, points, marks = [], tones = undefined) => (tones ? { tone, cue, points, marks, tones } : { tone, cue, points, marks });

const GUARD_MARKS = [
  { type: 'path', d: 'M0,8 C-14,-2 -9,-13 0,-6 C9,-13 14,-2 0,8 Z', tx: 42, ty: -44, class: 'guard-heart' },
  { type: 'circle', cx: 42, cy: -44, r: 16, class: 'guard-ring guard-ring--1' },
  { type: 'circle', cx: 42, cy: -44, r: 26, class: 'guard-ring guard-ring--2' },
];

export const WAVES = {
  prompt: wave('base', 'low rounded bump', [[0, 0], [14, 0], [21, -5.4], [28, -9.9], [35, -12.9], [42, -14], [49, -12.9], [56, -9.9], [63, -5.4], [70, 0], [84, 0]]),
  'session-start': wave('base', 'short vertical tick, left of centre', [[0, 0], [28, 0], [28, -24], [28, 0], [84, 0]]),
  'session-end': wave('base', 'short vertical tick, right of centre', [[0, 0], [56, 0], [56, -24], [56, 0], [84, 0]]),
  read: wave('base', 'small low blip', [[0, 0], [34, 0], [42, -9], [50, 0], [84, 0]]),
  command: wave('base', 'medium flat-topped pulse', [[0, 0], [14, 0], [19, -34], [45, -34], [50, 0], [84, 0]]),
  'command-fail': wave('bad', 'flat-topped pulse with a dip below the baseline', [[0, 0], [14, 0], [19, -34], [45, -34], [50, 0], [56, 20], [66, 20], [72, 0], [84, 0]]),
  'test-pass': wave('ok', 'tall clean spike between two small dips', [[0, 0], [24, 0], [29, 8], [38, -88], [47, 14], [52, 0], [84, 0]]),
  'test-fail': wave('bad', 'tall jagged double spike plunging far below the baseline', [[0, 0], [12, 0], [16, 8], [22, -80], [27, -24], [32, -70], [38, 52], [43, -14], [48, 30], [54, 0], [84, 0]]),
  'test-unknown': wave('base', 'tall spike with a gap at its tip', [[0, 0], [24, 0], [29, 8], [38, -84], [46, -84, 1], [55, 14], [60, 0], [84, 0]]),
  'edit-applied': wave('edit', 'sharp biphasic stroke, down first then up', [[0, 0], [24, 0], [30, 30], [38, -46], [44, 0], [84, 0]]),
  'edit-cancelled': wave('muted', 'the edit stroke as a dashed line', [[0, 0], [24, 0], [26, 10], [27, 15, 1], [30, 30], [31.9, 12], [32.7, 4, 1], [34.6, -14], [35.5, -22, 1], [38, -46], [40.6, -26], [41.7, -18, 1], [43.5, -4], [44, 0, 1], [84, 0]]),
  stop: wave('base', 'short raised plateau ending in a bar', [[0, 0], [24, 0], [28, -16], [50, -16], [50, -34], [50, 0], [84, 0]]),
  guard: wave('bad', 'heart glyph with two ripple rings on the line', [[0, 0], [24, 0], [33, -26], [42, -12], [51, -26], [60, 0], [84, 0]], GUARD_MARKS),
  'unpaired-pre': wave('base', 'rises and stops in mid-air', [[0, 0], [20, 0], [28, -14], [50, -14], [56, 0, 1], [84, 0]]),
  'unpaired-post': wave('base', 'starts in mid-air', [[0, 0], [34, -14, 1], [56, -14], [64, 0], [84, 0]]),
  other: wave('base', 'tiny dot on the baseline', [[0, 0], [84, 0]], [{ type: 'circle', cx: 42, cy: 0, r: 3, class: 'other-dot' }]),
  // A command that changed the code: the amber edit stroke, then the command's own shape.
  'change-command': wave('base', 'edit stroke, then a flat-topped pulse', [[0, 0], [10, 0], [14, 22], [19, -36], [24, 0], [28, 0], [32, -34], [56, -34], [60, 0], [84, 0]], [], [[0, 'edit'], [26, 'base']]),
  'change-command-fail': wave('bad', 'edit stroke, then a flat-topped pulse with a dip below the baseline', [[0, 0], [6, 0], [10, 22], [15, -36], [20, 0], [22, 0], [26, -34], [44, -34], [48, 0], [52, 20], [62, 20], [68, 0], [84, 0]], [], [[0, 'edit'], [22, 'bad']]),
  'change-test-pass': wave('ok', 'edit stroke, then a tall clean spike', [[0, 0], [18, 0], [22, 26], [28, -40], [34, 0], [38, 0], [43, 8], [52, -88], [61, 14], [66, 0], [84, 0]], [], [[0, 'edit'], [36, 'ok']]),
  'change-test-fail': wave('bad', 'edit stroke, then a tall jagged double spike', [[0, 0], [2, 0], [6, 22], [11, -36], [16, 0], [18, 0], [22, 8], [28, -80], [33, -24], [38, -70], [44, 52], [49, -14], [54, 30], [60, 0], [84, 0]], [], [[0, 'edit'], [17, 'bad']]),
  'change-test-unknown': wave('base', 'edit stroke, then a tall spike with a gap at its tip', [[0, 0], [18, 0], [22, 26], [28, -40], [34, 0], [38, 0], [43, 8], [52, -84], [60, -84, 1], [67, 14], [72, 0], [84, 0]], [], [[0, 'edit'], [36, 'base']]),
  'tail-beat': wave('bad', 'one heartbeat per slot (tail, UNVERIFIED)', [[0, 0], [8, 0], [12, -6], [16, 0], [26, 0], [30, 8], [35, -58], [40, 12], [44, 0], [54, 0], [60, -10], [66, -14], [72, -10], [78, 0], [84, 0]]),
  'tail-rest': wave('base', 'flat line (tail, VERIFIED, NO_CHANGES)', [[0, 0], [84, 0]]),
};

export const TAIL_SHAPES = ['tail-beat', 'tail-rest'];

export function waveFor(shape) {
  return Object.hasOwn(WAVES, shape) ? WAVES[shape] : WAVES.other;
}

/**
 * The widths the strip gets in a scroll area `viewportWidth` px wide with `stepCount` slots.
 * When the slots at 84 px and a tail of four beats fit, the strip is exactly as wide as the
 * area: the slots share the spare width evenly up to 132 px and the tail takes the rest. When
 * they do not fit, the slots are 84 px, the tail is four beats and the strip scrolls. The CSS
 * flex rules of `.slot` and `.tail` produce the same widths; this is the same rule in numbers,
 * for drawing the line.
 * @returns {{ fits: boolean, width: number, slotWidth: number, tailWidth: number,
 *             tailSlots: number, beatWidth: number }}
 */
export function layoutFor(viewportWidth, stepCount) {
  const need = (stepCount + TAIL_MIN_SLOTS) * SLOT_WIDTH;
  if (!(viewportWidth >= need)) {
    const tailWidth = TAIL_MIN_SLOTS * SLOT_WIDTH;
    return { fits: false, width: need, slotWidth: SLOT_WIDTH, tailWidth, tailSlots: TAIL_MIN_SLOTS, beatWidth: SLOT_WIDTH };
  }
  const slotWidth = Math.min(MAX_SLOT_WIDTH, viewportWidth / (stepCount + TAIL_MIN_SLOTS));
  const tailWidth = viewportWidth - stepCount * slotWidth;
  // The epsilon keeps four exact slots from reading as 3.9999999.
  const tailSlots = Math.max(TAIL_MIN_SLOTS, Math.floor(tailWidth / slotWidth + 1e-6));
  return { fits: true, width: viewportWidth, slotWidth, tailWidth, tailSlots, beatWidth: tailWidth / tailSlots };
}

export function tailSlotsFor(viewportWidth, stepCount) {
  return layoutFor(viewportWidth, stepCount).tailSlots;
}

// At most one decimal, no trailing zero.
const num = (n) => String(Math.round(n * 10) / 10);

function pathOf(points) {
  return points.map((p, i) => `${i === 0 || p.gap ? 'M' : 'L'}${num(p.x)},${num(p.y)}`).join('');
}

/**
 * @param {string[]} shapes Step shape ids in order
 * @param {'beat'|'rest'} tailKind
 * @param {number} tailSlots
 * @param {number} slotWidth width of a Step slot; waveforms are stretched sideways from 84 px
 * @param {number} beatWidth width of a tail beat
 */
export function assemble(shapes, tailKind, tailSlots, slotWidth = SLOT_WIDTH, beatWidth = slotWidth) {
  const tailShape = tailKind === 'beat' ? 'tail-beat' : 'tail-rest';
  const ids = [...shapes, ...Array.from({ length: tailSlots }, () => tailShape)];
  const widthOf = (i) => (i < shapes.length ? slotWidth : beatWidth);
  const width = shapes.length * slotWidth + tailSlots * beatWidth;
  const points = [];
  const slots = [];
  const toneStops = [];
  let x0 = 0;
  ids.forEach((id, i) => {
    const w = waveFor(id);
    const sw = widthOf(i);
    const k = sw / SLOT_WIDTH;
    const x1 = x0 + sw;
    slots.push({ shape: id, x0, x1, tone: w.tone });
    const segments = w.tones ?? [[0, w.tone]];
    segments.forEach(([from, tone], n) => {
      const to = n + 1 < segments.length ? segments[n + 1][0] : SLOT_WIDTH;
      toneStops.push({ offset: (x0 + from * k) / width, tone }, { offset: (x0 + to * k) / width, tone });
    });
    w.points.forEach((p, j) => {
      if (i > 0 && j === 0) return;
      points.push({ x: x0 + p[0] * k, y: BASELINE_Y + p[1], gap: p[2] === 1 ? 1 : 0 });
    });
    x0 = x1;
  });
  const tailX0 = shapes.length * slotWidth;
  const tailPoints = tailKind === 'beat' ? points.filter((p) => p.x >= tailX0) : [];
  return {
    d: pathOf(points),
    width,
    height: PLOT_HEIGHT,
    points,
    gapCount: points.filter((p) => p.gap).length,
    slots,
    tail: { kind: tailKind, x0: tailX0, x1: width },
    toneStops,
    tailD: pathOf(tailPoints),
  };
}

// New scrollLeft that shows the slot: unchanged when it is fully visible, else centred.
export function scrollLeftFor(slotIndex, viewportWidth, scrollLeft, slotWidth = SLOT_WIDTH) {
  const x0 = slotIndex * slotWidth;
  if (x0 >= scrollLeft && x0 + slotWidth <= scrollLeft + viewportWidth) return scrollLeft;
  return Math.max(0, x0 + slotWidth / 2 - viewportWidth / 2);
}
