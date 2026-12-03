import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { h, chipsNode } from '../js/dom.js';

// The smallest document that createElement needs: an element keeps what was set on it.
function fakeDocument() {
  return {
    createElement(tag) {
      const children = [];
      return { tag, className: '', textContent: '', children, append: (...c) => children.push(...c) };
    },
  };
}

beforeEach(() => {
  globalThis.document = fakeDocument();
});
afterEach(() => {
  delete globalThis.document;
});

test('h makes an element with a class and text, and sets neither when not given', () => {
  const a = h('span', 'chip', 'text');
  assert.deepEqual([a.tag, a.className, a.textContent], ['span', 'chip', 'text']);
  const b = h('div');
  assert.deepEqual([b.tag, b.className, b.textContent], ['div', '', '']);
  assert.equal(h('p', null, '').textContent, '');
  assert.equal(h('p', 'x', '<b>not markup</b>').textContent, '<b>not markup</b>');
});

test('chipsNode makes one span of chips with the tone and the unavailable class', () => {
  const node = chipsNode([
    { text: 'passed', tone: 'ok', unavailable: false },
    { text: 'exit unavailable', tone: 'muted', unavailable: true },
  ]);
  assert.equal(node.className, 'chips');
  assert.deepEqual(node.children.map((c) => c.className), ['chip chip--ok', 'chip chip--muted unavailable']);
  assert.deepEqual(node.children.map((c) => c.textContent), ['passed', 'exit unavailable']);
});

test('chipsNode gives null for no chips', () => {
  assert.equal(chipsNode([]), null);
});

test('the element helper and the chip builder exist once, in dom.js', () => {
  const dir = new URL('../js/', import.meta.url);
  const holders = (re) => readdirSync(dir).filter((f) => f.endsWith('.js') && re.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(holders(/^(?:export )?function h\(/m), ['dom.js']);
  assert.deepEqual(holders(/`chip chip--\$\{c\.tone\}/), ['dom.js']);
});

test('app.js has no local that shadows an import', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /const target = /);
});
