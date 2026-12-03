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

// Shows the "No session loaded" instructions with a file picker and drop area.
export function renderNoSession(root, onFiles) {
  root.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = NO_SESSION.title;
  const p = document.createElement('p');
  p.textContent = NO_SESSION.instructions;

  const label = document.createElement('label');
  label.className = 'drop-area';
  const text = document.createElement('span');
  text.textContent = 'Choose export files or drop them here';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.multiple = true;
  input.addEventListener('change', () => {
    onFiles(Array.from(input.files ?? []));
    input.value = '';
  });
  label.addEventListener('dragover', (e) => e.preventDefault());
  label.addEventListener('drop', (e) => {
    e.preventDefault();
    onFiles(Array.from(e.dataTransfer?.files ?? []));
  });
  label.append(text, input);
  root.append(h, p, label);
}

// Labels a bundled sample so it is not mistaken for the user's own recording.
export function renderSourceNote(root, session) {
  root.textContent = session && session.isSample ? 'Sample session' : '';
}
