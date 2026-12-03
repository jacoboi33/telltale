// Pure: line diff and unified-diff parsing. No DOM, never throws on strings.

// Rows are { type: 'context' | 'remove' | 'add', text }.

/**
 * LCS line diff. Within a hunk, removed lines come before added lines.
 * @returns {{kind:'lines', rows:object[]} | {kind:'fallback', reason:string}}
 */
export function lineDiff(oldText, newText, { maxLines = 4000 } = {}) {
  const a = String(oldText).split('\n');
  const b = String(newText).split('\n');
  if (a.length * b.length > maxLines * maxLines) {
    return { kind: 'fallback', reason: 'diff too large to render line-by-line' };
  }
  const w = b.length + 1;
  // t[i*w+j] = LCS length of a[i..] and b[j..].
  const t = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
  }
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      rows.push({ type: 'context', text: a[i] });
      i++;
      j++;
      continue;
    }
    const removed = [];
    const added = [];
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
      if (j >= b.length || (i < a.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) removed.push(a[i++]);
      else added.push(b[j++]);
    }
    for (const text of removed) rows.push({ type: 'remove', text });
    for (const text of added) rows.push({ type: 'add', text });
  }
  return { kind: 'lines', rows };
}

/**
 * Splits an export `diff` string into rows by first character: `-` remove, `+` add,
 * anything else context (one leading space of a hunk context line is dropped). Before the first `@@` line, `---` and `+++` are file headers,
 * not removed or added content, so they stay context.
 * Each row also has a `kind`: 'hunk' for an `@@` line, 'header' for a file header before the
 * first hunk, 'line' for everything else. The marker of a content line is dropped from `text`,
 * so only `kind` tells a header from content.
 */
export function parseDiff(diff) {
  const parts = String(diff).split('\n');
  if (parts[parts.length - 1] === '') parts.pop();
  let inHunk = false;
  return parts.map((raw) => {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (text.startsWith('@@')) {
      inHunk = true;
      return { type: 'context', kind: 'hunk', text };
    }
    if (!inHunk && (text.startsWith('--- ') || text.startsWith('+++ '))) return { type: 'context', kind: 'header', text };
    if (text.startsWith('-')) return { type: 'remove', kind: 'line', text: text.slice(1) };
    if (text.startsWith('+')) return { type: 'add', kind: 'line', text: text.slice(1) };
    return { type: 'context', kind: 'line', text: inHunk && text.startsWith(' ') ? text.slice(1) : text };
  });
}
