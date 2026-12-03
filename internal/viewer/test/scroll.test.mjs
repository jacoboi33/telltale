// The page does not move on its own: selecting a step scrolls the monitor strip sideways and the
// evidence list inside its own box, never the window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nearestScroll } from '../js/scroll.js';
import { prop, rule } from './cssrules.mjs';

test('nearestScroll leaves a visible item alone', () => {
  assert.equal(nearestScroll(100, 30, 80, 200), 80);
  assert.equal(nearestScroll(80, 30, 80, 200), 80);
  assert.equal(nearestScroll(250, 30, 80, 200), 80);
});

test('nearestScroll moves the least that shows the item', () => {
  assert.equal(nearestScroll(20, 30, 80, 200), 20);
  assert.equal(nearestScroll(400, 30, 80, 200), 230);
});

test('nearestScroll shows the start of an item taller than the view', () => {
  assert.equal(nearestScroll(500, 300, 0, 200), 500);
  assert.equal(nearestScroll(0, 300, 100, 200), 0);
});

test('nearestScroll never goes below 0 and ignores an empty view', () => {
  assert.equal(nearestScroll(0, 10, 0, 100), 0);
  assert.equal(nearestScroll(-5, 10, 30, 100), 0);
  assert.equal(nearestScroll(50, 10, 0, 0), 50);
});

const jsDir = fileURLToPath(new URL('../js/', import.meta.url));
const sources = readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(jsDir + f, 'utf8')]);

test('no script scrolls the window: no scrollIntoView, scrollTo, scrollBy or window.scroll', () => {
  for (const [file, text] of sources) {
    const code = text.replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /scrollIntoView|\.scrollTo\s*\(|\.scrollBy\s*\(|window\s*\.\s*scroll|\bscroll(?:To|By)\s*\(|location\.hash\s*=/, file);
  }
});

test('every focus() call keeps the window where it is', () => {
  for (const [file, text] of sources) {
    for (const m of text.replace(/\/\/.*$/gm, '').matchAll(/\.focus\(([^)]*)\)/g)) {
      assert.match(m[1], /preventScroll:\s*true/, `${file}: ${m[0]}`);
    }
  }
});

test('the evidence list and the detail panel are scroll boxes with a maximum height', () => {
  for (const sel of ['.evidence-list', '.detail']) {
    assert.equal(prop(sel, 'max-height'), 'min(72vh, 760px)', sel);
    assert.match(prop(sel, 'overflow-y') ?? prop(sel, 'overflow') ?? '', /auto|scroll/, sel);
  }
  assert.match(rule('.evidence-list'), /position:\s*relative/, 'rows measure their offset from the list');
});

test('the detail panel is not sticky: it scrolls inside its own box', () => {
  for (const media of ['', '(min-width: 1000px)']) assert.doesNotMatch(rule('.detail', media), /position:\s*sticky/);
});

test('narrow screens: the list is at most 55vh and the detail follows at natural height', () => {
  assert.equal(prop('.evidence-list', 'max-height', '(max-width: 999px)'), '55vh');
  assert.equal(prop('.detail', 'max-height', '(max-width: 999px)'), 'none');
  assert.match(prop('.detail', 'overflow', '(max-width: 999px)') ?? 'visible', /visible/);
});

test('the scroll boxes use the dark thin scrollbars of the rest of the page', () => {
  assert.match(prop('*', 'scrollbar-width'), /thin/);
  assert.match(rule('::-webkit-scrollbar'), /width:\s*10px/);
});
