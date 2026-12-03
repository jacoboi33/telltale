// The bundled samples: exactly the files sample/index.json lists. Each must exist, validate,
// be sanitized and have the verdict its label promises. testdata/export/median-fix.export.json
// is the recorder's golden file and is not a sample.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateText } from '../js/validate.js';

const dir = new URL('../sample/', import.meta.url);
const text = (name) => readFileSync(fileURLToPath(new URL(name, dir)), 'utf8');
const index = JSON.parse(text('index.json'));
const goSource = readFileSync(fileURLToPath(new URL('../../export/export.go', import.meta.url)), 'utf8');
const toolVersion = (goSource.match(/ToolVersion = "([^"]+)"/) ?? [])[1] ?? 'unknown version';

// What each sample's label promises, keyed by file name.
const PROMISES = {
  'proven.export.json': { verdict: 'VERIFIED', rules: [] },
  'untested.export.json': { verdict: 'UNVERIFIED', rules: ['NO_TEST_RUN'] },
  'caught.export.json': { verdict: 'VERIFIED', rules: [], guardBeforePassingTest: true },
};

test('sample/ holds exactly the files index.json lists, plus index.json', () => {
  assert.deepEqual(readdirSync(fileURLToPath(dir)).sort(), ['index.json', ...index.map((e) => e.file)].sort());
});

for (const entry of index) {
  test(`${entry.file}: exists, validates and is sanitized`, () => {
    const raw = text(entry.file);
    const r = validateText(raw, entry.file);
    assert.equal(r.ok, true, r.message);
    assert.equal(r.export.sanitized, true, 'sanitized must be true');
    assert.ok(!raw.includes('/Users/'), 'text contains /Users/');
    assert.ok(!raw.includes('/home/'), 'text contains /home/');
  });

  test(`${entry.file}: has the verdict the label "${entry.label}" promises`, () => {
    const promise = PROMISES[entry.file];
    assert.ok(promise, `no promise is written down for ${entry.file}`);
    const exp = JSON.parse(text(entry.file));
    assert.equal(exp.verdict.verdict, promise.verdict);
    for (const rule of promise.rules) {
      assert.ok(exp.verdict.findings.some((f) => f.rule_id === rule), `finding ${rule} missing`);
    }
    if (promise.guardBeforePassingTest) {
      const guard = exp.events.find((e) => e.kind === 'guard');
      assert.ok(guard, 'a guard event is expected');
      assert.ok(
        exp.events.some((e) => e.seq > guard.seq && e.is_test_run && e.test_outcome === 'passed'),
        'a passing test run after the guard is expected',
      );
    }
  });
}

// One test for all samples: a sample recorded before the recorder wrote these members fails here,
// and only here. The samples are re-exported by the recorder, never edited by hand.
test('every sample carries the step and guard members', () => {
  const problems = [];
  for (const entry of index) {
    const exp = JSON.parse(text(entry.file));
    const missing = [];
    if (!exp.events.every((e) => Number.isInteger(e.step))) missing.push('events[].step');
    if (!('guard' in exp.verdict)) missing.push('verdict.guard');
    if (missing.length > 0) problems.push(`${entry.file} lacks ${missing.join(', ')}`);
  }
  assert.deepEqual(problems, [], `sample needs re-export with telltale ${toolVersion}`);
});

// The samples are re-exported outside the recorder's tests, so a sample may still lack the `label`
// member of recorder-and-verdict task 40. A missing label is accepted (the viewer shortens the
// command itself); a present one must be a string of at most 72 characters on one line, or null.
test('a sample may lack event.label, and a label it has is short', () => {
  for (const entry of index) {
    for (const e of JSON.parse(text(entry.file)).events) {
      if (!('label' in e)) continue;
      assert.ok(e.label === null || (typeof e.label === 'string' && [...e.label].length <= 72 && !/[\r\n]/.test(e.label)), `${entry.file} seq ${e.seq}`);
      assert.equal(e.label === null, typeof e.command !== 'string', `${entry.file} seq ${e.seq}: label is null exactly when there is no command`);
    }
  }
});
