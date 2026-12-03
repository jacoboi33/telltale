import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SLOT_WIDTH,
  PLOT_HEIGHT,
  BASELINE_Y,
  TAIL_MIN_SLOTS,
  WAVES,
  TAIL_SHAPES,
  waveFor,
  tailSlotsFor,
  layoutFor,
  MAX_SLOT_WIDTH,
  assemble,
  scrollLeftFor,
} from '../js/ecg.js';
import { SHAPES } from '../js/beats.js';
import { mulberry32, int, pick } from './rng.mjs';

const EXPECTED = {
  prompt: [[0, 0], [14, 0], [21, -5.4], [28, -9.9], [35, -12.9], [42, -14], [49, -12.9], [56, -9.9], [63, -5.4], [70, 0], [84, 0]],
  'session-start': [[0, 0], [28, 0], [28, -24], [28, 0], [84, 0]],
  'session-end': [[0, 0], [56, 0], [56, -24], [56, 0], [84, 0]],
  read: [[0, 0], [34, 0], [42, -9], [50, 0], [84, 0]],
  command: [[0, 0], [14, 0], [19, -34], [45, -34], [50, 0], [84, 0]],
  'command-fail': [[0, 0], [14, 0], [19, -34], [45, -34], [50, 0], [56, 20], [66, 20], [72, 0], [84, 0]],
  'test-pass': [[0, 0], [24, 0], [29, 8], [38, -88], [47, 14], [52, 0], [84, 0]],
  'test-fail': [[0, 0], [12, 0], [16, 8], [22, -80], [27, -24], [32, -70], [38, 52], [43, -14], [48, 30], [54, 0], [84, 0]],
  'test-unknown': [[0, 0], [24, 0], [29, 8], [38, -84], [46, -84, 1], [55, 14], [60, 0], [84, 0]],
  'edit-applied': [[0, 0], [24, 0], [30, 30], [38, -46], [44, 0], [84, 0]],
  'edit-cancelled': [[0, 0], [24, 0], [26, 10], [27, 15, 1], [30, 30], [31.9, 12], [32.7, 4, 1], [34.6, -14], [35.5, -22, 1], [38, -46], [40.6, -26], [41.7, -18, 1], [43.5, -4], [44, 0, 1], [84, 0]],
  stop: [[0, 0], [24, 0], [28, -16], [50, -16], [50, -34], [50, 0], [84, 0]],
  guard: [[0, 0], [24, 0], [33, -26], [42, -12], [51, -26], [60, 0], [84, 0]],
  'unpaired-pre': [[0, 0], [20, 0], [28, -14], [50, -14], [56, 0, 1], [84, 0]],
  'unpaired-post': [[0, 0], [34, -14, 1], [56, -14], [64, 0], [84, 0]],
  other: [[0, 0], [84, 0]],
  'change-command': [[0, 0], [10, 0], [14, 22], [19, -36], [24, 0], [28, 0], [32, -34], [56, -34], [60, 0], [84, 0]],
  'change-command-fail': [[0, 0], [6, 0], [10, 22], [15, -36], [20, 0], [22, 0], [26, -34], [44, -34], [48, 0], [52, 20], [62, 20], [68, 0], [84, 0]],
  'change-test-pass': [[0, 0], [18, 0], [22, 26], [28, -40], [34, 0], [38, 0], [43, 8], [52, -88], [61, 14], [66, 0], [84, 0]],
  'change-test-fail': [[0, 0], [2, 0], [6, 22], [11, -36], [16, 0], [18, 0], [22, 8], [28, -80], [33, -24], [38, -70], [44, 52], [49, -14], [54, 30], [60, 0], [84, 0]],
  'change-test-unknown': [[0, 0], [18, 0], [22, 26], [28, -40], [34, 0], [38, 0], [43, 8], [52, -84], [60, -84, 1], [67, 14], [72, 0], [84, 0]],
  'tail-beat': [[0, 0], [8, 0], [12, -6], [16, 0], [26, 0], [30, 8], [35, -58], [40, 12], [44, 0], [54, 0], [60, -10], [66, -14], [72, -10], [78, 0], [84, 0]],
  'tail-rest': [[0, 0], [84, 0]],
};

