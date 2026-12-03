// Error and empty-state rendering. Every value goes in with textContent.

export const NO_SESSION = {
  title: 'No session loaded',
  instructions: 'Run `telltale export` and open the file here, or run `telltale open`',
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
