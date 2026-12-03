import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLink, withoutTour, linkUpdate } from '../js/link.js';
import { actionFor } from '../js/keyboard.js';

test('?tour=1 asks for the tour, with or without a sample, a step or other parameters', () => {
  assert.equal(parseLink('?tour=1', '').tour, true);
  assert.deepEqual(parseLink('?tour=1&sample=untested', '#step=3'), { sample: 'untested', step: 3, motionOff: false, tour: true });
  assert.equal(parseLink('?motion=off&tour=1', '').tour, true);
  assert.equal(parseLink('?sample=caught', '').tour, false);
});

test('any other value of tour is no request', () => {
  for (const q of ['?tour=0', '?tour=', '?tour', '?tour=true', '?tour=11', '?tour=1x', '?TOUR=1']) {
    assert.equal(parseLink(q, '').tour, false, q);
  }
});

test('withoutTour drops only the tour parameter and keeps the rest in order', () => {
  assert.equal(withoutTour('?tour=1'), '');
  assert.equal(withoutTour('?tour=1&sample=caught'), '?sample=caught');
  assert.equal(withoutTour('?sample=caught&tour=1&motion=off'), '?sample=caught&motion=off');
  assert.equal(withoutTour('?sample=caught'), '?sample=caught');
  assert.equal(withoutTour(''), '');
});

test('withoutTour leaves a tour value that is not 1, so only the request is removed', () => {
  assert.equal(withoutTour('?tour=0&sample=caught'), '?tour=0&sample=caught');
});

test('an address with tour=1 keeps it through linkUpdate until withoutTour has taken it away', () => {
  assert.equal(linkUpdate('?tour=1', '', { sample: null, step: null }), null);
  assert.equal(linkUpdate('?tour=1', '', { sample: 'caught', step: 4 }), '?tour=1&sample=caught#step=4');
  assert.equal(linkUpdate(withoutTour('?tour=1&sample=caught'), '#step=4', { sample: 'caught', step: 4 }), null);
});

const at = (inside) => ({ tagName: 'BUTTON', closest: (sel) => (inside && sel === '[data-tour-card]' ? {} : null) });

test('the keyboard map does nothing while focus is inside the tour card and works outside it', () => {
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'j', 'k', 't', 'e', 'Home', 'End']) {
    assert.equal(actionFor({ key, target: at(true) }), null, `${key} inside`);
    assert.notEqual(actionFor({ key, target: at(false) }), null, `${key} outside`);
  }
});