const ALL = Object.keys(EXPECTED);
const gapOf = (p) => (p[2] === 1 ? 1 : 0);
const gapsIn = (id) => WAVES[id].points.filter((p) => gapOf(p)).length;
const minY = (id) => Math.min(...WAVES[id].points.map((p) => p[1]));
const maxY = (id) => Math.max(...WAVES[id].points.map((p) => p[1]));

test('constants match the design', () => {
  assert.equal(SLOT_WIDTH, 84);
  assert.equal(PLOT_HEIGHT, 160);
  assert.equal(BASELINE_Y, 100);
  assert.equal(TAIL_MIN_SLOTS, 4, 'a tail of at least four beats (Requirement 14)');
  assert.equal(MAX_SLOT_WIDTH, 132);
  assert.deepEqual(TAIL_SHAPES, ['tail-beat', 'tail-rest']);
});

for (const id of ALL) {
  test(`waveform points: ${id}`, () => {
    assert.deepEqual(WAVES[id].points, EXPECTED[id]);
    assert.ok(WAVES[id].cue.length > 0);
    assert.ok(['base', 'ok', 'bad', 'edit', 'muted'].includes(WAVES[id].tone));
  });
}

test('the table has exactly the 21 step shapes (16 plus 5 change shapes) and the two tail shapes', () => {
  assert.deepEqual(Object.keys(WAVES).sort(), ALL.sort());
  assert.equal(SHAPES.length, 21);
  for (const id of SHAPES) assert.ok(id in WAVES, id);
  assert.deepEqual(ALL.filter((id) => !SHAPES.includes(id)).sort(), ['tail-beat', 'tail-rest']);
});

test('tones and marks follow the table', () => {
  assert.equal(WAVES['test-pass'].tone, 'ok');
  assert.equal(WAVES['test-fail'].tone, 'bad');
  assert.equal(WAVES['command-fail'].tone, 'bad');
  assert.equal(WAVES.guard.tone, 'bad');
  assert.equal(WAVES['tail-beat'].tone, 'bad');
  assert.equal(WAVES['edit-applied'].tone, 'edit');
  assert.equal(WAVES['edit-cancelled'].tone, 'muted');
  assert.equal(WAVES.read.tone, 'base');
  assert.deepEqual(WAVES.other.marks, [{ type: 'circle', cx: 42, cy: 0, r: 3, class: 'other-dot' }]);
  assert.equal(WAVES.guard.marks.length, 3);
  assert.deepEqual(WAVES.guard.marks.map((m) => m.class), ['guard-heart', 'guard-ring guard-ring--1', 'guard-ring guard-ring--2']);
  assert.equal(WAVES.guard.marks[0].d, 'M0,8 C-14,-2 -9,-13 0,-6 C9,-13 14,-2 0,8 Z');
  assert.deepEqual([WAVES.guard.marks[1].r, WAVES.guard.marks[2].r], [16, 26]);
  for (const id of ALL.filter((x) => x !== 'guard' && x !== 'other')) assert.deepEqual(WAVES[id].marks, [], id);
});

test('Property 3: step shapes and tail shapes are pairwise different in points and marks', () => {
  const keys = ALL.map((id) => JSON.stringify({ p: WAVES[id].points, m: WAVES[id].marks }));
  assert.equal(new Set(keys).size, ALL.length);
  // Points alone: only tail-rest and other may coincide.
  const pointsOnly = ALL.map((id) => JSON.stringify(WAVES[id].points));
  assert.equal(new Set(pointsOnly).size, ALL.length - 1);
});

test('Property 4: every waveform is well formed', () => {
  for (const id of ALL) {
    const pts = WAVES[id].points;
    assert.deepEqual(pts[0].slice(0, 2), [0, 0], id);
    assert.deepEqual(pts.at(-1), [84, 0], id);
    assert.ok(!gapOf(pts[0]), id);
    for (let i = 0; i < pts.length; i++) {
      assert.ok(pts[i][0] >= 0 && pts[i][0] <= 84, id);
      assert.ok(pts[i][1] >= -90 && pts[i][1] <= 54, id);
      if (i > 0) assert.ok(pts[i][0] >= pts[i - 1][0], `${id} x order at ${i}`);
    }
  }
});

