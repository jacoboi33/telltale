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

// The page never scrolls on its own, with two exceptions. The guided tour: a step scrolls the part it is
// about into view (tourview.js), and Finish returns to the top of the page (app.js, loadFinal). And the
// page that follows a session: after it redraws, it puts the window back where the person had it, so a
// redraw never makes it jump (app.js, applyOutcome). The exceptions are named here so that no other
// script gains them.
const SCROLLS = /scrollIntoView|\.scrollTo\s*\(|\.scrollBy\s*\(|window\s*\.\s*scroll|\bscroll(?:To|By)\s*\(|location\.hash\s*=/;
const TOUR_SCROLLS = {
  'tourview.js': /first\.scrollIntoView\(\{ block: 'nearest', behavior: less \? 'auto' : 'smooth' \}\)/g,
  'app.js': /window\.scrollTo\(0, 0\)/g,
};
const LIVE_RESTORE = /window\.scrollTo\(scroll\.x, scroll\.y\)/g;

test('no script scrolls the window, except the two scrolls of the guided tour and the put-back after a live redraw', () => {
  for (const [file, text] of sources) {
    let code = text.replace(/\/\/.*$/gm, '');
    if (TOUR_SCROLLS[file]) {
      assert.equal((code.match(TOUR_SCROLLS[file]) ?? []).length, 1, `${file}: the tour's one scroll`);
      code = code.replace(TOUR_SCROLLS[file], '');
    }
    if (file === 'app.js') {
      assert.equal((code.match(LIVE_RESTORE) ?? []).length, 1, 'app.js: the one put-back after a live redraw');
      code = code.replace(LIVE_RESTORE, '');
    }
    assert.doesNotMatch(code, SCROLLS, file);
  }
});

// The guided tour returns focus to its button on Escape and End tour. There the window should follow
// the focus: a person who ends the tour far down the page sees where focus went.
test('every focus() call keeps the window where it is, except returning focus to the tour button', () => {
  for (const [file, text] of sources) {
    for (const m of text.replace(/\/\/.*$/gm, '').matchAll(/(\w*)\??\.focus\(([^)]*)\)/g)) {
      if (file === 'tourview.js' && m[1] === 'take' && m[2] === '') continue;
      assert.match(m[2], /preventScroll:\s*true/, `${file}: ${m[0]}`);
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
