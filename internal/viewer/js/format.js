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