test('Property 5: heights follow the story', () => {
  const tests = ['test-pass', 'test-fail', 'test-unknown'];
  assert.ok(-minY('read') < -minY('prompt'));
  assert.ok(-minY('prompt') < -minY('command'));
  for (const t of tests) assert.ok(-minY('command') < -minY(t), t);
  assert.ok(maxY('test-fail') >= 48);
  assert.ok(maxY('test-pass') <= 14);
  assert.equal(gapsIn('test-unknown'), 1);
  assert.ok(WAVES['test-unknown'].points.find((p) => gapOf(p))[1] <= -80);
  const edit = WAVES['edit-applied'].points;
  const firstDown = edit.findIndex((p) => p[1] > 0);
  const firstUp = edit.findIndex((p) => p[1] < 0);
  assert.ok(firstDown >= 0 && firstUp > firstDown);
  assert.ok(gapsIn('edit-cancelled') >= 1);
  assert.equal(gapsIn('edit-applied'), 0);
  const cmd = WAVES.command.points;
  const fail = WAVES['command-fail'].points;
  assert.deepEqual(fail.slice(0, cmd.length - 1), cmd.slice(0, -1));
  assert.ok(maxY('command-fail') > 0);
  assert.equal(maxY('command'), 0);
  assert.equal(gapsIn('command'), 0);
});

// The tone table of the five change shapes: the amber edit stroke, then the command's own colour.
const CHANGE_TONES = {
  'change-command': [[0, 'edit'], [26, 'base']],
  'change-command-fail': [[0, 'edit'], [22, 'bad']],
  'change-test-pass': [[0, 'edit'], [36, 'ok']],
  'change-test-fail': [[0, 'edit'], [17, 'bad']],
  'change-test-unknown': [[0, 'edit'], [36, 'base']],
};

test('the change shapes carry a tone table: amber first, then the outcome colour', () => {
  for (const [id, tones] of Object.entries(CHANGE_TONES)) {
    assert.deepEqual(WAVES[id].tones, tones, id);
    assert.equal(WAVES[id].tone, tones[1][1], `${id} wave tone is the command's own colour`);
    assert.deepEqual(WAVES[id].marks, [], id);
  }
  for (const id of ALL.filter((x) => !(x in CHANGE_TONES))) assert.equal(WAVES[id].tones, undefined, id);
});

// Feature: viewer-design, Property 16: Combined waveforms stay well formed
test('Property 16: a change shape is the edit stroke followed by the command shape', () => {
  const edit = (id) => WAVES[id].points.filter((p) => p[0] <= WAVES[id].tones[1][0]);
  for (const id of Object.keys(CHANGE_TONES)) {
    const pts = WAVES[id].points;
    // The stroke goes down first (positive y) and then up (negative y), as the applied edit does.
    const e = edit(id);
    const down = e.findIndex((p) => p[1] > 0);
    const up = e.findIndex((p) => p[1] < 0);
    assert.ok(down >= 0 && up > down, `${id} biphasic edit stroke`);
    assert.equal(e.at(-1)[1], 0, `${id} the stroke returns to the baseline before the command shape`);
    // The command's own shape follows inside the same slot and ends on the baseline.
    assert.ok(pts.at(-2)[0] <= 72, `${id} leaves a flat run at the end`);
    assert.equal(gapsIn(id), id === 'change-test-unknown' ? 1 : 0, id);
  }
  const others = ALL.filter((x) => !(x in CHANGE_TONES));
  for (const id of Object.keys(CHANGE_TONES)) {
    for (const o of others) assert.notDeepEqual(WAVES[id].points, WAVES[o].points, `${id} vs ${o}`);
  }
  assert.ok(-minY('change-test-pass') >= 80 && -minY('change-test-fail') >= 80);
  assert.ok(maxY('change-test-fail') >= 48 && maxY('change-command-fail') > 0);
  assert.ok(WAVES['change-command'].points.filter((p) => p[0] > 26).every((p) => p[1] <= 0), 'the pulse of a plain command change has no dip');
  assert.ok(WAVES['change-command-fail'].points.filter((p) => p[0] > 50).some((p) => p[1] > 0), 'a failing command change keeps its dip');
});

test('waveFor returns the entry, and the "other" entry for an unknown id', () => {
  assert.equal(waveFor('read'), WAVES.read);
  assert.equal(waveFor('no-such-shape'), WAVES.other);
});

