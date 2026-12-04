import test from 'node:test';
import assert from 'node:assert/strict';
import { errorLines, NO_SESSION, sourceNote, guarded, renderFailure } from '../js/errors.js';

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
    'Run `telltale open` to see the sessions recorded in your project, or open a session file saved with `telltale export`',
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

// V1: a render that throws ends in the error box, never a blank page.

test('renderFailure names the problem and keeps the export out of the message', () => {
  const e = renderFailure(new TypeError("Cannot read properties of null (reading 'findings')"));
  assert.equal(e.kind, 'render_failed');
  assert.equal(e.message, 'This session could not be shown');
  assert.match(e.detail, /Cannot read properties of null/);
  assert.deepEqual(errorLines(e), ['This session could not be shown', e.detail]);
  assert.match(renderFailure('plain string').detail, /plain string/);
  assert.equal(typeof renderFailure(undefined).detail, 'string');
});

test('guarded passes arguments through and returns the result', () => {
  const f = guarded((a, b) => a + b, () => assert.fail('no error expected'));
  assert.equal(f(2, 3), 5);
});

test('guarded hands a throw to the error handler and does not rethrow', () => {
  const seen = [];
  const f = guarded(() => {
    throw new Error('boom');
  }, (err) => seen.push(err));
  assert.doesNotThrow(() => f());
  assert.equal(seen.length, 1);
  assert.equal(seen[0].message, 'boom');
});

test('guarded survives a handler that throws too', () => {
  const f = guarded(() => {
    throw new Error('first');
  }, () => {
    throw new Error('second');
  });
  assert.doesNotThrow(() => f());
});

test('guarded also catches the rejection of an async function', async () => {
  const seen = [];
  const f = guarded(async () => {
    throw new Error('late');
  }, (err) => seen.push(err.message));
  await f();
  assert.deepEqual(seen, ['late']);
  assert.equal(await guarded(async () => 7, () => {})(), 7);
});

test('app.js sends the first render and every session switch through the guard', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  for (const name of ['render', 'chooseSession', 'chooseSample', 'chooseProjectSession', 'openFiles']) {
    assert.match(app, new RegExp(`const ${name} = guarded\\(`), `${name} is not guarded`);
  }
  assert.match(app, /guarded\(start, showFailure\)\(\)/);
});
