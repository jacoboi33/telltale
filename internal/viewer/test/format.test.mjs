import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOffset, formatTimestamp, truncateText, durationWords, formatClock, TRUNCATE_AT } from '../js/format.js';
import { mulberry32, int } from './rng.mjs';

test('formatOffset writes sign, hours and minutes', () => {
  assert.equal(formatOffset(0), 'UTC+00:00');
  assert.equal(formatOffset(330), 'UTC+05:30');
  assert.equal(formatOffset(-480), 'UTC-08:00');
  assert.equal(formatOffset(-210), 'UTC-03:30');
  assert.equal(formatOffset(840), 'UTC+14:00');
});

test('formatTimestamp shows the date, the wall time and the UTC offset', () => {
  const iso = '2026-12-03T04:15:08.291000Z';
  assert.equal(formatTimestamp(iso, 0), '2026-12-03 04:15:08 UTC+00:00');
  assert.equal(formatTimestamp(iso, 330), '2026-12-03 09:45:08 UTC+05:30');
});

test('formatTimestamp moves the date across midnight with the offset', () => {
  const iso = '2026-12-03T04:15:08Z';
  assert.equal(formatTimestamp(iso, -480), '2026-12-02 20:15:08 UTC-08:00');
  assert.equal(formatTimestamp('2026-12-31T23:30:00Z', 60), '2027-01-01 00:30:00 UTC+01:00');
});

test('formatTimestamp without an offset uses the local zone of the runtime', () => {
  const iso = '2026-06-15T12:00:00Z';
  const local = -new Date(iso).getTimezoneOffset();
  assert.equal(formatTimestamp(iso), formatTimestamp(iso, local));
  assert.match(formatTimestamp(iso), /^2026-06-1[45] \d\d:\d\d:\d\d UTC[+-]\d\d:\d\d$/);
});

test('formatTimestamp returns null for an absent value and the original text for an unreadable one', () => {
  assert.equal(formatTimestamp(null, 0), null);
  assert.equal(formatTimestamp(undefined, 0), null);
  assert.equal(formatTimestamp('not a date', 0), 'not a date');
  assert.equal(formatTimestamp('', 0), null);
});

function text(n) {
  return 'a'.repeat(n);
}

test('truncation limit is 20,000', () => {
  assert.equal(TRUNCATE_AT, 20000);
});

test('19,999 characters are shown whole', () => {
  const r = truncateText(text(19999));
  assert.equal(r.truncated, false);
  assert.equal(r.shown.length, 19999);
  assert.equal(r.rest, '');
  assert.equal(r.length, 19999);
});

test('20,000 characters are shown whole', () => {
  const r = truncateText(text(20000));
  assert.equal(r.truncated, false);
  assert.equal(r.shown.length, 20000);
  assert.equal(r.rest, '');
  assert.equal(r.length, 20000);
});

test('20,001 characters are cut after 20,000 and report the full length', () => {
  const s = text(20000) + 'Z';
  const r = truncateText(s);
  assert.equal(r.truncated, true);
  assert.equal(r.shown.length, 20000);
  assert.equal(r.rest, 'Z');
  assert.equal(r.length, 20001);
  assert.equal(r.shown + r.rest, s);
});

test('truncation counts characters, not UTF-16 units, and never splits a surrogate pair', () => {
  const s = '😀'.repeat(20001);
  const r = truncateText(s);
  assert.equal(r.truncated, true);
  assert.equal(r.length, 20001);
  assert.equal([...r.shown].length, 20000);
  assert.equal(r.rest, '😀');
  assert.equal(r.shown + r.rest, s);
  assert.equal(truncateText('😀'.repeat(20000)).truncated, false);
});

test('truncateText takes a custom limit and treats null as empty with length 0', () => {
  assert.deepEqual(truncateText('abcdef', 4), { shown: 'abcd', rest: 'ef', truncated: true, length: 6 });
  assert.deepEqual(truncateText(null), { shown: '', rest: '', truncated: false, length: 0 });
});

