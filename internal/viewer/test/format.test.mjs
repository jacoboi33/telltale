import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOffset, formatTimestamp, truncateText, TRUNCATE_AT } from '../js/format.js';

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
