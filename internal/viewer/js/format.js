// Pure formatting helpers. No DOM.

export const TRUNCATE_AT = 20000;

const pad = (n) => String(n).padStart(2, '0');

// 330 -> "UTC+05:30", -480 -> "UTC-08:00".
export function formatOffset(offsetMinutes) {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

// "2026-12-03 09:45:08 UTC+05:30". Without `offsetMinutes` the runtime's local offset
// is used. Null for an absent value; an unparseable string is returned as it came.
export function formatTimestamp(iso, offsetMinutes) {
  if (iso === null || iso === undefined || iso === '') return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return String(iso);
  const offset = offsetMinutes ?? -t.getTimezoneOffset();
  const s = new Date(t.getTime() + offset * 60000);
  const date = `${s.getUTCFullYear()}-${pad(s.getUTCMonth() + 1)}-${pad(s.getUTCDate())}`;
  const time = `${pad(s.getUTCHours())}:${pad(s.getUTCMinutes())}:${pad(s.getUTCSeconds())}`;
  return `${date} ${time} ${formatOffset(offset)}`;
}

// Splits text after `limit` characters (code points, so a surrogate pair is never cut).
// `length` is the full length in characters.
export function truncateText(text, limit = TRUNCATE_AT) {
  if (text === null || text === undefined) return { shown: '', rest: '', truncated: false, length: 0 };
  const chars = Array.from(String(text));
  if (chars.length <= limit) return { shown: chars.join(''), rest: '', truncated: false, length: chars.length };
  return {
    shown: chars.slice(0, limit).join(''),
    rest: chars.slice(limit).join(''),
    truncated: true,
    length: chars.length,
  };
}

// The end of the text: the last `limit` characters (code points), and the `head` left out. A test
// run's result is at the end of its output.
export function truncateTail(text, limit = TRUNCATE_AT) {
  if (text === null || text === undefined) return { shown: '', head: '', truncated: false, length: 0 };
  const chars = Array.from(String(text));
  if (chars.length <= limit) return { shown: chars.join(''), head: '', truncated: false, length: chars.length };
  const cut = chars.length - limit;
  return { shown: chars.slice(cut).join(''), head: chars.slice(0, cut).join(''), truncated: true, length: chars.length };
}

const DURATION_UNITS = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
];

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

const parseTime = (iso) => {
  if (iso === null || iso === undefined || iso === '') return null;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
};

// "10 seconds", "2 minutes 5 seconds", "1 hour 3 minutes". The largest non-zero unit,
// then the next smaller one when it is non-zero. Null when either time is missing or
// unreadable, or when `lastIso` is before `firstIso`.
export function durationWords(firstIso, lastIso) {
  const a = parseTime(firstIso);
  const b = parseTime(lastIso);
  if (a === null || b === null || b < a) return null;
  const secs = Math.floor((b - a) / 1000);
  const i = DURATION_UNITS.findIndex(([, size]) => secs >= size);
  if (i === -1) return 'under a second';
  const [unit, size] = DURATION_UNITS[i];
  let out = plural(Math.floor(secs / size), unit);
  const next = DURATION_UNITS[i + 1];
  if (next) {
    const rest = Math.floor((secs % size) / next[1]);
    if (rest > 0) out += ' ' + plural(rest, next[0]);
  }
  return out;
}

// "HH:MM:SS" in the runtime's local zone, or null for an absent or unreadable time.
export function formatClock(iso) {
  if (parseTime(iso) === null) return null;
  return formatTimestamp(iso).slice(11, 19);
}
