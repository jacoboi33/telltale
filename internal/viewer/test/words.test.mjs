// The page never calls the file a Tell-Tale "export" (a first-time user could not tell it was the thing
// to open). The command `telltale export` and the JSON member names stay. Comments are not user-visible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = ['index.html', ...readdirSync(`${root}js`).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)];

const visible = (name) => {
  let text = readFileSync(`${root}${name}`, 'utf8');
  text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
  return text.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, ''));
};

// "export" as the name of the file: "Open export", "an export", "this export", "Sanitized export", "Export again"...
const NOUN = /\b(?:open|an|this|the|sanitized|unsanitized|not an?|drop an|[a-z]+ing an?)\s+export\b(?!\s*(?:\{|\(|from|default|const|function|class|let))|\bexport (?:files?|version)\b|\bExport (?:again|files?)\b|then export it/i;

for (const name of files) {
  test(`${name} does not call the session file an export`, () => {
    const hits = visible(name)
      .map((line) => line.replace(/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class)\b.*$/, ''))
      .filter((line) => NOUN.test(line));
    assert.deepEqual(hits, []);
  });
}

test('the words the page uses for the file', () => {
  const html = readFileSync(`${root}index.html`, 'utf8');
  assert.match(html, /<p>Drop a session file to open it<\/p>/);
  const picker = readFileSync(`${root}js/picker.js`, 'utf8');
  assert.match(picker, /'Open a session file'/);
  assert.match(picker, /setAttribute\('aria-label', 'Session files'\)/);
  const validate = readFileSync(`${root}js/validate.js`, 'utf8');
  assert.match(validate, /This file is not a Tell-Tale session file/);
});
