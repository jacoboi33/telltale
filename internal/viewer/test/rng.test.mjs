import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, int, pick, lines } from './rng.mjs';

function take(rng, n) {
  return Array.from({ length: n }, () => rng());
}

test('same seed gives the same sequence', () => {
  assert.deepEqual(take(mulberry32(42), 50), take(mulberry32(42), 50));
});

test('different seeds give different sequences', () => {
  assert.notDeepEqual(take(mulberry32(1), 10), take(mulberry32(2), 10));
});

test('values are in [0, 1)', () => {
  for (const v of take(mulberry32(7), 1000)) {
    assert.ok(v >= 0 && v < 1, `value ${v} out of range`);
  }
});

test('int stays within inclusive bounds and reaches both ends', () => {
  const rng = mulberry32(3);
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const v = int(rng, 2, 5);
    assert.ok(Number.isInteger(v) && v >= 2 && v <= 5, `int gave ${v}`);
    seen.add(v);
  }
  assert.deepEqual([...seen].sort(), [2, 3, 4, 5]);
});

test('pick returns members of the array, deterministically', () => {
  const arr = ['a', 'b', 'c'];
  const a = Array.from({ length: 20 }, ((rng) => () => pick(rng, arr))(mulberry32(9)));
  const b = Array.from({ length: 20 }, ((rng) => () => pick(rng, arr))(mulberry32(9)));
  assert.deepEqual(a, b);
  for (const v of a) assert.ok(arr.includes(v));
});

test('lines returns an array of strings, deterministically', () => {
  const a = lines(mulberry32(11));
  const b = lines(mulberry32(11));
  assert.deepEqual(a, b);
  assert.ok(Array.isArray(a));
  for (const l of a) assert.equal(typeof l, 'string');
});
