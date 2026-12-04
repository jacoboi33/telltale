// The scheduler of a page that follows a session (viewer-design task 57): one check at a time,
// paused while the tab is hidden, backing off when a check fails. Timers and visibility are handed in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoller } from '../js/poller.js';

// Fake timers: the test says when the next one fires. A check is a promise the test settles.
function harness({ hidden = false } = {}) {
  const h = {
    hidden,
    timers: new Map(),
    nextId: 1,
    checks: [],
    inFlight: 0,
    maxInFlight: 0,
    statuses: [],
    started: 0,
  };
  const poller = createPoller({
    check: () => {
      h.started += 1;
      h.inFlight += 1;
      h.maxInFlight = Math.max(h.maxInFlight, h.inFlight);
      return new Promise((resolve) => {
        h.checks.push((ok) => {
          h.inFlight -= 1;
          if (ok === 'throw') resolve(Promise.reject(new Error('boom')));
          else resolve(ok);
        });
      });
    },
    isHidden: () => h.hidden,
    setTimer: (fn, ms) => {
      const id = h.nextId++;
      h.timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => h.timers.delete(id),
    onStatus: (s) => h.statuses.push(s),
  });
  h.poller = poller;
  h.pendingMs = () => [...h.timers.values()].map((t) => t.ms);
  h.fire = () => {
    const [id, t] = [...h.timers.entries()][0];
    h.timers.delete(id);
    t.fn();
  };
  h.finish = async (ok) => {
    h.checks.shift()(ok);
    await new Promise((r) => setImmediate(r));
  };
  return h;
}

test('start says live and waits 2 seconds before the first check; a second start changes nothing', () => {
  const h = harness();
  h.poller.start();
  h.poller.start();
  assert.deepEqual(h.statuses, ['live']);
  assert.deepEqual(h.pendingMs(), [2000]);
  assert.equal(h.started, 0);
});

test('a good check schedules the next one 2 seconds later, and stays live', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  assert.equal(h.started, 1);
  await h.finish(true);
  assert.deepEqual(h.pendingMs(), [2000]);
  assert.deepEqual(h.statuses, ['live']);
});

test('a failed check backs off 2, 4, 8 ... up to 30 seconds, says so, and a good one recovers', async () => {
  const h = harness();
  h.poller.start();
  const delays = [];
  for (let i = 0; i < 8; i++) {
    h.fire();
    await h.finish(false);
    delays.push(...h.pendingMs());
  }
  assert.deepEqual(delays, [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
  assert.deepEqual(h.statuses, ['live', 'lost'], 'reported once, not on every failure');
  h.fire();
  await h.finish(true);
  assert.deepEqual(h.statuses, ['live', 'lost', 'live']);
  assert.deepEqual(h.pendingMs(), [2000]);
});

test('a check that throws is a failed check', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  await h.finish('throw');
  assert.deepEqual(h.statuses, ['live', 'lost']);
  assert.deepEqual(h.pendingMs(), [2000]);
});

test('never more than one check in flight, however often the tab is shown and hidden', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  for (let i = 0; i < 5; i++) {
    h.hidden = true;
    h.poller.visibilityChanged();
    h.hidden = false;
    h.poller.visibilityChanged();
  }
  assert.equal(h.started, 1, 'the check in flight is the only one');
  assert.equal(h.maxInFlight, 1);
  await h.finish(true);
  assert.equal(h.maxInFlight, 1);
});

test('a hidden tab makes no request: the pending timer is dropped, and nothing is scheduled', async () => {
  const h = harness();
  h.poller.start();
  h.hidden = true;
  h.poller.visibilityChanged();
  assert.deepEqual(h.pendingMs(), []);
  assert.equal(h.started, 0);
  assert.deepEqual(h.statuses, ['live'], 'the mark does not change while hidden');
});

test('a check that finishes after the tab was hidden does not schedule another', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  h.hidden = true;
  h.poller.visibilityChanged();
  await h.finish(true);
  assert.deepEqual(h.pendingMs(), []);
  assert.equal(h.started, 1);
});

test('when the tab is visible again the page checks at once, then every 2 seconds', async () => {
  const h = harness();
  h.poller.start();
  h.hidden = true;
  h.poller.visibilityChanged();
  h.hidden = false;
  h.poller.visibilityChanged();
  assert.equal(h.started, 1, 'a check straight away: the page may be stale');
  assert.deepEqual(h.pendingMs(), []);
  await h.finish(true);
  assert.deepEqual(h.pendingMs(), [2000]);
});

test('a page that starts in a hidden tab waits for it to show', () => {
  const h = harness({ hidden: true });
  h.poller.start();
  assert.deepEqual(h.pendingMs(), []);
  assert.equal(h.started, 0);
  h.hidden = false;
  h.poller.visibilityChanged();
  assert.equal(h.started, 1);
});

test('after a failure the backoff survives hiding the tab, and showing it checks at once', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  await h.finish(false);
  h.fire();
  await h.finish(false);
  assert.deepEqual(h.pendingMs(), [4000]);
  h.hidden = true;
  h.poller.visibilityChanged();
  h.hidden = false;
  h.poller.visibilityChanged();
  assert.equal(h.started, 3);
  await h.finish(false);
  assert.deepEqual(h.pendingMs(), [8000], 'the failure count was kept');
});

test('stop drops the timer and a late result changes nothing', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  h.poller.stop();
  await h.finish(false);
  assert.deepEqual(h.pendingMs(), []);
  assert.deepEqual(h.statuses, ['live', null]);
  h.poller.visibilityChanged();
  assert.equal(h.started, 1, 'a stopped poller does not wake up');
});

test('start after stop begins again with no failures counted', async () => {
  const h = harness();
  h.poller.start();
  h.fire();
  await h.finish(false);
  h.poller.stop();
  h.poller.start();
  assert.deepEqual(h.pendingMs(), [2000]);
  assert.deepEqual(h.statuses.slice(-2), [null, 'live']);
});

test('running says whether it is started', () => {
  const h = harness();
  assert.equal(h.poller.running(), false);
  h.poller.start();
  assert.equal(h.poller.running(), true);
  h.poller.stop();
  assert.equal(h.poller.running(), false);
});
