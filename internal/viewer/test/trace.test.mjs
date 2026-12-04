import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemble, layoutFor } from '../js/ecg.js';
import { beatFor } from '../js/beats.js';
import { sample as loadSample, sessionOf, fixture } from './fixtures.mjs';

// A small fake DOM: enough for trace.js, which builds with createElement(NS),
// setAttribute, append and textContent only.
class Node {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.classes = new Set();
    this.textContent = '';
    this.scrollLeft = 0;
    this.clientWidth = 0;
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      contains: (c) => this.classes.has(c),
    };
  }
  // The strip's laid-out width: set globally by a test, 0 (not laid out) otherwise.
  getBoundingClientRect() {
    return { width: globalThis.__stripWidth ?? 0 };
  }
  set className(v) {
    this.classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get className() {
    return [...this.classes].join(' ');
  }
  setAttribute(k, v) {
    if (k === 'class') this.className = v;
    this.attrs.set(k, String(v));
  }
  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  append(...n) {
    n.forEach((c) => { c.parent = this; });
    this.children.push(...n);
  }
  prepend(...n) {
    n.forEach((c) => { c.parent = this; });
    this.children.unshift(...n);
  }
  replaceChildren(...n) {
    n.forEach((c) => { c.parent = this; });
    this.children = n;
  }
  replaceWith(n) {
    const at = this.parent.children.indexOf(this);
    n.parent = this.parent;
    this.parent.children[at] = n;
  }
  addEventListener(t, f) {
    this.listeners.set(t, f);
  }
  contains() {
    return false;
  }
  focus() {}
  find(pred, out = []) {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c.find(pred, out);
    }
    return out;
  }
}
// A ResizeObserver that tests fire by hand.
const observers = [];
globalThis.ResizeObserver = class {
  constructor(cb) {
    this.cb = cb;
    this.target = null;
    observers.push(this);
  }
  observe(t) {
    this.target = t;
  }
  disconnect() {
    this.target = null;
  }
};
globalThis.document = {
  createElement: (t) => new Node(t),
  createElementNS: (_ns, t) => new Node(t),
  activeElement: null,
};
const { mount, render } = await import('../js/trace.js');

const makeSession = () => sessionOf(structuredClone(loadSample()));
const layoutOf = (session, width = 0) => layoutFor(width > 0 ? width : (session.steps.length + 4) * 84, session.steps.length);
const pathFor = (session, layout) => assemble(session.steps.map((s) => beatFor(s).shape), session.export.verdict.verdict === 'UNVERIFIED' ? 'beat' : 'rest', layout.tailSlots, layout.slotWidth, layout.beatWidth).d;

function setup() {
  const root = new Node('section');
  const selected = [];
  mount(root, { onSelect: (i) => selected.push(i) });
  return { root, selected };
}
const state = (session, selection = null, activeFindingIndex = null) => ({ sessions: [session], activeSessionIndex: 0, selection, activeFindingIndex });

test('trace.js builds one ecg path, one slot button per step and one tail', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const slots = root.find((n) => n.classes.has('slot'));
  assert.equal(slots.length, session.steps.length);
  const paths = root.find((n) => n.classes.has('ecg-line'));
  assert.equal(paths.length, 1);
  assert.equal(paths[0].getAttribute('id'), 'ecg-path');
  assert.equal(root.find((n) => n.classes.has('tail')).length, 1);
  assert.equal(root.find((n) => n.classes.has('tail-cell')).length, 0);
  assert.equal(paths[0].getAttribute('d'), pathFor(session, layoutOf(session)));
  assert.equal(root.find((n) => n.classes.has('ecg')).length, 1);
});

test('the drawing follows the width the strip was laid out at', () => {
  globalThis.__stripWidth = 1500;
  try {
    const session = makeSession();
    const { root } = setup();
    render(state(session));
    const layout = layoutOf(session, 1500);
    assert.ok(layout.slotWidth > 84 && layout.slotWidth <= 132);
    assert.equal(root.find((n) => n.classes.has('ecg-line'))[0].getAttribute('d'), pathFor(session, layout));
    const svg = root.find((n) => n.classes.has('ecg'))[0];
    assert.equal(Number(svg.getAttribute('width')), 1500, 'the drawing is exactly as wide as the strip');
  } finally {
    delete globalThis.__stripWidth;
  }
});

test('a resize redraws only the line, in place and without the draw animation', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const slots = root.find((n) => n.classes.has('slot'));
  const first = root.find((n) => n.classes.has('ecg'))[0];
  const scroller = root.find((n) => n.classes.has('monitor-scroll'))[0];
  const watcher = observers.filter((o) => o.target === scroller).at(-1);
  assert.ok(watcher, 'the scroll area is observed');
  globalThis.__stripWidth = 1400;
  try {
    scroller.clientWidth = 1300;
    watcher.cb();
    const second = root.find((n) => n.classes.has('ecg'))[0];
    assert.notEqual(second, first, 'the drawing is replaced');
    assert.equal(root.find((n) => n.classes.has('ecg')).length, 1);
    assert.ok(!second.classes.has('ecg--draw'));
    assert.deepEqual(root.find((n) => n.classes.has('slot')), slots, 'the slot buttons stay');
    assert.equal(Number(second.getAttribute('width')), 1400);
    assert.equal(root.find((n) => n.classes.has('ecg-line'))[0].getAttribute('d'), pathFor(session, layoutOf(session, 1400)));
  } finally {
    delete globalThis.__stripWidth;
  }
});

