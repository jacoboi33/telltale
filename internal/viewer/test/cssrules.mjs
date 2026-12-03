// Reads rules out of styles.css for the layout tests. A rule is found by its exact selector list;
// `media` names the @media condition it must sit in ("" for top level).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8');
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');

// Splits css into { media, text } blocks: top level text with media blocks cut out, and each media body.
function parts(source) {
  const out = [];
  let top = '';
  let i = 0;
  while (i < source.length) {
    const m = /@media\s*([^{]+)\{/y;
    m.lastIndex = i;
    const hit = source.startsWith('@media', i) ? m.exec(source) : null;
    if (!hit) {
      top += source[i++];
      continue;
    }
    let depth = 1;
    let j = m.lastIndex;
    while (j < source.length && depth > 0) {
      if (source[j] === '{') depth++;
      if (source[j] === '}') depth--;
      j++;
    }
    out.push({ media: hit[1].trim(), text: source.slice(m.lastIndex, j - 1) });
    i = j;
  }
  out.push({ media: '', text: top });
  return out;
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** The declarations of every rule whose selector list contains `selector`, as one string ('' when none). */
export function rule(selector, media = '') {
  const text = parts(bare).filter((p) => norm(p.media) === norm(media)).map((p) => p.text).join('\n');
  let found = '';
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((s) => norm(s));
    if (selectors.includes(selector)) found += ' ' + m[2];
  }
  return found.trim();
}

/** The value of a property in `rule(selector, media)`, or null. The last declaration wins. */
export function prop(selector, name, media = '') {
  const decls = rule(selector, media);
  let value = null;
  for (const m of decls.matchAll(/([a-z-]+)\s*:\s*([^;]+);?/g)) if (m[1] === name) value = m[2].trim();
  return value;
}
