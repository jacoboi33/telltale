import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseLink, prefersLessMotion, sampleIndex, sampleName, stepIndex, viewLink } from '../js/link.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

test('parseLink reads sample, step and motion', () => {
  assert.deepEqual(parseLink('?sample=caught&motion=off', '#step=7'), { sample: 'caught', step: 7, motionOff: true, tour: false });
});

test('parseLink with nothing in the address', () => {
  assert.deepEqual(parseLink('', ''), { sample: null, step: null, motionOff: false, tour: false });
});

test('parseLink ignores a bad step, an empty sample and any other motion value', () => {
  for (const hash of ['#step=0', '#step=x', '#step=1.5', '#step=-2', '#step=', '#step=3&x=1', '#other']) {
    assert.equal(parseLink('', hash).step, null, hash);
  }
  assert.equal(parseLink('?sample=', '').sample, null);
  assert.equal(parseLink('?motion=on', '').motionOff, false);
  assert.equal(parseLink('?motion=OFF', '').motionOff, false);
});

const entries = ['proven', 'untested', 'caught'].map((n) => ({ file: `${n}.export.json` }));

test('sampleIndex finds each bundled sample by name', () => {
  assert.equal(sampleIndex(entries, 'proven'), 0);
  assert.equal(sampleIndex(entries, 'untested'), 1);
  assert.equal(sampleIndex(entries, 'caught'), 2);
});

test('sampleIndex falls back to the first sample for an unknown name', () => {
  for (const name of ['nope', '', null, '../caught', 'caught.export.json', 'CAUGHT']) {
    assert.equal(sampleIndex(entries, name), 0, String(name));
  }
});

test('sampleIndex of an empty list is null', () => {
  assert.equal(sampleIndex([], 'caught'), null);
});

test('stepIndex finds a step by its number and is null when there is none', () => {
  const steps = [{ stepNumber: 1 }, { stepNumber: 2 }, { stepNumber: 5 }];
  assert.equal(stepIndex(steps, 5), 2);
  assert.equal(stepIndex(steps, 3), null);
  assert.equal(stepIndex(steps, null), null);
  assert.equal(stepIndex([], 1), null);
});

test('viewLink sets the sample and step and keeps other parameters', () => {
  assert.equal(viewLink('?motion=off', { sample: 'caught', step: 4 }), '?motion=off&sample=caught#step=4');
  assert.equal(viewLink('?sample=proven', { sample: 'caught', step: 4 }), '?sample=caught#step=4');
});

test('viewLink drops the sample for a session that is not a sample, and the hash without a step', () => {
  assert.equal(viewLink('?sample=proven&motion=off', { sample: null, step: null }), '?motion=off');
  assert.equal(viewLink('', { sample: null, step: null }), '');
});

test('sampleName strips .export.json and is null for any other file', () => {
  assert.equal(sampleName('caught.export.json'), 'caught');
  assert.equal(sampleName('export.json'), null);
  assert.equal(sampleName('.export.json'), null);
  assert.equal(sampleName(null), null);
});

test('app.js writes the address with replaceState only', () => {
  const app = read('js/app.js');
  assert.match(app, /history\.replaceState\(/);
  assert.doesNotMatch(app, /pushState/);
  assert.doesNotMatch(app, /location\.hash\s*=/);
  assert.doesNotMatch(app, /location\.(href|search)\s*=/);
});

test('app.js reads the link once and selects the linked step', () => {
  const app = read('js/app.js');
  assert.match(app, /parseLink\(location\.search, location\.hash\)/);
  assert.match(app, /stepIndex\(/);
});

const root = (off) => ({ getAttribute: (n) => (n === 'data-motion' && off ? 'off' : null) });
const media = (matches) => () => ({ matches });

test('prefersLessMotion: the attribute alone, the media query alone, neither', () => {
  assert.equal(prefersLessMotion(root(true), media(false)), true);
  assert.equal(prefersLessMotion(root(false), media(true)), true);
  assert.equal(prefersLessMotion(root(false), media(false)), false);
  assert.equal(prefersLessMotion(root(false), undefined), false);
});

test('styles.css switches animation and transition off under data-motion="off"', () => {
  const css = read('styles.css');
  const block = css.match(/:root\[data-motion="off"\] \*[^{]*\{([^}]*)\}/);
  assert.ok(block, 'the rule is missing');
  assert.match(block[1], /animation:\s*none\s*!important/);
  assert.match(block[1], /transition:\s*none\s*!important/);
});

test('trace.js asks prefersLessMotion and app.js sets data-motion', () => {
  assert.match(read('js/trace.js'), /prefersLessMotion\(/);
  assert.match(read('js/app.js'), /setAttribute\('data-motion', 'off'\)/);
});
