import test from 'node:test';
import assert from 'node:assert/strict';
import { createLatest } from '../js/latest.js';

// A promise the test settles by hand.
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('two loads that finish out of order show the later choice', async () => {
  const run = createLatest();
  const a = deferred();
  const b = deferred();
  const shown = [];
  const first = run(() => a.promise, (r) => shown.push(r));
  const second = run(() => b.promise, (r) => shown.push(r));
  b.resolve('B'); // the later choice finishes first
  a.resolve('A'); // the older one finishes last
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
  assert.deepEqual(shown, ['B']);
});

test('in order, only the latest is shown too', async () => {
  const run = createLatest();
  const a = deferred();
  const b = deferred();
  const shown = [];
  const first = run(() => a.promise, (r) => shown.push(r));
  const second = run(() => b.promise, (r) => shown.push(r));
  a.resolve('A');
  await first;
  assert.deepEqual(shown, [], 'the older result is dropped even before the newer one arrives');
  b.resolve('B');
  await second;
  assert.deepEqual(shown, ['B']);
});

test('a single load is shown, and so is the next one after it', async () => {
  const run = createLatest();
  const shown = [];
  assert.equal(await run(async () => 1, (r) => shown.push(r)), true);
  assert.equal(await run(async () => 2, (r) => shown.push(r)), true);
  assert.deepEqual(shown, [1, 2]);
});

test('a failed older load does not reach the screen after a newer choice', async () => {
  const run = createLatest();
  const a = deferred();
  const shown = [];
  const first = run(() => a.promise, (r) => shown.push(r));
  await run(async () => 'newer', (r) => shown.push(r));
  a.resolve({ ok: false, error: 'late failure' });
  await first;
  assert.deepEqual(shown, ['newer']);
});

test('a load that throws leaves the counter usable and rethrows to the caller', async () => {
  const run = createLatest();
  await assert.rejects(run(async () => {
    throw new Error('network');
  }, () => assert.fail('nothing to show')), /network/);
  const shown = [];
  await run(async () => 'ok', (r) => shown.push(r));
  assert.deepEqual(shown, ['ok']);
});

test('app.js uses one counter for the sample switch and the session switch', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.equal((app.match(/createLatest\(\)/g) ?? []).length, 1);
  assert.match(app, /latestChoice\(\(\) => loadSample\(/);
  assert.match(app, /latestChoice\(\(\) => loadServerSession\(/);
});
