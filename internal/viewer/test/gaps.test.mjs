// Tests for behaviour that had none: the key map and its legend, the announcement with nothing
// selected, the address when the view did not change, and a project session that fails to load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { actionFor, KEY_LEGEND, KEY_MAP } from '../js/keyboard.js';
import { CONTROLS } from '../js/nav.js';
import { announcement } from '../js/evidence.js';
import { linkUpdate, viewLink } from '../js/link.js';
import { loadServerSession } from '../js/loader.js';
import { errorLines } from '../js/errors.js';

const body = { tagName: 'BODY', closest: () => null };
const press = (key) => actionFor({ key, target: body });

test('every key of the map gives its action, and no other key gives one', () => {
  const want = {
    ArrowRight: 'next', ArrowDown: 'next', j: 'next',
    ArrowLeft: 'prev', ArrowUp: 'prev', k: 'prev',
    Home: 'first', End: 'last', t: 'testRun', e: 'edit',
  };
  assert.deepEqual(KEY_MAP, want);
  for (const [key, action] of Object.entries(want)) assert.equal(press(key), action, key);
  for (const key of ['J', 'T', 'Enter', ' ', 'Tab', 'PageDown', 'ArrowRightx', '', 'constructor', '__proto__']) {
    assert.equal(press(key), null, JSON.stringify(key));
  }
});

test('the legend and the map agree: each legend line names the keys of its action and every key is listed once', () => {
  const labelToAction = Object.fromEntries(CONTROLS.map((c) => [c.label, c.action]));
  const listed = [];
  for (const line of KEY_LEGEND) {
    const action = labelToAction[line.action];
    assert.ok(action, `legend action "${line.action}" is not a control`);
    for (const key of line.keys.split(', ')) {
      assert.equal(press(key), action, `legend says ${key} is "${line.action}"`);
      listed.push(key);
    }
  }
  assert.deepEqual([...listed].sort(), Object.keys(KEY_MAP).sort());
  assert.equal(new Set(listed).size, listed.length, 'a key is listed twice');
});

test('nothing selected is announced as nothing, never as a step', () => {
  for (const none of [null, undefined]) assert.equal(announcement(none), '');
});

test('the address is not written when the view has not changed', () => {
  assert.equal(linkUpdate('', '', { sample: null, step: null }), null);
  assert.equal(linkUpdate('?sample=caught', '#step=4', { sample: 'caught', step: 4 }), null);
  assert.equal(linkUpdate('?motion=off&sample=caught', '', { sample: 'caught', step: null }), null, 'other parameters keep their place');
});

test('the address is written when the sample or the step changed, and cleared when none is left', () => {
  assert.equal(linkUpdate('?sample=caught', '#step=4', { sample: 'caught', step: 5 }), '?sample=caught#step=5');
  assert.equal(linkUpdate('', '', { sample: 'proven', step: null }), '?sample=proven');
  assert.equal(linkUpdate('?sample=proven', '#step=2', { sample: null, step: null }), '');
  assert.equal(linkUpdate('?sample=proven', '', { sample: 'proven', step: 3 }), viewLink('?sample=proven', { sample: 'proven', step: 3 }));
});

const fetchOf = (answer) => async () => answer();
const ok = (text) => ({ ok: true, status: 200, text: async () => text });

test('a project session that cannot be loaded gives an error the page can show, and no session', async () => {
  const cases = {
    'the request fails': fetchOf(() => {
      throw new TypeError('network error');
    }),
    'the server says 404': fetchOf(() => ({ ok: false, status: 404, text: async () => '' })),
    'the server says 500': fetchOf(() => ({ ok: false, status: 500, text: async () => 'oops' })),
    'the body cannot be read': fetchOf(() => ({ ok: true, status: 200, text: async () => { throw new Error('cut'); } })),
  };
  for (const [name, fetchFn] of Object.entries(cases)) {
    const r = await loadServerSession(fetchFn, 's1');
    assert.equal(r.ok, false, name);
    assert.equal(r.session, undefined, name);
    assert.equal(r.error.kind, 'session_failed', name);
    assert.deepEqual(errorLines(r.error), ['This session could not be loaded', 'The server did not return it', 'File: export.json'], name);
  }
});

test('a project session whose export is damaged is refused with the reason', async () => {
  for (const [name, text, kind] of [
    ['empty', '', 'invalid_json'],
    ['a web page', '<html>not json</html>', 'invalid_json'],
    ['truncated', '{"schema_version": 1, "events": [', 'invalid_json'],
    ['a null verdict', JSON.stringify({ schema_version: 1, session: {}, events: [{ seq: 1, kind: 'prompt' }], verdict: null }), 'not_export'],
  ]) {
    const r = await loadServerSession(fetchOf(() => ok(text)), 's1');
    assert.equal(r.ok, false, name);
    assert.equal(r.error.kind, kind, name);
  }
});

test('a failed project session load changes nothing on screen but the error box', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const choose = app.slice(app.indexOf('const chooseProjectSession'), app.indexOf('export function select('));
  const failure = choose.slice(choose.indexOf('} else {'), choose.indexOf('render();'));
  assert.match(failure, /setError\(\[r\.error\]\)/);
  assert.doesNotMatch(failure, /state\.sessions|addSessions|setActiveSession/);
});

test('app.js writes the address only when linkUpdate says it changed', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /const next = linkUpdate\(/);
  assert.match(app, /if \(next !== null\) history\.replaceState/);
});