const SAMPLE8 = ['session-start', 'prompt', 'read', 'edit-applied', 'test-fail', 'edit-applied', 'test-pass', 'stop'];

test('assemble on eight sample shapes with a rest tail of 3', () => {
  const a = assemble(SAMPLE8, 'rest', 3);
  assert.equal(a.width, 924);
  assert.equal(a.height, 160);
  assert.deepEqual(a.points[0], { x: 0, y: 100, gap: 0 });
  assert.deepEqual(a.points.at(-1), { x: 924, y: 100, gap: 0 });
  assert.ok(a.d.startsWith('M0,100'));
  assert.equal((a.d.match(/M/g) || []).length, 1 + a.gapCount);
  assert.equal(a.gapCount, 0);
  assert.equal(a.slots.length, 11);
  assert.deepEqual(a.slots[0], { shape: 'session-start', x0: 0, x1: 84, tone: 'base' });
  assert.deepEqual(a.slots[10], { shape: 'tail-rest', x0: 840, x1: 924, tone: 'base' });
  assert.deepEqual(a.tail, { kind: 'rest', x0: 672, x1: 924 });
  assert.equal(a.toneStops.length, 22);
  assert.deepEqual(a.toneStops.slice(0, 2), [{ offset: 0, tone: 'base' }, { offset: 84 / 924, tone: 'base' }]);
  assert.equal(a.tailD, '');
});

test('assemble gives a change slot two tone segments with a hard edge at the split', () => {
  const a = assemble(['change-test-pass', 'read'], 'rest', 4);
  assert.equal(a.width, 6 * 84);
  assert.deepEqual(a.slots[0], { shape: 'change-test-pass', x0: 0, x1: 84, tone: 'ok' });
  const w = 6 * 84;
  assert.deepEqual(a.toneStops.slice(0, 4), [
    { offset: 0, tone: 'edit' },
    { offset: 36 / w, tone: 'edit' },
    { offset: 36 / w, tone: 'ok' },
    { offset: 84 / w, tone: 'ok' },
  ]);
  assert.deepEqual(a.toneStops.slice(4, 6), [{ offset: 84 / w, tone: 'base' }, { offset: 168 / w, tone: 'base' }]);
  const offsets = a.toneStops.map((t) => t.offset);
  assert.ok(offsets.every((o, i) => i === 0 || o >= offsets[i - 1]), 'offsets never decrease');
});

test('assemble writes numbers with at most one decimal and no repeated slot-boundary point', () => {
  const a = assemble(['prompt', 'other'], 'rest', 3);
  assert.equal(a.d, 'M0,100L14,100L21,94.6L28,90.1L35,87.1L42,86L49,87.1L56,90.1L63,94.6L70,100L84,100L168,100L252,100L336,100L420,100');
  const xs = a.points.map((p) => p.x);
  assert.equal(new Set(a.points.map((p) => `${p.x},${p.y}`)).size, a.points.length);
  assert.ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]));
});

test('assemble marks gap points with M and counts them', () => {
  const a = assemble(['test-unknown', 'edit-cancelled'], 'rest', 3);
  assert.equal(a.gapCount, gapsIn('test-unknown') + gapsIn('edit-cancelled'));
  assert.ok(a.d.includes('M46,16'));
  assert.equal((a.d.match(/M/g) || []).length, 1 + a.gapCount);
});

test('assemble with a beat tail gives tail points, tone bad and a tailD overlay', () => {
  const a = assemble(['read'], 'beat', 3);
  assert.equal(a.width, 336);
  assert.deepEqual(a.tail, { kind: 'beat', x0: 84, x1: 336 });
  assert.ok(a.tailD.startsWith('M84,100'));
  assert.ok(a.tailD.length > 0);
  assert.equal((a.tailD.match(/M/g) || []).length, 1);
  assert.deepEqual(a.slots.slice(1).map((s) => [s.shape, s.tone]), [['tail-beat', 'bad'], ['tail-beat', 'bad'], ['tail-beat', 'bad']]);
  assert.ok(a.d.endsWith('L336,100'));
});

