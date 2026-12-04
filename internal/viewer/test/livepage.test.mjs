// The page's live behaviour without a page (viewer-design task 58): when it polls, what it asks and
// what it hands back. No DOM: the state, the network and the timers are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLivePage } from '../js/livepage.js';
import { createLatest } from '../js/latest.js';
import { fixture } from './fixtures.mjs';

const exp = (id, label = 'UNVERIFIED') => {
  const e = JSON.parse(JSON.stringify(fixture('caught-guard')));
  e.session.session_id = id;
  e.verdict.verdict = label;
  return e;
};
const eventsOf = (e) => e.events.length; // 10
const serverSession = (id) => ({ fromServer: true, isSample: false, export: exp(id) });
const fileSession = (id) => ({ fromServer: false, isSample: false, export: exp(id) });
const sampleSession = (id) => ({ fromServer: false, isSample: true, export: exp(id) });
const stateText = (newest, ...counts) => JSON.stringify({ newest, sessions: counts.map(([id, events]) => ({ session_id: id, events })) });

function rig({ staticMode = false, localMode = true, waiting = false, sessions = [], hidden = false, answers = {} } = {}) {
  const r = {
    state: { sessions, activeSessionIndex: 0, projectSessions: sessions[0] ? [{ session_id: sessions[0].export.session.session_id }] : [], live: false, liveStatus: null, waiting },
    ctx: { staticMode, localMode },
    calls: [],
    timers: new Map(),
    nextId: 1,
    hidden,
    outcomes: [],
    statuses: [],
    answers,
    latest: createLatest(),
  };
  r.fetchFn = async (url) => {
    r.calls.push(url);
    const a = typeof r.answers[url] === 'function' ? r.answers[url]() : r.answers[url];
    if (a === undefined) throw new TypeError('network error');
    if (typeof a === 'number') return { ok: false, status: a, text: async () => '' };
    return { ok: true, status: 200, text: async () => a };
  };
  r.page = createLivePage({
    state: r.state,
    context: () => ({ ...r.ctx, waiting: r.state.waiting }),
    fetchFn: r.fetchFn,
    latest: r.latest,
    isHidden: () => r.hidden,
    setTimer: (fn, ms) => { const id = r.nextId++; r.timers.set(id, { fn, ms }); return id; },
    clearTimer: (id) => r.timers.delete(id),
    onStatus: (s) => r.statuses.push(s),
    onOutcome: (o) => r.outcomes.push(o),
  });
  r.fire = async () => {
    const [id, t] = [...r.timers.entries()][0];
    r.timers.delete(id);
    t.fn();
    await new Promise((res) => setTimeout(res, 5));
  };
  return r;
}

test('the static demo never polls: no timer, no request, not live', () => {
  for (const session of [sampleSession('x'), null]) {
    const r = rig({ staticMode: true, localMode: false, sessions: session ? [session] : [] });
    assert.equal(r.page.sync(), false);
    assert.equal(r.timers.size, 0);
    assert.deepEqual(r.calls, []);
    assert.equal(r.state.live, false);
    assert.equal(r.state.liveStatus, null);
  }
  const hostile = rig({ staticMode: true, localMode: true, sessions: [serverSession('x')] });
  assert.equal(hostile.page.sync(), false, 'even a static copy that somehow holds a server session');
  assert.equal(hostile.timers.size, 0);
});

test('an opened file and a bundled sample never poll, on a page that has a server', () => {
  for (const session of [fileSession('f'), sampleSession('s')]) {
    const r = rig({ sessions: [session] });
    assert.equal(r.page.sync(), false);
    assert.equal(r.timers.size, 0);
    assert.deepEqual(r.calls, []);
    assert.equal(r.state.live, false);
  }
  const noServer = rig({ localMode: false, sessions: [sampleSession('s')] });
  assert.equal(noServer.page.sync(), false);
});

test('a recorded project session polls: live, the first check in 2 seconds', () => {
  const r = rig({ sessions: [serverSession('a')] });
  assert.equal(r.page.sync(), true);
  assert.equal(r.state.live, true);
  assert.equal(r.state.liveStatus, 'live');
  assert.deepEqual([...r.timers.values()].map((t) => t.ms), [2000]);
  assert.deepEqual(r.calls, [], 'nothing is asked until the timer fires');
  r.page.sync();
  assert.equal(r.timers.size, 1, 'sync again does not start a second timer');
});

