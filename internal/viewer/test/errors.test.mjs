import test from 'node:test';
import assert from 'node:assert/strict';
import { errorLines, NO_SESSION, sourceNote } from '../js/errors.js';

test('invalid JSON line shows message, file name and parse error', () => {
  const lines = errorLines({
    kind: 'invalid_json',
    message: 'This file is not valid JSON',
    detail: 'Unexpected end',
    fileName: 'a.json',
  });
  assert.equal(lines[0], 'This file is not valid JSON');
  assert.ok(lines.join('\n').includes('a.json'));
  assert.ok(lines.join('\n').includes('Unexpected end'));
});

test('other errors show message then detail, with the file name when known', () => {
  const lines = errorLines({ kind: 'bad_order', message: 'M', detail: 'D', fileName: 'f.json' });
  assert.equal(lines[0], 'M');
  assert.ok(lines.includes('D'));
  assert.ok(lines.join('\n').includes('f.json'));
  assert.deepEqual(errorLines({ kind: 'x', message: 'M', detail: '' }), ['M']);
});

test('No session loaded text matches Requirement 9.1', () => {
  assert.equal(NO_SESSION.title, 'No session loaded');
  assert.equal(
    NO_SESSION.instructions,
    'Run `telltale export` and open the file here, or run `telltale open`',
  );
});

test('sourceNote: "Sample: LABEL. DESCRIPTION" for a sample, nothing for the user\'s own file', () => {
  assert.equal(sourceNote({ isSample: true, label: 'Fixed and proven', description: 'Kiro saw the test fail.' }), 'Sample: Fixed and proven. Kiro saw the test fail.');
  assert.equal(sourceNote({ isSample: true, label: 'Fixed and proven', description: null }), 'Sample: Fixed and proven.');
  assert.equal(sourceNote({ isSample: true, label: null, description: null }), 'Sample session');
  assert.equal(sourceNote({ isSample: false, label: null, description: null }), '');
  assert.equal(sourceNote(undefined), '');
});

test('sourceNote keeps recorded markup as text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  assert.equal(sourceNote({ isSample: true, label: evil, description: evil }), `Sample: ${evil}. ${evil}`);
});