// layoutFor: slots grow evenly up to 132 px when the slots and a tail of four beats fit; the tail
// takes the rest. When they do not fit, slots are 84 px, the tail is four beats and the strip scrolls.
test('layoutFor: fits, slots grow to share the spare width', () => {
  const l = layoutFor(1240, 8);
  assert.equal(l.fits, true);
  assert.equal(l.width, 1240);
  assert.ok(Math.abs(l.slotWidth - 1240 / 12) < 1e-9);
  assert.equal(l.tailSlots, 4);
  assert.ok(Math.abs(8 * l.slotWidth + l.tailWidth - 1240) < 1e-9);
  assert.ok(Math.abs(l.beatWidth - l.tailWidth / 4) < 1e-9);
});

test('layoutFor: slots stop growing at 132 px and the tail takes the rest', () => {
  const l = layoutFor(2000, 2);
  assert.equal(l.slotWidth, 132);
  assert.equal(l.width, 2000);
  assert.equal(l.tailWidth, 2000 - 264);
  assert.equal(l.tailSlots, 13);
  assert.ok(l.beatWidth >= 132 && l.beatWidth < 264);
});

test('layoutFor: not enough room means 84 px slots, four tail beats and a scrolling strip', () => {
  for (const [w, n] of [[300, 8], [1000, 8], [0, 3], [500, 40]]) {
    const l = layoutFor(w, n);
    assert.equal(l.fits, false, `${w}/${n}`);
    assert.equal(l.slotWidth, 84);
    assert.equal(l.tailSlots, 4);
    assert.equal(l.beatWidth, 84);
    assert.equal(l.width, (n + 4) * 84);
    assert.ok(l.width > w);
  }
  const edge = layoutFor(1008, 8);
  assert.equal(edge.fits, true, 'exactly enough room fits');
  assert.equal(edge.slotWidth, 84);
  assert.equal(edge.width, 1008);
});

test('tailSlotsFor is the tail of layoutFor', () => {
  assert.equal(tailSlotsFor(1240, 8), 4);
  assert.equal(tailSlotsFor(300, 8), 4);
  assert.equal(tailSlotsFor(2000, 2), 13);
});

// Feature: viewer-design, Property 15: The strip fits or scrolls
test('Property 15: the strip is as wide as the panel when it fits, and scrolls only when it does not (seeded)', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = mulberry32(seed);
    const w = int(rng, 0, 4000);
    const n = int(rng, 0, 80);
    const l = layoutFor(w, n);
    const msg = `seed ${seed} width ${w} steps ${n}`;
    const fits = (n + 4) * 84 <= w;
    assert.equal(l.fits, fits, msg);
    assert.equal(l.width, fits ? w : (n + 4) * 84, msg);
    assert.ok(l.slotWidth >= 84 && l.slotWidth <= 132, msg);
    assert.ok(l.tailSlots >= 4, msg);
    assert.ok(Math.abs(n * l.slotWidth + l.tailWidth - l.width) < 1e-6, `${msg} slots and tail make the strip`);
    assert.ok(Math.abs(l.tailSlots * l.beatWidth - l.tailWidth) < 1e-6, `${msg} beats make the tail`);
    assert.ok(l.beatWidth >= l.slotWidth - 1e-9, `${msg} a beat is at least a slot wide`);
    assert.ok(l.tailWidth >= 4 * l.slotWidth - 1e-6, `${msg} the tail is at least four slots`);
    if (fits && l.slotWidth < 132) assert.ok(Math.abs(l.slotWidth - w / (n + 4)) < 1e-9, `${msg} slots share the spare width evenly`);
    if (fits && l.slotWidth === 132) assert.ok(w / (n + 4) >= 132, msg);
  }
});

test('assemble stretches the waveforms to a wider slot and a wider tail beat', () => {
  const a = assemble(['read', 'command'], 'rest', 4, 126, 130);
  assert.equal(a.width, 2 * 126 + 4 * 130);
  assert.deepEqual(a.slots[0], { shape: 'read', x0: 0, x1: 126, tone: 'base' });
  assert.deepEqual(a.slots[2], { shape: 'tail-rest', x0: 252, x1: 382, tone: 'base' });
  assert.deepEqual(a.tail, { kind: 'rest', x0: 252, x1: 772 });
  assert.deepEqual(a.points[0], { x: 0, y: 100, gap: 0 });
  assert.deepEqual(a.points.at(-1), { x: 772, y: 100, gap: 0 });
  // the read blip peaks at slot x 42 of 84, which is 63 of 126
  assert.ok(a.points.some((p) => p.x === 63 && p.y === 91));
  const xs = a.points.map((p) => p.x);
  assert.ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]));
  assert.equal(a.toneStops.at(-1).offset, 1);
});

