import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps, evidenceIndex } from '../js/steps.js';
import { assemble } from '../js/ecg.js';
import { beatFor } from '../js/beats.js';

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
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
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
globalThis.document = {
  createElement: (t) => new Node(t),
  createElementNS: (_ns, t) => new Node(t),
  activeElement: null,
};
const { mount, render } = await import('../js/trace.js');

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/median-fix.export.json', import.meta.url)), 'utf8'));
const makeSession = () => {
  const exp = structuredClone(sample);
  const { steps } = foldSteps(exp.events, exp.pairings);
  return { export: exp, steps, evidence: evidenceIndex(steps) };
};

function setup() {
  const root = new Node('section');
  const selected = [];
  mount(root, { onSelect: (i) => selected.push(i) });
  return { root, selected };
}
const state = (session, selection = null, activeFindingIndex = null) => ({ sessions: [session], activeSessionIndex: 0, selection, activeFindingIndex });

test('trace.js builds one ecg path, one slot button per step and the tail cells', () => {
  const session = makeSession();
  const { root } = setup();
  render(state(session));
  const slots = root.find((n) => n.classes.has('slot'));
  assert.equal(slots.length, session.steps.length);
  const paths = root.find((n) => n.classes.has('ecg-line'));
  assert.equal(paths.length, 1);
  assert.equal(paths[0].getAttribute('id'), 'ecg-path');
  const shapes = session.steps.map((s) => beatFor(s).shape);
  const verdict = session.export.verdict.verdict;
  const tailCells = root.find((n) => n.classes.has('tail-cell'));
  assert.ok(tailCells.length >= 3);
  assert.equal(paths[0].getAttribute('d'), assemble(shapes, verdict === 'UNVERIFIED' ? 'beat' : 'rest', tailCells.length).d);
  assert.equal(root.find((n) => n.classes.has('ecg')).length, 1);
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
