// A check that finishes late must not overwrite what the person chose or opened (viewer-design task 64).
// Real pieces: the live page, its request counter, the by-hand choices and the module that applies
// an outcome. Only the network, the timers and the drawing are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLivePage } from '../js/livepage.js';
import { createLatest } from '../js/latest.js';
import { createChoices } from '../js/choices.js';
import { applyOutcome } from '../js/liveapply.js';
import { prepareSession } from '../js/steps.js';
import { mergeSessions } from '../js/sessions.js';
import { initialSelection } from '../js/story.js';
import { fixture } from './fixtures.mjs';

const exp = (id) => {
  const e = JSON.parse(JSON.stringify(fixture('caught-guard')));
  e.session.session_id = id;
  return e;
};
const made = (id, fields = {}) => prepareSession({ fromServer: true, isSample: false, fileName: `${id}.json`, export: exp(id), ...fields });
const okResponse = (text) => ({ ok: true, status: 200, text: async () => text });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

// A page showing server session A, with a file open beside it. The check for A finds 4 more events
// but its /state.json answer is held until the test lets it go.
function rig({ cancelOnChoice = true } = {}) {
  const file = made('F', { fromServer: false });
  const state = {
    sessions: [made('A'), file], samples: [], projectSessions: [{ session_id: 'A' }], activeSessionIndex: 0,
    selection: 0, activeFindingIndex: null, waiting: false, live: false, liveStatus: null,
  };
  const r = { state, file, applied: [], dropped: [], timers: [], held: deferred(), latest: createLatest(), renders: 0 };
  const total = exp('A').events.length + 4;
  r.fetchFn = async (url) => {
    if (url === '/state.json') {
      await r.held.promise;
      return okResponse(JSON.stringify({ newest: 'A', sessions: [{ session_id: 'A', events: total }] }));
    }
    if (url === '/export.json?session=A') return okResponse(JSON.stringify(exp('A')));
    throw new TypeError(`unexpected ${url}`);
  };
  r.page = createLivePage({
    state,
    context: () => ({ staticMode: false, localMode: true, waiting: state.waiting }),
    fetchFn: r.fetchFn,
    latest: r.latest,
    isHidden: () => false,
    setTimer: (fn) => { r.timers.push(fn); return r.timers.length; },
    clearTimer: () => {},
    onStatus: () => {},
    onOutcome: (outcome) => {
      const result = applyOutcome(state, outcome);
      (result.dropped ? r.dropped : r.applied).push(outcome.kind);
      Object.assign(state, result.state);
    },
  });
  // The page's own functions of app.js, in the shape choices.js is given them.
  const addSessions = (sessions) => {
    if (sessions.length === 0) return;
    sessions.forEach(prepareSession);
    const merged = mergeSessions(state.sessions, sessions);
    state.sessions = merged.sessions;
    setActiveSession(merged.activeIndex);
  };
  const setActiveSession = (index) => {
    state.activeSessionIndex = index;
    state.selection = initialSelection(state.sessions[index]);
    state.activeFindingIndex = null;
  };
  r.opened = [];
  r.choices = createChoices({
    latest: cancelOnChoice ? r.latest : { cancel() {} }, // a page that forgot the counter
    setActiveSession,
    addSessions,
    loadFiles: async (files) => ({ sessions: files, errors: [] }),
    setError: (errors) => { r.opened.push(errors); },
    render: () => { r.renders += 1; },
  });
  r.startCheck = async () => {
    r.page.sync();
    r.timers.shift()(); // the poll's timer fires: the check begins and waits for /state.json
    await settle();
  };
  return r;
}

test('a session chosen while a check is in flight is not overwritten by its result', async () => {
  const r = rig();
  await r.startCheck();
  const chosen = r.state.sessions[1];
  r.choices.chooseSession(1);
  assert.equal(r.state.sessions[r.state.activeSessionIndex], chosen);
  r.held.resolve();
  await settle();
  assert.equal(r.state.sessions[r.state.activeSessionIndex], chosen, 'the shown session did not change');
  assert.equal(r.state.sessions[0].export.events.length, exp('A').events.length, 'the session A on the list was not replaced either');
  assert.deepEqual([r.applied, r.dropped], [[], []], 'the late result never reached the page');
  assert.equal(r.renders, 1, 'only the choice drew the page');
});

test('a file opened while a check is in flight is not overwritten by its result', async () => {
  const r = rig();
  await r.startCheck();
  const opened = made('A', { fromServer: false, fileName: 'a.export.json' }); // the same session, as a file
  await r.choices.openFiles([opened]);
  const shownBefore = r.state.sessions[r.state.activeSessionIndex];
  assert.equal(shownBefore, opened);
  r.held.resolve();
  await settle();
  assert.equal(r.state.sessions[r.state.activeSessionIndex], opened, 'the shown session did not change');
  assert.equal(opened.export.events.length, exp('A').events.length);
  assert.deepEqual([r.applied, r.dropped], [[], []]);
});

test('a file that failed to open still leaves the page as it was', async () => {
  const r = rig();
  await r.startCheck();
  const shown = r.state.sessions[r.state.activeSessionIndex];
  await r.choices.openFiles([]);
  assert.equal(r.state.sessions[r.state.activeSessionIndex], shown);
  assert.deepEqual(r.opened, [[]]);
});

test('without the counter the module that applies an outcome still refuses a result for a session no longer shown', async () => {
  const r = rig({ cancelOnChoice: false });
  await r.startCheck();
  const chosen = r.state.sessions[1];
  r.choices.chooseSession(1);
  r.held.resolve();
  await settle();
  assert.deepEqual([r.applied, r.dropped], [[], ['reload']], 'the check delivered it and the page dropped it');
  assert.equal(r.state.sessions[r.state.activeSessionIndex], chosen);

  const s = rig({ cancelOnChoice: false });
  await s.startCheck();
  const opened = made('A', { fromServer: false, fileName: 'a.export.json' });
  await s.choices.openFiles([opened]);
  s.held.resolve();
  await settle();
  assert.deepEqual([s.applied, s.dropped], [[], ['reload']]);
  assert.equal(s.state.sessions[s.state.activeSessionIndex], opened);
});

test('with nothing chosen the same check does reload the session on screen', async () => {
  const r = rig();
  await r.startCheck();
  r.held.resolve();
  await settle();
  assert.deepEqual(r.applied, ['reload']);
});