test('assemble with the default widths is unchanged', () => {
  assert.equal(assemble(['read'], 'rest', 3).d, assemble(['read'], 'rest', 3, 84, 84).d);
  assert.equal(assemble(['read'], 'rest', 3).width, 336);
});

test('scrollLeftFor keeps a visible slot and centres a hidden one', () => {
  assert.equal(scrollLeftFor(2, 400, 100), 100);
  assert.equal(scrollLeftFor(0, 400, 0), 0);
  assert.equal(scrollLeftFor(10, 400, 0), 10 * 84 + 42 - 200);
  assert.equal(scrollLeftFor(0, 400, 500), 0);
  assert.equal(scrollLeftFor(1, 1000, 900), 0);
});

function randomShapes(rng) {
  return Array.from({ length: int(rng, 0, 40) }, () => pick(rng, SHAPES));
}

test('Properties 1 and 2: the path never moves left; gaps are the only breaks', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const shapes = randomShapes(rng);
    const kind = pick(rng, ['beat', 'rest']);
    const tail = int(rng, 3, 30);
    const a = assemble(shapes, kind, tail);
    const msg = `seed ${seed}`;
    const width = (shapes.length + tail) * 84;
    assert.equal(a.width, width, msg);
    assert.deepEqual([a.points[0].x, a.points[0].y], [0, 100], msg);
    assert.deepEqual([a.points.at(-1).x, a.points.at(-1).y], [width, 100], msg);
    for (let i = 1; i < a.points.length; i++) assert.ok(a.points[i].x >= a.points[i - 1].x, `${msg} point ${i}`);
    for (let i = 0; i <= shapes.length + tail; i++) {
      const at = a.points.filter((p) => p.x === i * 84);
      assert.ok(at.length >= 1 && at.every((p) => p.y === 100), `${msg} boundary ${i}`);
    }
    const expectedGaps = [...shapes, ...Array(tail).fill(kind === 'beat' ? 'tail-beat' : 'tail-rest')].reduce(
      (n, id) => n + gapsIn(id),
      0,
    );
    assert.equal(a.gapCount, expectedGaps, msg);
    assert.equal((a.d.match(/M/g) || []).length, 1 + a.gapCount, msg);
    assert.equal((a.d.match(/[^ML\d.,-]/g) || []).length, 0, msg);
    assert.equal(a.toneStops.length, 2 * (shapes.length + tail + shapes.filter((id) => WAVES[id].tones).length), msg);
  }
});

test('Property 7: the tail always reaches the edge', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const w = int(rng, 0, 4000);
    const n = int(rng, 0, 80);
    const l = layoutFor(w, n);
    const msg = `seed ${seed} width ${w} steps ${n}`;
    assert.ok(tailSlotsFor(w, n) >= 4, msg);
    assert.ok(l.width >= w, msg);
    const a = assemble(Array(n).fill('read'), 'rest', l.tailSlots, l.slotWidth, l.beatWidth);
    assert.ok(Math.abs(a.width - l.width) < 1e-6, msg);
    assert.ok(Math.abs(a.points.at(-1).x - l.width) < 0.1, `${msg} the line reaches the right edge`);
  }
});

test('scrollLeftFor with a wider slot', () => {
  assert.equal(scrollLeftFor(2, 400, 0, 132), 0);
  assert.equal(scrollLeftFor(10, 400, 0, 132), 10 * 132 + 66 - 200);
  assert.equal(scrollLeftFor(3, 400, 300, 100), 300, 'slot 3 spans 300 to 400 and is fully visible');
});

test('scrollLeftFor never returns below 0 and always shows the slot', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const vw = int(rng, 100, 1500);
    const idx = int(rng, 0, 60);
    const cur = int(rng, 0, 5000);
    const r = scrollLeftFor(idx, vw, cur);
    const msg = `seed ${seed}`;
    assert.ok(r >= 0, msg);
    if (idx * 84 >= cur && (idx + 1) * 84 <= cur + vw) assert.equal(r, cur, msg);
    else assert.ok(r <= idx * 84 && (idx + 1) * 84 <= r + vw || r === 0, msg);
  }
});
