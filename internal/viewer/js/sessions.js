// Session list rules. Pure: no DOM, no fetch.
import { formatTimestamp } from './format.js';

const UNAVAILABLE = 'unavailable';

// Milliseconds since the epoch, or null when absent or unparseable.
function instant(iso) {
  if (typeof iso !== 'string') return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

// Absent instants sort after present ones.
function compareInstant(a, b) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function compareSessions(a, b) {
  return (
    compareInstant(instant(a.export.session?.first_seen), instant(b.export.session?.first_seen)) ||
    compareInstant(instant(a.exportedAt), instant(b.exportedAt)) ||
    String(a.fileName).localeCompare(String(b.fileName))
  );
}

// Oldest first_seen first. Array.prototype.sort is stable, so full ties keep input order.
export function sortSessions(sessions) {
  return [...sessions].sort(compareSessions);
}

// Adds `incoming` to `existing`, keeps the list sorted, and reports where the first
// incoming session landed (null when nothing was added).
export function mergeSessions(existing, incoming) {
  const sessions = sortSessions([...existing, ...incoming]);
  return { sessions, activeIndex: incoming.length > 0 ? sessions.indexOf(incoming[0]) : null };
}

// Shows `incoming`, a sample, in place of the sample that is loaded. A sample is one session
// from one source, so switching samples must not pile sessions up in the Session switch.
// Files the visitor opened stay.
export function switchSample(existing, incoming) {
  return mergeSessions(existing.filter((s) => !s.isSample), [incoming]);
}

// One picker entry per session. Sessions that share a session_id also show exported_at
// and the file name, so the entries can be told apart.
export function sessionOptions(sessions) {
  const counts = new Map();
  for (const s of sessions) {
    const id = s.export.session?.session_id;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return sessions.map((s, index) => {
    const id = s.export.session?.session_id ?? UNAVAILABLE;
    const label = s.export.verdict?.verdict ?? UNAVAILABLE;
    const first = formatTimestamp(s.export.session?.first_seen);
    let text = `${id} · ${label} · ${first === null ? 'first seen unavailable' : `first seen ${first}`}`;
    if (counts.get(s.export.session?.session_id) > 1) {
      const exported = formatTimestamp(s.exportedAt);
      text += ` · exported ${exported === null ? UNAVAILABLE : exported} · ${s.fileName}`;
    }
    return { index, text };
  });
}

// The sample switch exists only when more than one sample is listed.
export function sampleChoice(samples, activeFile) {
  if (samples.length < 2) return null;
  const selected = samples.some((e) => e.file === activeFile) ? activeFile : null;
  return { options: samples.map(({ file, label }) => ({ file, label })), selected };
}

// The session switch exists only when more than one session is loaded.
export function showSessionSwitch(sessions) {
  return sessions.length > 1;
}

// The switch over the sessions a server lists (`telltale open`). It exists only when the
// server lists more than one. The count is the listing's `steps` member, the number of steps the export gives
// the session. A listing without it (an opened export list) leaves the count out; the listing's
// event_count is a different number and is never shown as steps.
export function projectSessionChoice(list, activeId) {
  if (list.length < 2) return null;
  const options = list.map((e) => {
    const started = formatTimestamp(e.first_seen) ?? UNAVAILABLE;
    const verdict = typeof e.verdict === 'string' && e.verdict !== '' ? e.verdict : UNAVAILABLE;
    const n = Number.isInteger(e.steps) && e.steps >= 0 ? e.steps : null;
    const parts = [started, verdict];
    if (n !== null) parts.push(`${n} ${n === 1 ? 'step' : 'steps'}`);
    return { value: e.session_id, text: parts.join(' · ') };
  });
  return { options, selected: options.some((o) => o.value === activeId) ? activeId : null };
}

/**
 * True when `session` is what `last` showed: the same object, or the one that replaced it when the page
 * loaded the same session again (`replaces`). Scroll positions and opened boxes are kept for it.
 */
export function isSameShown(last, session) {
  return last !== null && last !== undefined && session !== null && session !== undefined && (last === session || session.replaces === last);
}