const T0 = '2026-12-03T04:15:00Z';
const after = (seconds) => new Date(Date.parse(T0) + seconds * 1000).toISOString();

test('durationWords examples', () => {
  assert.equal(durationWords('2026-12-03T04:15:08.291000Z', '2026-12-03T04:15:18.858000Z'), '10 seconds');
  assert.equal(durationWords(T0, after(125)), '2 min 5 s');
  assert.equal(durationWords(T0, after(3780)), '1 h 3 min');
  assert.equal(durationWords(T0, after(3600)), '1 h');
  assert.equal(durationWords(T0, after(90000)), '1 d 1 h');
  assert.equal(durationWords(T0, after(1)), '1 second');
  assert.equal(durationWords(T0, after(909)), '15 min 9 s');
  assert.equal(durationWords(T0, after(60)), '1 min');
  assert.equal(durationWords(T0, after(59)), '59 seconds');
  assert.equal(durationWords(T0, after(0.4)), 'under a second');
  assert.equal(durationWords(T0, T0), 'under a second');
});

test('durationWords is null for a reversed span, null and unparseable input', () => {
  assert.equal(durationWords(after(5), T0), null);
  assert.equal(durationWords(null, T0), null);
  assert.equal(durationWords(T0, undefined), null);
  assert.equal(durationWords('nope', T0), null);
  assert.equal(durationWords(T0, 'nope'), null);
  assert.equal(durationWords('', T0), null);
});

test('formatClock gives HH:MM:SS for a valid time and null otherwise', () => {
  assert.match(formatClock('2026-12-03T04:15:08.291000Z'), /^\d\d:\d\d:\d\d$/);
  assert.equal(formatClock('2026-12-03T04:15:08Z'), formatTimestamp('2026-12-03T04:15:08Z').slice(11, 19));
  assert.equal(formatClock(null), null);
  assert.equal(formatClock(undefined), null);
  assert.equal(formatClock(''), null);
  assert.equal(formatClock('not a date'), null);
});

// Feature: viewer-design, Property 10: Duration in words is exact to its unit
test('Property 10: durationWords is exact to its unit', () => {
  // Under a minute in words, from a minute on short: "15 min 9 s".
  const units = [['d', 'd', 86400], ['h', 'h', 3600], ['min', 'min', 60], ['second', 's', 1]];
  const word = (n, u, short) => (u === 'second' ? `${n} second${n === 1 ? '' : 's'}` : `${n} ${u}`);
  for (let seed = 1; seed <= 150; seed++) {
    const rng = mulberry32(seed);
    const secs = int(rng, 1, 10_000_000);
    const ms = int(rng, 0, 999);
    const got = durationWords(T0, new Date(Date.parse(T0) + secs * 1000 + ms).toISOString());
    const i = units.findIndex(([, , size]) => secs >= size);
    const [u, , size] = units[i];
    let want = word(Math.floor(secs / size), u);
    const next = units[i + 1];
    if (next) {
      const rem = Math.floor((secs % size) / next[2]);
      if (rem > 0) want += ' ' + (next[0] === 'second' ? `${rem} s` : word(rem, next[0]));
    }
    assert.equal(got, want, `seed ${seed}, ${secs} s`);
    assert.equal(durationWords(new Date(Date.parse(T0) + secs * 1000).toISOString(), T0), null, `seed ${seed} reversed`);
  }
});

// ---- truncateTail: a test run's result is at the end of its output ----
import { truncateTail } from '../js/format.js';

test('truncateTail keeps the end and says how much was left out', () => {
  assert.deepEqual(truncateTail('abcdef', 3), { shown: 'def', head: 'abc', truncated: true, length: 6 });
  assert.deepEqual(truncateTail('abc', 3), { shown: 'abc', head: '', truncated: false, length: 3 });
  assert.deepEqual(truncateTail(null), { shown: '', head: '', truncated: false, length: 0 });
});

test('truncateTail never cuts a surrogate pair', () => {
  const t = truncateTail('a😀b😀c', 3);
  assert.equal(Array.from(t.shown).length, 3);
  assert.equal(t.head + t.shown, 'a😀b😀c');
});
