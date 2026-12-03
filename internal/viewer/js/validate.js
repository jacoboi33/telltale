// Pure schema gate for Tell-Tale exports. Returns result objects, never throws.
// Result: { ok: true, export } | { ok: false, kind, message, detail, fileName, ... }

export const SUPPORTED_VERSION = 1;

const REQUIRED = ['schema_version', 'session', 'events', 'verdict'];

function fail(kind, message, detail, fileName, extra = {}) {
  return { ok: false, kind, message, detail, fileName: fileName ?? null, ...extra };
}

function notExport(fileName, detail, missing = []) {
  return fail('not_export', 'This file is not a Tell-Tale export', detail, fileName, { missing });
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

export function validateExport(value, fileName) {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  const missing = isObject ? REQUIRED.filter((k) => !(k in value)) : [...REQUIRED];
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
      `Unsupported export version ${version}`,
      `Found version ${version}; the supported version is ${SUPPORTED_VERSION}. ` +
        'Export again with a matching telltale version',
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
      `Session ${sessionId ?? 'unavailable'}. Record a session with the Tell-Tale hooks, then export it`,
      fileName,
      { sessionId },
    );
  }

  let prev = -Infinity;
  for (let i = 0; i < value.events.length; i++) {
    const ev = value.events[i];
    const seq = ev !== null && typeof ev === 'object' ? ev.seq : undefined;
    if (!Number.isInteger(seq)) {
      return notExport(fileName, `events[${i}] has no integer seq`);
    }
    if (seq <= prev) {
      return fail(
        'bad_order',
        'This export has events out of order or repeated',
        `events[${i}] has seq ${seq} after seq ${prev}`,
        fileName,
      );
    }
    prev = seq;
  }

  return { ok: true, export: value };
}
