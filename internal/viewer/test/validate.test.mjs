import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
  assert.equal(r.message, 'This file is not a Tell-Tale session file');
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
  assert.equal(r.message, 'Unsupported session file version 2');
  assert.match(r.detail, /found version 2/i);
  assert.match(r.detail, /supported version is 1/i);
  assert.match(r.detail, /Save the file again with telltale export, using a matching telltale version/);
});

test('non-numeric schema_version is not a session file', () => {
  for (const v of ['1', null, true, {}, []]) {
    const o = sample();
    o.schema_version = v;
    const r = check(o, 'x.json');
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.equal(r.kind, 'not_export', JSON.stringify(v));
    assert.equal(r.message, 'This file is not a Tell-Tale session file');
  }
});

test('events that is not an array is not a session file', () => {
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
  assert.match(r.detail, /Record a session with the Tell-Tale hooks, then save it with telltale export/);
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
    assert.equal(r.message, 'This session file has events out of order or repeated');
  }
});

test('an event without an integer seq is not a session file', () => {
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

// V1: the renderer reads these members, so each is checked and a wrong one is named.
const damaged = (mutate) => {
  const o = sample();
  mutate(o);
  return check(o, 'x.json');
};

test('a verdict that is not an object is refused and named', () => {
  for (const v of [null, 'VERIFIED', 7, [], true]) {
    const r = damaged((o) => { o.verdict = v; });
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.equal(r.kind, 'not_export');
    assert.match(r.detail, /verdict is not an object/);
  }
});

test('a verdict label that is missing, not a string or unknown is refused and named', () => {
  for (const v of [undefined, null, 3, 'MAYBE', '']) {
    const r = damaged((o) => { o.verdict.verdict = v; });
    assert.equal(r.ok, false, String(v));
    assert.match(r.detail, /verdict\.verdict/);
  }
  for (const label of ['VERIFIED', 'UNVERIFIED', 'NO_CHANGES']) {
    assert.equal(damaged((o) => { o.verdict.verdict = label; }).ok, true, label);
  }
});

test('a verdict summary that is not a string is refused and named', () => {
  for (const v of [undefined, null, 4, {}]) {
    const r = damaged((o) => { o.verdict.summary = v; });
    assert.equal(r.ok, false, String(v));
    assert.match(r.detail, /verdict\.summary is not a string/);
  }
});

test('findings that are an object, null or missing are refused and named', () => {
  for (const v of [{}, null, undefined, 'none']) {
    const r = damaged((o) => { o.verdict.findings = v; });
    assert.equal(r.ok, false, String(v));
    assert.match(r.detail, /verdict\.findings is not an array/);
  }
});

test('a finding with a wrong member is refused with its index and member', () => {
  const cases = [
    ['rule_id', 5, /verdict\.findings\[0\]\.rule_id is not a string/],
    ['explanation', null, /verdict\.findings\[0\]\.explanation is not a string/],
    ['severity', undefined, /verdict\.findings\[0\]\.severity is not a string/],
    ['evidence', {}, /verdict\.findings\[0\]\.evidence is not an array/],
    ['evidence', null, /verdict\.findings\[0\]\.evidence is not an array/],
  ];
  for (const [member, value, re] of cases) {
    const r = damaged((o) => {
      o.verdict.findings = [{ rule_id: 'R', explanation: 'e', severity: 'error', evidence: [1], evidence_steps: [1] }];
      if (value === undefined) delete o.verdict.findings[0][member];
      else o.verdict.findings[0][member] = value;
    });
    assert.equal(r.ok, false, member);
    assert.match(r.detail, re);
  }
  for (const f of [null, 'x', 4, []]) {
    const r = damaged((o) => { o.verdict.findings = [f]; });
    assert.equal(r.ok, false);
    assert.match(r.detail, /verdict\.findings\[0\] is not an object/);
  }
});

test('a session that is not an object, or has a session_id that is not text, is refused and named', () => {
  for (const v of [null, 'x', 3, []]) {
    const r = damaged((o) => { o.session = v; });
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.match(r.detail, /session is not an object/);
  }
  const r = damaged((o) => { o.session.session_id = 12; });
  assert.equal(r.ok, false);
  assert.match(r.detail, /session\.session_id is not text/);
  // Kiro may not send an id: that stays "unavailable" and is not an error.
  assert.equal(damaged((o) => { o.session.session_id = null; }).ok, true);
  assert.equal(damaged((o) => { delete o.session.session_id; }).ok, true);
});

test('events that are not objects, or have no string kind, are refused with their index', () => {
  for (const bad of [null, 'x', 4, []]) {
    const r = damaged((o) => { o.events[4] = bad; });
    assert.equal(r.ok, false);
    assert.match(r.detail, /events\[4\]/);
  }
  for (const kind of [undefined, null, 3]) {
    const r = damaged((o) => {
      if (kind === undefined) delete o.events[2].kind;
      else o.events[2].kind = kind;
    });
    assert.equal(r.ok, false, String(kind));
    assert.match(r.detail, /events\[2\]\.kind is not a string/);
  }
});

test('a truncated export is invalid JSON and names the file', () => {
  const cut = sampleText.slice(0, Math.floor(sampleText.length / 2));
  const r = validateText(cut, 'half.json');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'invalid_json');
  assert.equal(r.fileName, 'half.json');
});

test('every bundled sample and fixture still passes the stricter check', () => {
  for (const dir of ['fixtures', '../sample']) {
    const base = new URL(`./${dir}/`, import.meta.url);
    for (const f of readdirSync(fileURLToPath(base)).filter((n) => n.endsWith('.export.json'))) {
      const r = validateText(readFileSync(fileURLToPath(new URL(f, base)), 'utf8'), f);
      assert.equal(r.ok, true, `${dir}/${f}: ${r.detail}`);
    }
  }
});