test('the page waiting for the first session polls; opening a file stops it, and the server session starts it again', () => {
  const r = rig({ waiting: true });
  assert.equal(r.page.sync(), true);
  r.state.waiting = false;
  r.state.sessions = [fileSession('f')];
  assert.equal(r.page.sync(), false);
  assert.equal(r.timers.size, 0);
  assert.equal(r.state.live, false);
  assert.equal(r.state.liveStatus, null);
  r.state.sessions = [fileSession('f'), serverSession('a')];
  r.state.activeSessionIndex = 1;
  assert.equal(r.page.sync(), true);
  assert.equal(r.state.liveStatus, 'live');
});

test('a check with nothing new asks /state.json once and hands nothing back', async () => {
  const r = rig({ sessions: [serverSession('a')], answers: { '/state.json': stateText('a', ['a', 10]) } });
  r.page.sync();
  await r.fire();
  assert.deepEqual(r.calls, ['/state.json']);
  assert.deepEqual(r.outcomes, []);
  assert.deepEqual([...r.timers.values()].map((t) => t.ms), [2000], 'and the next check is scheduled');
  assert.equal(r.state.liveStatus, 'live');
});

test('the baseline is the export on screen: more events than it holds make a reload, with no earlier state fetched', async () => {
  const shown = serverSession('a');
  assert.equal(eventsOf(shown.export), 10);
  const r = rig({ sessions: [shown], answers: { '/state.json': stateText('a', ['a', 11]), '/export.json?session=a': JSON.stringify(exp('a', 'VERIFIED')) } });
  r.page.sync();
  await r.fire();
  assert.deepEqual(r.calls, ['/state.json', '/export.json?session=a']);
  assert.equal(r.outcomes.length, 1);
  assert.equal(r.outcomes[0].kind, 'reload');
  assert.equal(r.outcomes[0].session.export.verdict.verdict, 'VERIFIED');
});

test('a first event while waiting is handed back as a switch', async () => {
  const r = rig({
    waiting: true,
    answers: { '/state.json': stateText('a', ['a', 1]), '/export.json?session=a': JSON.stringify(exp('a')), '/sessions.json': JSON.stringify([{ session_id: 'a' }]) },
  });
  r.page.sync();
  await r.fire();
  assert.equal(r.outcomes[0].kind, 'switch');
});

test('a failed check says the connection is lost, hands back nothing, and tries again later (4 s after the second)', async () => {
  const r = rig({ sessions: [serverSession('a')], answers: {} });
  r.page.sync();
  await r.fire();
  assert.equal(r.state.liveStatus, 'lost');
  assert.deepEqual(r.outcomes, []);
  assert.deepEqual([...r.timers.values()].map((t) => t.ms), [2000]);
  await r.fire();
  assert.deepEqual([...r.timers.values()].map((t) => t.ms), [4000]);
  r.answers['/state.json'] = stateText('a', ['a', 10]);
  await r.fire();
  assert.equal(r.state.liveStatus, 'live');
  assert.deepEqual([...r.timers.values()].map((t) => t.ms), [2000]);
});

test('a session picked by hand while a check is in flight wins: the late result is dropped, the connection is still fine', async () => {
  const r = rig({ sessions: [serverSession('a')] });
  r.answers['/state.json'] = () => {
    r.latest(async () => 'picked', () => {}); // a manual choice begins
    return stateText('a', ['a', 14]);
  };
  r.answers['/export.json?session=a'] = JSON.stringify(exp('a'));
  r.page.sync();
  await r.fire();
  assert.deepEqual(r.outcomes, []);
  assert.equal(r.state.liveStatus, 'live');
});

test('a hidden tab asks nothing; showing it asks at once', async () => {
  const r = rig({ sessions: [serverSession('a')], hidden: true, answers: { '/state.json': stateText('a', ['a', 10]) } });
  r.page.sync();
  assert.equal(r.timers.size, 0);
  assert.deepEqual(r.calls, []);
  r.hidden = false;
  r.page.visibilityChanged();
  await new Promise((res) => setTimeout(res, 5));
  assert.deepEqual(r.calls, ['/state.json']);
});

test('the baseline follows the session on screen: after a switch by hand, the new one is compared with its own export', async () => {
  const r = rig({ sessions: [serverSession('a')], answers: { '/state.json': stateText('a', ['a', 10]) } });
  r.page.sync();
  await r.fire();
  r.state.sessions = [serverSession('b')];
  r.state.projectSessions = [{ session_id: 'a' }, { session_id: 'b' }];
  r.answers['/state.json'] = stateText('a', ['a', 10], ['b', 10]);
  await r.fire();
  assert.deepEqual(r.outcomes, [], 'b has the events its export holds, and a is not shown');
});
