import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { css, prop, rule } from './cssrules.mjs';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const html = read('index.html');
const app = read('js/app.js');
const picker = read('js/picker.js');
const view = read('js/tourview.js');

// --- the markup: one card, one invitation, both hidden until used ---

const tag = (re) => (html.match(re) ?? [])[0] ?? '';

test('the tour card is one static dialog that is not modal and is named by its title', () => {
  assert.equal((html.match(/id="tour-card"/g) ?? []).length, 1);
  const card = tag(/<section[^>]*id="tour-card"[^>]*>/);
  assert.match(card, /role="dialog"/);
  assert.match(card, /aria-modal="false"/);
  assert.match(card, /aria-labelledby="tour-title"/);
  assert.match(card, /\bdata-tour-card\b/);
  assert.match(card, /\bhidden\b/);
  assert.equal((html.match(/role="dialog"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /aria-modal="true"/);
});

test('the title can take focus without being a tab stop, and the live region is the existing one', () => {
  assert.match(tag(/<h2[^>]*id="tour-title"[^>]*>/), /tabindex="-1"/);
  assert.doesNotMatch(html.slice(html.indexOf('id="tour-card"')), /aria-live/, 'the card announces nothing itself');
  assert.match(html, /id="announce"[^>]*aria-live="polite"|aria-live="polite"[^>]*id="announce"/);
});

test('the card has a counter, a title, a text, a command list and the four buttons, all real buttons', () => {
  for (const id of ['tour-counter', 'tour-title', 'tour-text', 'tour-commands', 'tour-after', 'tour-aside']) assert.match(html, new RegExp(`id="${id}"`), id);
  for (const [id, label] of [['tour-back', 'Back'], ['tour-next', 'Next'], ['tour-restart', 'Restart'], ['tour-end', 'End tour']]) {
    assert.match(html, new RegExp(`<button type="button"[^>]*id="${id}"[^>]*>${label}</button>`), id);
  }
});

test('the invitation is a hidden card with the sentence and its two buttons, and keys stay out of it', () => {
  const invite = tag(/<section[^>]*id="tour-invite"[^>]*>/);
  assert.match(invite, /\bhidden\b/);
  assert.match(invite, /\bdata-tour-card\b/);
  assert.match(html, /New here\? Take the one-minute tour\./);
  assert.match(html, /<button type="button"[^>]*id="tour-invite-start"[^>]*>Start the tour<\/button>/);
  assert.match(html, /<button type="button"[^>]*id="tour-invite-dismiss"[^>]*>Not now<\/button>/);
});

test('the page still has no inline style, no new script and an unchanged content security policy', () => {
  assert.doesNotMatch(html, /\sstyle=/);
  assert.deepEqual(html.match(/<script\b[^>]*>/g), ['<script defer src="js/boot.js">', '<script type="module" id="app-module" src="js/app.js">']);
  assert.match(html, /content="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none';"/);
});

// --- the stylesheet ---

test('the card is docked at the bottom, centred and capped on a wide window, and full width on a narrow one', () => {
  assert.equal(prop('.tour-card', 'position'), 'fixed');
  assert.equal(prop('.tour-card', 'bottom'), '0');
  assert.equal(prop('.tour-card', 'left'), 'var(--s2)');
  assert.equal(prop('.tour-card', 'right'), 'var(--s2)');
  assert.equal(prop('.tour-card', 'margin'), '0 auto');
  assert.match(prop('.tour-card', 'max-width'), /^\d+px$/);
  assert.equal(prop('.tour-card', 'left', '(max-width: 699px)'), '0');
  assert.equal(prop('.tour-card', 'right', '(max-width: 699px)'), '0');
  assert.equal(prop('.tour-card', 'max-width', '(max-width: 699px)'), 'none');
});

test('the card is above the page but there is no veil: nothing else is blocked', () => {
  assert.ok(Number(prop('.tour-card', 'z-index')) > 0);
  assert.doesNotMatch(html, /tour-veil|tour-backdrop|tour-overlay/);
  assert.doesNotMatch(css, /tour-veil|tour-backdrop|tour-overlay/);
  assert.equal(prop('.tour-card', 'pointer-events'), null);
});

test('hidden cards are not shown, because their display is set by a class', () => {
  for (const sel of ['.tour-card[hidden]', '.tour-invite[hidden]', '.tour-commands[hidden]']) assert.match(rule(sel), /display:\s*none/, sel);
});

test('the lines after the commands are hidden when empty, and the last one is smaller than the text', () => {
  for (const sel of ['.tour-after[hidden]', '.tour-aside[hidden]']) assert.match(rule(sel), /display:\s*none/, sel);
  const px = (sel) => Number(String(prop(sel, 'font-size')).replace('px', ''));
  assert.ok(px('.tour-aside') > 0 && px('.tour-aside') < px('.tour-text'), 'the aside is smaller than the text');
  assert.ok(px('.tour-after') > 0 && px('.tour-after') <= px('.tour-text'));
  assert.match(rule('.tour-note'), /color:\s*var\(--muted\)/);
});

test('the invitation sits at the bottom, small, and never at the top where the verdict is', () => {
  assert.equal(prop('.tour-invite', 'position'), 'fixed');
  assert.equal(prop('.tour-invite', 'bottom'), 'var(--s2)');
  assert.equal(prop('.tour-invite', 'top'), null);
  assert.match(prop('.tour-invite', 'max-width'), /^\d+px$/);
  assert.equal(prop('.tour-invite', 'left', '(max-width: 699px)'), '0');
  assert.equal(prop('.tour-invite', 'bottom', '(max-width: 699px)'), '0');
});

test('buttons are at least 44 px tall: the card always, the header button on a touch screen', () => {
  assert.equal(prop('.tour-button', 'min-height'), '44px');
  assert.equal(prop('.take-tour', 'min-height', '(pointer: coarse)'), '44px');
});

test('the target of a step has a visible outline, room for the card below it, and a pulse that reduced motion removes', () => {
  assert.match(rule('.tour-target'), /outline:\s*3px solid var\(--focus\)/);
  assert.match(rule('.tour-target'), /scroll-margin/);
  assert.match(rule('.tour-target'), /animation:\s*tour-pulse/);
  const keyframes = css.indexOf('@keyframes tour-pulse');
  assert.ok(keyframes > 0 && keyframes < css.search(/@media\s*\(prefers-reduced-motion:\s*reduce\)/));
});

test('the page leaves room for the card while a tour is open', () => {
  assert.match(rule(':root.tour-open body'), /padding-bottom:\s*\d+px/);
  assert.match(rule(':root.tour-open body', '(max-width: 699px)'), /padding-bottom:\s*\d+px/);
});

// --- the header button and the module ---

test('the picker builds a "Take the tour" button after "Open a session file", hidden unless a tour can be taken', () => {
  assert.match(picker, /'Take the tour'/);
  assert.match(picker, /id = 'take-tour'/);
  assert.match(picker, /replaceChildren\(.*\bopen, tour, input\)/);
  assert.match(picker, /tour\.hidden = !canTour\(state\.samples\)/);
  assert.match(picker, /handlers\.onTour\(\)/);
});

test('the view paints with text, classes and attributes only, and finds its parts by id', () => {
  assert.match(view, /textContent/);
  assert.match(view, /classList/);
  assert.match(view, /hidden/);
  for (const id of ['tour-card', 'tour-title', 'tour-text', 'tour-counter', 'tour-commands', 'tour-after', 'tour-aside', 'tour-back', 'tour-next', 'tour-restart', 'tour-end', 'tour-invite', 'tour-invite-start', 'tour-invite-dismiss', 'take-tour', 'announce']) {
    assert.match(view, new RegExp(`'${id}'`), id);
  }
  assert.doesNotMatch(view, /\.style\b|setAttribute\(\s*['"]style/);
});

test('the view moves focus to the title when a step opens and ends on Escape with focus back on the button', () => {
  assert.match(view, /title\.focus\(\{ preventScroll: true \}\)/);
  assert.match(view, /event\.key !== 'Escape'/);
  assert.match(view, /flow\.end\(\{ focus: true \}\)/);
  assert.match(view, /const take = el\('take-tour'\);\s*if \(take\) take\.focus\(\);/);
});

test('the view scrolls the target into view smoothly only when motion is allowed, and the outline is a class', () => {
  assert.match(view, /prefersLessMotion\(document\.documentElement, typeof matchMedia === 'function' \? matchMedia : undefined\)/);
  assert.match(view, /behavior: less \? 'auto' : 'smooth'/);
  assert.match(view, /scrollIntoView/);
  assert.match(view, /'tour-target'/);
  assert.match(view, /'tour-open'/);
});

test('the view finds the outline targets after every render, because a render replaces the verdict', () => {
  for (const name of ['band', 'trace', 'detail', 'finding']) assert.match(view, new RegExp(`${name}:`), name);
  assert.match(view, /export function refresh\(/);
  assert.match(app, /tourview\.refresh\(\)/);
});

// --- the wiring in app.js ---

test('a sample, session or export chosen by hand ends the tour without moving focus', () => {
  assert.match(app, /onFiles: byHand\(openFiles\)/);
  assert.match(app, /onSession: byHand\(chooseSession\)/);
  assert.match(app, /onSample: byHand\(chooseSample\)/);
  assert.match(app, /onProjectSession: byHand\(chooseProjectSession\)/);
  assert.match(app, /const byHand = \(fn\) => \(\.\.\.args\) => \{\s*tourview\.endQuietly\(\);\s*return fn\(\.\.\.args\);\s*\};/);
});

test('the tour is not started by the page: only the button, the invitation and ?tour=1 start it', () => {
  assert.match(app, /onTour: \(\) => tourview\.start\(\)/);
  assert.match(app, /if \(link\.tour/);
  assert.match(app, /tourview\.mount\(/);
  assert.match(app, /tourview\.invite\(/);
});

test('the tour steps are shown through the functions a click uses', () => {
  assert.match(app, /selectStep: \(n\) => \{[^}]*select\(index\)/s);
  assert.match(app, /export async function showSample\(/);
  assert.match(app, /const chooseSample = guarded\(\(file\) => showSample\(file\), showFailure\)/);
});

// --- the documents ---

const doc = (p) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), 'utf8');

test('the README invites to the tour under "Try it without installing", before the next section', () => {
  const readme = doc('README.md');
  const section = readme.slice(readme.indexOf('## Try it without installing'), readme.indexOf('## Install'));
  assert.ok(section.includes('New here? Take the one-minute tour: https://jacoboi33.github.io/telltale/?tour=1'));
});

test('the viewer checklist lists the tour', () => {
  const checklist = doc('docs/viewer-checklist.md');
  assert.match(checklist, /## 11\. Guided tour/);
  for (const re of [/Take the tour/, /\?tour=1/, /Not now/, /Escape/, /prefers-reduced-motion|reduce motion/, /localStorage/, /Finish/, /telltale open/, /two cards|one card/]) {
    assert.match(checklist.slice(checklist.indexOf('## 11.')), re);
  }
});
