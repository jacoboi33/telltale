import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { carriesFiles, attachDrop } from '../js/picker.js';

const src = readFileSync(fileURLToPath(new URL('../js/picker.js', import.meta.url)), 'utf8');

function fakeDoc() {
  const listeners = {};
  return {
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
    fire(type, dataTransfer) {
      const event = { type, dataTransfer, prevented: false, preventDefault() { this.prevented = true; } };
      for (const fn of listeners[type] ?? []) fn(event);
      return event;
    },
  };
}
const files = { types: ['Files'], files: [{ name: 'a.json' }, { name: 'b.json' }] };
const text = { types: ['text/plain'], files: [] };

function setup() {
  const doc = fakeDoc();
  const veil = { hidden: true };
  const got = [];
  attachDrop(doc, veil, (f) => got.push(f));
  return { doc, veil, got };
}

test('carriesFiles is true only when the drag types include Files', () => {
  assert.equal(carriesFiles(files), true);
  assert.equal(carriesFiles(text), false);
  assert.equal(carriesFiles(undefined), false);
  assert.equal(carriesFiles({}), false);
});

test('dragging files shows the veil and prevents the default', () => {
  const { doc, veil } = setup();
  assert.equal(doc.fire('dragenter', files).prevented, true);
  assert.equal(veil.hidden, false);
  assert.equal(doc.fire('dragover', files).prevented, true);
});

test('dragging text never shows the veil and is not prevented', () => {
  const { doc, veil } = setup();
  assert.equal(doc.fire('dragenter', text).prevented, false);
  doc.fire('dragover', text);
  assert.equal(veil.hidden, true);
});

test('nested enter and leave events keep the veil until the drag leaves the page', () => {
  const { doc, veil } = setup();
  doc.fire('dragenter', files);
  doc.fire('dragenter', files);
  doc.fire('dragleave', files);
  assert.equal(veil.hidden, false);
  doc.fire('dragleave', files);
  assert.equal(veil.hidden, true);
});

test('dropping files hides the veil, prevents navigation and hands the files over', () => {
  const { doc, veil, got } = setup();
  doc.fire('dragenter', files);
  const e = doc.fire('drop', files);
  assert.equal(e.prevented, true);
  assert.equal(veil.hidden, true);
  assert.deepEqual(got, [files.files]);
  // The counter was reset: one enter and one leave now hides the veil again.
  doc.fire('dragenter', files);
  doc.fire('dragleave', files);
  assert.equal(veil.hidden, true);
});

test('dropping text is ignored', () => {
  const { doc, got } = setup();
  assert.equal(doc.fire('drop', text).prevented, false);
  assert.deepEqual(got, []);
});

test('the old drop area is gone and the Open a session file button exists', () => {
  assert.doesNotMatch(src, /drop-area/);
  assert.match(src, /Open a session file/);
});