test('a command that changed the code shows a pencil before its tag, an ordinary step does not', () => {
  const session = sessionOf(fixture('change-by-command'));
  const { root } = setup();
  render(state(session));
  const labels = root.find((n) => n.classes.has('tick-label'));
  assert.equal(labels.length, session.steps.length);
  const pencils = root.find((n) => n.classes.has('tick-pencil'));
  assert.equal(pencils.length, 1);
  assert.equal(pencils[0].textContent, '✎');
  assert.equal(pencils[0].getAttribute('aria-hidden'), 'true');
  const withPencil = labels.filter((l) => l.children.some((c) => c.classes.has('tick-pencil')));
  assert.equal(withPencil.length, 1);
  assert.deepEqual(withPencil[0].children.map((c) => c.textContent), ['✎', 'TEST']);
  assert.equal(root.find((n) => n.classes.has('slot'))[3].getAttribute('aria-label'), 'Step 4, test run, passed, exit code 0, changed 1 file');
});

test('selection updates aria-pressed in place and keeps the same slot elements', () => {
  const session = makeSession();
  const { root, selected } = setup();
  render(state(session));
  const before = root.find((n) => n.classes.has('slot'));
  render(state(session, 2));
  const after = root.find((n) => n.classes.has('slot'));
  assert.deepEqual(after, before);
  assert.deepEqual(after.map((s) => s.getAttribute('aria-pressed')), after.map((_, i) => (i === 2 ? 'true' : 'false')));
  after[3].listeners.get('click')();
  assert.deepEqual(selected, [3]);
});

test('the draw animation class is added on the first build of a session only', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const svg = root.find((n) => n.classes.has('ecg'))[0];
  assert.ok(svg.classes.has('ecg--draw'));
  svg.listeners.get('animationend')();
  assert.ok(!svg.classes.has('ecg--draw'));
  render(state(session, 1));
  assert.ok(!root.find((n) => n.classes.has('ecg'))[0].classes.has('ecg--draw'));
});

test('slot labels carry the finding number and each slot shows number, tag and glyph', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const slot = root.find((n) => n.classes.has('slot'))[0];
  assert.equal(slot.getAttribute('aria-label'), beatFor(session.steps[0]).accessibleName);
  const kinds = root.find((n) => n.classes.has('tick-kind'));
  assert.equal(kinds[0].textContent, beatFor(session.steps[0]).tag);
});

test('the group keeps its role and name, and the note carries the tail sentence', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const group = root.find((n) => n.getAttribute('role') === 'group')[0];
  assert.match(group.getAttribute('aria-label'), /^Heartbeat trace: \d+ steps?, verdict /);
  assert.ok(root.find((n) => n.classes.has('trace-note'))[0].textContent.length > 0);
});

test('trace.js writes no inline style', () => {
  const src = readFileSync(fileURLToPath(new URL('../js/trace.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, /\bstyle\s*=|\.style\b|innerHTML/);
});

// ---- The live mark (viewer-design task 58) ----

const recText = (root) => root.find((n) => n.classes.has('rec'))[0];

test('the monitor header shows the REC clock, "● LIVE" while the page follows the session, and the lost mark', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  assert.match(recText(root).textContent, /^● REC /);
  render({ ...state(session), liveStatus: 'live' });
  assert.equal(recText(root).textContent, '● LIVE');
  assert.ok(recText(root).classes.has('rec--live'));
  render({ ...state(session), liveStatus: 'lost' });
  assert.equal(recText(root).textContent, '● connection lost, retrying');
  assert.ok(recText(root).classes.has('rec--lost') && !recText(root).classes.has('rec--live'));
  render({ ...state(session), liveStatus: null });
  assert.match(recText(root).textContent, /^● REC /);
  assert.ok(recText(root).classes.has('rec') && !recText(root).classes.has('rec--live') && !recText(root).classes.has('rec--lost'));
});

test('changing the mark does not rebuild the strip', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const slot = root.find((n) => n.classes.has('slot'))[0];
  render({ ...state(session), liveStatus: 'live' });
  assert.equal(root.find((n) => n.classes.has('slot'))[0], slot);
});

test('a session loaded again keeps the strip where the person scrolled it; another session starts at the left', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session, 1));
  const scroller = () => root.find((n) => n.classes.has('monitor-scroll'))[0];
  scroller().scrollLeft = 300;
  const again = sessionOf(structuredClone(loadSample()));
  again.replaces = session;
  render(state(again, 1));
  assert.equal(scroller().scrollLeft, 300, 'the same selection and the same session: nothing moves');
  const other = sessionOf(structuredClone(loadSample()));
  render(state(other));
  assert.equal(scroller().scrollLeft, 0);
});
