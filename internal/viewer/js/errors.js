// Error and empty-state rendering. Every value goes in with textContent.

export const NO_SESSION = {
  title: 'No session loaded',
  instructions: 'Run `telltale open` to see the sessions recorded in your project, or open a session file saved with `telltale export`',
};

// `telltale open` in a folder that is set up, before Kiro has recorded anything.
export const WAITING = {
  title: 'Nothing recorded yet',
  instructions: 'Start Kiro in this folder (kiro-cli chat) and ask for a change. This page shows the session as it happens.',
};

// Plain text lines for one error object; pure so it can be tested.
export function errorLines(err) {
  const lines = [err.message];
  if (err.kind === 'invalid_json') {
    lines.push(`File: ${err.fileName ?? 'unavailable'}`);
    lines.push(`Parse error: ${err.detail}`);
    return lines;
  }
  if (err.detail) lines.push(err.detail);
  if (err.fileName) lines.push(`File: ${err.fileName}`);
  return lines;
}

// Fills the role="alert" region with the given errors (empty list clears it).
export function renderErrors(root, errors) {
  root.replaceChildren();
  for (const err of errors) {
    const box = document.createElement('div');
    box.className = 'error';
    errorLines(err).forEach((line, i) => {
      const p = document.createElement(i === 0 ? 'strong' : 'p');
      p.textContent = line;
      box.append(p);
    });
    root.append(box);
  }
}

// Shows the "No session loaded" instructions. The file picker and drop area live in picker.js.
export function renderNoSession(root) {
  root.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = NO_SESSION.title;
  const p = document.createElement('p');
  p.textContent = NO_SESSION.instructions;
  root.append(h, p);
}

// The line that labels a bundled sample so it is not mistaken for the user's own recording.
export function sourceNote(session) {
  if (!session || !session.isSample) return '';
  if (typeof session.label !== 'string' || session.label === '') return 'Sample session';
  return typeof session.description === 'string' && session.description !== ''
    ? `Sample: ${session.label}. ${session.description}`
    : `Sample: ${session.label}.`;
}

export function renderSourceNote(root, session) {
  root.textContent = sourceNote(session);
}

// Takes away the "The viewer did not start" note that js/boot.js may have shown on a slow load.
export function clearStartNote(doc) {
  for (const note of doc.querySelectorAll('.start-failed')) note.remove();
}

// The error object for a render that threw, shaped like the others so errorLines and renderErrors show it.
export function renderFailure(err) {
  const text = err instanceof Error ? err.message : String(err);
  return { ok: false, kind: 'render_failed', message: 'This session could not be shown', detail: text, fileName: null };
}

// fn that never throws: a throw, or a rejection when fn is async, goes to onError instead (and an
// onError that throws is ignored), so a bad export ends in the error box and not in a blank page.
export function guarded(fn, onError) {
  const handle = (err) => {
    try {
      onError(err);
    } catch {
      // nothing is left to show it with
    }
  };
  return (...args) => {
    try {
      const result = fn(...args);
      return result && typeof result.then === 'function' ? result.catch(handle) : result;
    } catch (err) {
      handle(err);
      return undefined;
    }
  };
}

// The empty page of `telltale open` before the first event. `mark` is the live mark, or null.
export function renderWaiting(root, mark = null) {
  root.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = WAITING.title;
  const p = document.createElement('p');
  p.textContent = WAITING.instructions;
  root.append(h, p);
  if (mark !== null) {
    const m = document.createElement('p');
    m.className = 'live-mark';
    m.textContent = mark;
    root.append(m);
  }
}
