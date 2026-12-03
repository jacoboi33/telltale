import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(fileURLToPath(new URL(p, root)), 'utf8');
const html = read('index.html');

test('html declares language, title and the viewer script and stylesheet', () => {
  assert.match(html, /<html[^>]*\blang="en"/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<link[^>]*rel="stylesheet"[^>]*href="styles\.css"/);
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  assert.deepEqual(scripts, ['<script type="module" src="js/app.js">']);
});

test('CSP meta matches the design exactly', () => {
  const m = html.match(/<meta http-equiv="Content-Security-Policy"\s+content="([^"]*)"/);
  assert.ok(m, 'CSP meta missing');
  const directives = m[1].split(';').map((s) => s.trim()).filter(Boolean).sort();
  assert.deepEqual(directives, [
    "base-uri 'none'",
    "connect-src 'self'",
    "default-src 'none'",
    "form-action 'none'",
    "img-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
  ]);
});

test('no inline style, inline script body or absolute URLs', () => {
  assert.doesNotMatch(html, /\sstyle=/);
  assert.doesNotMatch(html, /<style\b/);
  assert.doesNotMatch(html, /(?:src|href)="(?:[a-z]+:)?\/\//i);
  assert.doesNotMatch(html, /(?:src|href)="\//);
});

test('skeleton has every region', () => {
  for (const id of ['status', 'alert', 'verdict', 'trace', 'evidence', 'detail', 'picker']) {
    assert.match(html, new RegExp(`id="${id}"`), `region ${id} missing`);
  }
  assert.match(html, /id="status"[^>]*role="status"[^>]*aria-live="polite"|id="status"[^>]*aria-live="polite"[^>]*role="status"|role="status"[^>]*id="status"/);
  assert.match(html, /role="alert"/);
});

test('sample is a byte copy of the Go fixture', () => {
  const a = readFileSync(fileURLToPath(new URL('sample/median-fix.export.json', root)));
  const b = readFileSync(fileURLToPath(new URL('../../testdata/export/median-fix.export.json', root)));
  assert.ok(a.equals(b));
});

test('sample/index.json lists the three samples, in order, with label, description and file', () => {
  const idx = JSON.parse(read('sample/index.json'));
  assert.deepEqual(idx.map((e) => Object.keys(e).sort()), [['description', 'file', 'label'], ['description', 'file', 'label'], ['description', 'file', 'label']]);
  assert.deepEqual(idx.map((e) => [e.label, e.description]), [
    ['Fixed and proven', 'Kiro saw the test fail, fixed the bug and ran the tests again.'],
    ['Said done, never tested', 'Kiro changed the code and stopped. Nothing shows the change works.'],
    ['Caught at the door', 'Kiro tried to finish without testing. Tell-Tale spoke up.'],
  ]);
  // Until the recordings are dropped in, the first entry keeps the page loading. Replacing it is
  // a one-line change: the file becomes proven.export.json.
  assert.equal(idx[0].file, 'median-fix.export.json');
  assert.deepEqual(idx.slice(1).map((e) => e.file), ['untested.export.json', 'caught.export.json']);
});

test('sample/index.json has one entry per line so that replacing one is a one-line change', () => {
  const lines = read('sample/index.json').trimEnd().split('\n');
  assert.equal(lines.length, 5);
  assert.equal(lines[0], '[');
  assert.equal(lines.at(-1), ']');
  for (const l of lines.slice(1, -1)) assert.doesNotThrow(() => JSON.parse(l.replace(/,$/, '')));
});

test('favicon link, wordmark, tagline and footer sentence', () => {
  assert.match(html, /<link[^>]*rel="icon"[^>]*href="favicon\.svg"/);
  assert.match(html, /<h1[^>]*>Tell-Tale<\/h1>/);
  assert.match(html, /The agent said it was done\. Here(?:'|&#39;|&rsquo;|’)s what actually happened\./);
  assert.match(html, /Recorded on this machine by Tell-Tale from Kiro hooks\. Replay is read-only: nothing here was run again\./);
});

test('new regions exist and the old drop area is gone', () => {
  for (const id of ['band', 'dropveil', 'warning', 'empty', 'footer-note']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing`);
  }
  assert.doesNotMatch(html, /drop-area/);
  assert.doesNotMatch(read('styles.css'), /drop-area/);
  assert.match(html, /<section[^>]*id="band"[^>]*\bhidden\b|<section[^>]*\bhidden\b[^>]*id="band"/);
});

test('favicon.svg is a small self-contained svg', () => {
  const svg = read('favicon.svg');
  assert.ok(svg.startsWith('<svg'));
  assert.match(svg, /viewBox="0 0 32 32"/);
  assert.doesNotMatch(svg, /<script|style=|href/i);
});

test('state module exports a fresh state with the design shape', async () => {
  const { createState } = await import('../js/state.js');
  const s = createState();
  assert.deepEqual(s, {
    sessions: [],
    samples: [],
    projectSessions: [],
    activeSessionIndex: 0,
    selection: null,
    activeFindingIndex: null,
    loading: false,
    error: null,
  });
  assert.notEqual(createState(), s);
});
