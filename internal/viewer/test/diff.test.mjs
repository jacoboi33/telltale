import test from 'node:test';
import assert from 'node:assert/strict';
import { lineDiff, parseDiff } from '../js/diff.js';
import { mulberry32, lines } from './rng.mjs';

const types = (r) => r.rows.map((x) => x.type);
const texts = (r, ...keep) => r.rows.filter((x) => keep.includes(x.type)).map((x) => x.text);

test('unchanged text is all context', () => {
  const r = lineDiff('a\nb', 'a\nb');
  assert.equal(r.kind, 'lines');
  assert.deepEqual(r.rows, [
    { type: 'context', text: 'a' },
    { type: 'context', text: 'b' },
  ]);
});

test('add-only', () => {
  const r = lineDiff('a\nc', 'a\nb\nc');
  assert.deepEqual(r.rows, [
    { type: 'context', text: 'a' },
    { type: 'add', text: 'b' },
    { type: 'context', text: 'c' },
  ]);
});

test('remove-only', () => {
  const r = lineDiff('a\nb\nc', 'a\nc');
  assert.deepEqual(types(r), ['context', 'remove', 'context']);
  assert.deepEqual(texts(r, 'remove'), ['b']);
});

test('mixed hunk lists removed lines before added lines', () => {
  const r = lineDiff('a\nold1\nold2\nz', 'a\nnew\nz');
  assert.deepEqual(r.rows, [
    { type: 'context', text: 'a' },
    { type: 'remove', text: 'old1' },
    { type: 'remove', text: 'old2' },
    { type: 'add', text: 'new' },
    { type: 'context', text: 'z' },
  ]);
});

test('size cap returns the fallback instead of building the table', () => {
  const r = lineDiff('a\nb\nc', 'x\ny\nz', { maxLines: 2 });
  assert.equal(r.kind, 'fallback');
  assert.equal(r.reason, 'diff too large to render line-by-line');
  assert.equal(lineDiff('a\nb', 'x\ny', { maxLines: 2 }).kind, 'lines');
});

test('Property 2: diff reconstructs both sides (seeded, 200 iterations)', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const oldText = lines(rng).join('\n');
    const newText = lines(rng).join('\n');
    const r = lineDiff(oldText, newText);
    const msg = `seed ${seed}`;
    assert.equal(r.kind, 'lines', msg);
    assert.equal(texts(r, 'context', 'remove').join('\n'), oldText, msg);
    assert.equal(texts(r, 'context', 'add').join('\n'), newText, msg);
  }
});

const UNIFIED =
  '--- a/mathx/median.go\n+++ b/mathx/median.go\n@@ -1 +1 @@\n-\told\n+\tnew\n keep\n';

test('parseDiff classifies by prefix and keeps header lines as context', () => {
  assert.deepEqual(parseDiff(UNIFIED), [
    { type: 'context', text: '--- a/mathx/median.go' },
    { type: 'context', text: '+++ b/mathx/median.go' },
    { type: 'context', text: '@@ -1 +1 @@' },
    { type: 'remove', text: '\told' },
    { type: 'add', text: '\tnew' },
    { type: 'context', text: 'keep' },
  ]);
});

test('parseDiff treats ---/+++ lines after the first @@ as content', () => {
  const rows = parseDiff('@@ -1 +1 @@\n--- removed dashes\n+++ added pluses\n');
  assert.deepEqual(rows.map((r) => r.type), ['context', 'remove', 'add']);
});

test('parseDiff handles CRLF, a missing final newline, and empty input', () => {
  assert.deepEqual(parseDiff('-a\r\n+b'), [
    { type: 'remove', text: 'a' },
    { type: 'add', text: 'b' },
  ]);
  assert.deepEqual(parseDiff(''), []);
  assert.deepEqual(parseDiff('x\n\ny\n').map((r) => r.text), ['x', '', 'y']);
});
