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

test('sample is a byte copy of the Go fixture and index lists it', () => {
  const a = readFileSync(fileURLToPath(new URL('sample/median-fix.export.json', root)));
  const b = readFileSync(fileURLToPath(new URL('../../testdata/export/median-fix.export.json', root)));
  assert.ok(a.equals(b));
  const idx = JSON.parse(read('sample/index.json'));
  assert.deepEqual(idx.map((e) => Object.keys(e).sort()), [['file', 'label']]);
  assert.equal(idx[0].file, 'median-fix.export.json');
  assert.ok(idx[0].label.length > 0);
});

test('state module exports a fresh state with the design shape', async () => {
  const { createState } = await import('../js/state.js');
  const s = createState();
  assert.deepEqual(s, {
    sessions: [],
    samples: [],
    activeSessionIndex: 0,
    selection: null,
    activeFindingIndex: null,
    loading: false,
    error: null,
  });
  assert.notEqual(createState(), s);
});
