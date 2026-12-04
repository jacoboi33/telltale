// Loading: fetch /export.json, then the bundled sample, or read local files.
// Network and file access are injected so the sequencing is testable without a DOM.
// Text is handed to validate.js; this module never parses export content itself
// beyond sample/index.json.
import { validateText } from './validate.js';
import { sampleIndex } from './link.js';

// A file the viewer will read. A larger one is refused before it is read.
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

const EXPORT_URL = '/export.json';
const SESSIONS_URL = '/sessions.json';
const STATE_URL = '/state.json';
const SAMPLE_INDEX_URL = 'sample/index.json';
const SAFE_SAMPLE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;

async function fetchText(fetchFn, url) {
  try {
    const res = await fetchFn(url);
    if (!res || !res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function toSession(result, fileName, isSample, label = null, description = null, fromServer = false) {
  return {
    fromServer,
    export: result.export,
    steps: [],
    fileName,
    exportedAt: result.export.exported_at ?? null,
    isSample,
    label,
    description,
  };
}

async function sampleFiles(fetchFn) {
  const text = await fetchText(fetchFn, SAMPLE_INDEX_URL);
  if (text !== null) {
    try {
      const idx = JSON.parse(text);
      if (Array.isArray(idx)) {
        const entries = idx.filter(
          (e) => e && typeof e.file === 'string' && SAFE_SAMPLE_FILE.test(e.file),
        );
        if (entries.length > 0) {
          return entries.map((e) => ({
            file: e.file,
            label: typeof e.label === 'string' ? e.label : e.file,
            description: typeof e.description === 'string' ? e.description : null,
          }));
        }
      }
    } catch {
      // an unreadable index lists no sample
    }
  }
  return [];
}

// Reads every listed sample. A file that is missing or not a valid export is skipped with a
// console warning (never an error box) and is left out of the list the switch offers.
async function readableSamples(fetchFn, warn) {
  const listed = await sampleFiles(fetchFn);
  const readable = [];
  for (const entry of listed) {
    const text = await fetchText(fetchFn, `sample/${entry.file}`);
    if (text === null) {
      warn(`Sample "${entry.file}" skipped: the file was not found`);
      continue;
    }
    const r = validateText(text, entry.file);
    if (!r.ok) {
      warn(`Sample "${entry.file}" skipped: ${r.message}`);
      continue;
    }
    readable.push({ entry, result: r });
  }
  return readable;
}

/**
 * What `telltale open` answers at /state.json: `{ newest, sessions: [{ id, events }] }`, newest first,
 * or null for anything else (a host answering with its own page, junk, a shape that is not the state).
 * The newest id is the first listed session's, or null with no sessions.
 */
export function parseState(text) {
  if (typeof text !== 'string') return null;
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.sessions)) return null;
  const sessions = [];
  for (const e of v.sessions) {
    if (e === null || typeof e !== 'object' || typeof e.session_id !== 'string' || e.session_id === '') return null;
    if (!Number.isInteger(e.events) || e.events < 0) return null;
    sessions.push({ id: e.session_id, events: e.events });
  }
  if (v.newest !== (sessions.length > 0 ? sessions[0].id : null)) return null;
  return { newest: v.newest, sessions };
}

/** The server's state, or null when there is no server behind the page, or it did not answer. */
export async function loadState(fetchFn) {
  return parseState(await fetchText(fetchFn, STATE_URL));
}

/**
 * True when the page is a static copy (`telltale site`): there is no server behind it, so
 * /export.json and /sessions.json are not requested. The copy says so with
 * <meta name="telltale-mode" content="static">; the page served by `telltale open` has none.
 */
export function isStaticMode(doc) {
  const meta = doc?.querySelector?.('meta[name="telltale-mode"]');
  return meta?.getAttribute('content') === 'static';
}

// Returns { localMode, sessions, error, none, samples, waiting }. `waiting` is true for `telltale open`
// with nothing recorded yet. `samples` is the list the
// sample switch offers; it is empty in Local_Mode, where no sample is requested. `sample` is the
// name from ?sample=; the sample it names is opened first, and an unknown name opens the first.
export async function loadInitial(fetchFn, setStatus = () => {}, warn = (m) => console.warn(m), { staticMode = false, sample = null } = {}) {
  setStatus('Loading session');
  try {
    const local = staticMode ? null : await fetchText(fetchFn, EXPORT_URL);
    if (local !== null) {
      const r = validateText(local, 'export.json');
      if (r.ok) {
        return { localMode: true, sessions: [toSession(r, 'export.json', false, null, null, true)], error: null, none: false, samples: [], waiting: false };
      }
      if (r.kind === 'no_events') {
        return { localMode: true, sessions: [], error: r, none: false, samples: [], waiting: false };
      }
    }

    // A server that has no export may still be `telltale open` with nothing recorded yet. It says so at
    // /state.json, and the page then waits for the first event instead of showing a sample.
    if (!staticMode && local === null && (await loadState(fetchFn)) !== null) {
      return { localMode: true, sessions: [], error: null, none: false, samples: [], waiting: true };
    }

    const readable = await readableSamples(fetchFn, warn);
    if (readable.length === 0) return { localMode: false, sessions: [], error: null, none: true, samples: [], waiting: false };
    const { entry, result } = readable[sampleIndex(readable.map((x) => x.entry), sample)];
    return {
      localMode: false,
      sessions: [toSession(result, entry.file, true, entry.label, entry.description)],
      error: null,
      none: false,
      samples: readable.map((x) => x.entry),
      waiting: false,
    };
  } finally {
    setStatus('');
  }
}

// The project's sessions as `telltale open` lists them, newest first. A static copy has no
// /sessions.json (a 404, a network error, or a host answering with its own page), which gives [].
export async function loadProjectSessions(fetchFn, { staticMode = false } = {}) {
  if (staticMode) return [];
  const text = await fetchText(fetchFn, SESSIONS_URL);
  if (text === null) return [];
  try {
    const list = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    return list.filter((e) => e && typeof e === 'object' && typeof e.session_id === 'string' && e.session_id !== '');
  } catch {
    return [];
  }
}

// Loads one of those sessions' export from the server.
// Returns { ok: true, session } or { ok: false, error }.
export async function loadServerSession(fetchFn, sessionId) {
  const text = await fetchText(fetchFn, `${EXPORT_URL}?session=${encodeURIComponent(sessionId)}`);
  if (text === null) {
    return {
      ok: false,
      error: { ok: false, kind: 'session_failed', message: 'This session could not be loaded', detail: 'The server did not return it', fileName: 'export.json' },
    };
  }
  const r = validateText(text, 'export.json');
  if (!r.ok) return { ok: false, error: r };
  return { ok: true, session: toSession(r, 'export.json', false, null, null, true) };
}

// Loads one listed sample on request from the sample switch.
// Returns { ok: true, session } or { ok: false, error }.
export async function loadSample(fetchFn, { file, label, description = null }) {
  const fail = (message, detail) => ({
    ok: false,
    error: { ok: false, kind: 'sample_failed', message, detail, fileName: file },
  });
  if (typeof file !== 'string' || !SAFE_SAMPLE_FILE.test(file)) return fail('This sample could not be loaded', 'Unsafe file name');
  const text = await fetchText(fetchFn, `sample/${file}`);
  if (text === null) return fail('This sample could not be loaded', 'The file was not found');
  const r = validateText(text, file);
  if (!r.ok) return { ok: false, error: r };
  return { ok: true, session: toSession(r, file, true, label, description) };
}

// Reads user-chosen files with the File API only. Returns { sessions, errors }.
export async function loadFiles(files, readText = readFileText) {
  const sessions = [];
  const errors = [];
  for (const file of files) {
    if (typeof file.size === 'number' && file.size > MAX_FILE_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(1);
      errors.push({
        ok: false,
        kind: 'too_large',
        message: 'This file is too large to open',
        detail: `${file.name} is ${mb} MB. The viewer opens files up to ${MAX_FILE_BYTES / (1024 * 1024)} MB`,
        fileName: file.name,
      });
      continue;
    }
    let text;
    try {
      text = await readText(file);
    } catch (e) {
      errors.push({
        ok: false,
        kind: 'read_failed',
        message: 'This file could not be read',
        detail: String(e && e.message),
        fileName: file.name,
      });
      continue;
    }
    const r = validateText(text, file.name);
    if (r.ok) sessions.push(toSession(r, file.name, false));
    else errors.push(r);
  }
  return { sessions, errors };
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}
