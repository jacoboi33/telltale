import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateText, validateExport } from '../js/validate.js';

const sampleText = readFileSync(
  fileURLToPath(new URL('./fixtures/legacy-median-fix.export.json', import.meta.url)),
  'utf8',
);
const sample = () => JSON.parse(sampleText);
const check = (obj, name) => validateText(JSON.stringify(obj), name);

test('valid export passes and returns the parsed object', () => {
  const r = validateText(sampleText, 'median-fix.export.json');
  assert.equal(r.ok, true);
  assert.equal(r.export.schema_version, 1);
  assert.equal(r.export.events.length, 15);
});

test('text that is not JSON names the file and the parse error', () => {
  const r = validateText('{"schema_version": ', 'broken.json');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'invalid_json');
  assert.equal(r.message, 'This file is not valid JSON');
  assert.equal(r.fileName, 'broken.json');
  assert.ok(r.detail.length > 0);
  let expected;
  try {
    JSON.parse('{"schema_version": ');
  } catch (e) {
    expected = e.message;
  }
  assert.equal(r.detail, expected);
});

test('missing members are listed by name', () => {
  const o = sample();
  delete o.session;
  delete o.verdict;
  const r = check(o, 'x.json');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'not_export');
  assert.equal(r.message, 'This file is not a Tell-Tale export');
  assert.deepEqual(r.missing, ['session', 'verdict']);
  assert.match(r.detail, /session, verdict/);
});

test('valid JSON that is not an object lists every member as missing', () => {
  for (const text of ['[]', '42', 'null', '"x"']) {
    const r = validateText(text, 'x.json');
    assert.equal(r.ok, false, text);
    assert.equal(r.kind, 'not_export', text);
    assert.deepEqual(r.missing, ['schema_version', 'session', 'events', 'verdict']);
  }
});

test('unsupported version number reports found and supported versions', () => {
  const o = sample();
  o.schema_version = 2;
  const r = check(o, 'x.json');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'unsupported_version');
  assert.equal(r.message, 'Unsupported export version 2');
  assert.match(r.detail, /found version 2/i);
  assert.match(r.detail, /supported version is 1/i);
  assert.match(r.detail, /Export again with a matching telltale version/);
});

test('non-numeric schema_version is not an export', () => {
  for (const v of ['1', null, true, {}, []]) {
    const o = sample();
    o.schema_version = v;
    const r = check(o, 'x.json');
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.equal(r.kind, 'not_export', JSON.stringify(v));
    assert.equal(r.message, 'This file is not a Tell-Tale export');
  }
});

test('events that is not an array is not an export', () => {
  const o = sample();
  o.events = {};
  const r = check(o, 'x.json');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'not_export');
});

test('empty events shows the session id and the instruction', () => {
  const o = sample();
  o.events = [];
  const r = check(o, 'x.json');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'no_events');
  assert.equal(r.message, 'This session has no events');
  assert.equal(r.sessionId, o.session.session_id);
  assert.match(r.detail, new RegExp(o.session.session_id));
  assert.match(r.detail, /Record a session with the Tell-Tale hooks, then export it/);
});

test('empty events without a session id says so instead of guessing', () => {
  const o = sample();
  o.events = [];
  delete o.session.session_id;
  const r = check(o, 'x.json');
  assert.equal(r.kind, 'no_events');
  assert.equal(r.sessionId, null);
  assert.match(r.detail, /unavailable/);
});

test('duplicate or out-of-order seq is rejected', () => {
  const dup = sample();
  dup.events[3].seq = dup.events[2].seq;
  const swapped = sample();
  [swapped.events[0], swapped.events[1]] = [swapped.events[1], swapped.events[0]];
  for (const o of [dup, swapped]) {
    const r = check(o, 'x.json');
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'bad_order');
    assert.equal(r.message, 'This export has events out of order or repeated');
  }
});

test('an event without an integer seq is not an export', () => {
  for (const bad of [{ }, null, 'x', { seq: '1' }, { seq: 1.5 }]) {
    const o = sample();
    o.events[2] = bad;
    const r = check(o, 'x.json');
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'not_export');
  }
});

test('validateExport takes an already parsed value and never throws', () => {
  const weird = [undefined, null, 0, NaN, '', [], {}, { events: null }, { schema_version: 1 }];
  for (const w of weird) {
    let r;
    assert.doesNotThrow(() => {
      r = validateExport(w, 'x.json');
    });
    assert.equal(r.ok, false);
    assert.equal(typeof r.message, 'string');
  }
  assert.equal(validateExport(sample(), 'x.json').ok, true);
});

test('validateText never throws on any string input', () => {
  for (const t of ['', ' ', '{', '\u0000', 'undefined', '{"a":1}', '[1,2']) {
    assert.doesNotThrow(() => validateText(t, 'x.json'));
  }
});
