import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseLink, sampleIndex, stepIndex, viewLink } from '../js/link.js';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

test('parseLink reads sample, step and motion', () => {
  assert.deepEqual(parseLink('?sample=caught&motion=off', '#step=7'), { sample: 'caught', step: 7, motionOff: true });
});

test('parseLink with nothing in the address', () => {
  assert.deepEqual(parseLink('', ''), { sample: null, step: null, motionOff: false });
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
