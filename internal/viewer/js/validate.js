// Pure schema gate for Tell-Tale exports. Returns result objects, never throws.
// Result: { ok: true, export } | { ok: false, kind, message, detail, fileName, ... }

export const SUPPORTED_VERSION = 1;

// The verdict labels an export carries.
const VERDICT_LABELS = ['VERIFIED', 'UNVERIFIED', 'NO_CHANGES'];

const REQUIRED = ['schema_version', 'session', 'events', 'verdict'];

function fail(kind, message, detail, fileName, extra = {}) {
  return { ok: false, kind, message, detail, fileName: fileName ?? null, ...extra };
}

function notExport(fileName, detail, missing = []) {
  return fail('not_export', 'This file is not a Tell-Tale session file', detail, fileName, { missing });
}

export function validateText(text, fileName) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return fail('invalid_json', 'This file is not valid JSON', String(e && e.message), fileName);
  }
  return validateExport(value, fileName);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The first member the renderer relies on that has the wrong shape, as text naming it; null when
// the shapes are right. `events` is checked on its own, with the order.
function shapeProblem(value) {
  const { verdict, session } = value;
  if (!isObject(verdict)) return 'verdict is not an object';
  if (!VERDICT_LABELS.includes(verdict.verdict)) {
    return `verdict.verdict is ${JSON.stringify(verdict.verdict) ?? 'missing'}, not one of ${VERDICT_LABELS.join(', ')}`;
  }
  if (typeof verdict.summary !== 'string') return 'verdict.summary is not a string';
  if (!Array.isArray(verdict.findings)) return 'verdict.findings is not an array';
  for (let i = 0; i < verdict.findings.length; i++) {
    const f = verdict.findings[i];
    const at = `verdict.findings[${i}]`;
    if (!isObject(f)) return `${at} is not an object`;
    for (const key of ['rule_id', 'explanation', 'severity']) {
      if (typeof f[key] !== 'string') return `${at}.${key} is not a string`;
    }
    if (!Array.isArray(f.evidence)) return `${at}.evidence is not an array`;
  }
  if (!isObject(session)) return 'session is not an object';
  if (session.session_id !== undefined && session.session_id !== null && typeof session.session_id !== 'string') {
    return 'session.session_id is not text';
  }
  return null;
}

export function validateExport(value, fileName) {
  const missing = isObject(value) ? REQUIRED.filter((k) => !(k in value)) : [...REQUIRED];
  if (missing.length > 0) {
    return notExport(fileName, `Missing: ${missing.join(', ')}`, missing);
  }

  const version = value.schema_version;
  if (typeof version !== 'number' || !Number.isFinite(version)) {
    return notExport(fileName, 'schema_version is not a number');
  }
  if (version !== SUPPORTED_VERSION) {
    return fail(
      'unsupported_version',
      `Unsupported session file version ${version}`,
      `Found version ${version}; the supported version is ${SUPPORTED_VERSION}. ` +
        'Save the file again with telltale export, using a matching telltale version',
      fileName,
      { found: version, supported: SUPPORTED_VERSION },
    );
  }

  if (!Array.isArray(value.events)) {
    return notExport(fileName, 'events is not an array');
  }
  if (value.events.length === 0) {
    const raw = value.session && typeof value.session === 'object' ? value.session.session_id : null;
    const sessionId = typeof raw === 'string' && raw !== '' ? raw : null;
    return fail(
      'no_events',
      'This session has no events',
      `Session ${sessionId ?? 'unavailable'}. Record a session with the Tell-Tale hooks, then save it with telltale export`,
      fileName,
      { sessionId },
    );
  }

  const problem = shapeProblem(value);
  if (problem !== null) return notExport(fileName, problem);

  let prev = -Infinity;
  for (let i = 0; i < value.events.length; i++) {
    const ev = value.events[i];
    if (!isObject(ev)) return notExport(fileName, `events[${i}] is not an object`);
    const seq = ev.seq;
    if (!Number.isInteger(seq)) {
      return notExport(fileName, `events[${i}] has no integer seq`);
    }
    if (typeof ev.kind !== 'string') return notExport(fileName, `events[${i}].kind is not a string`);
    if (seq <= prev) {
      return fail(
        'bad_order',
        'This session file has events out of order or repeated',
        `events[${i}] has seq ${seq} after seq ${prev}`,
        fileName,
      );
    }
    prev = seq;
  }

  return { ok: true, export: value };
}
