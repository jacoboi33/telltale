// What the page does with what a check found (viewer-design task 63): state in, state out, no page.
// The reload, the switch and the menu, and the cases where nothing may change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOutcome } from '../js/liveapply.js';
import { prepareSession } from '../js/steps.js';
import { fixture } from './fixtures.mjs';

const exp = (id, { verdict = 'UNVERIFIED', rules = ['NO_TEST_RUN', 'LAST_TEST_FAILED'], events = null } = {}) => {
  const e = JSON.parse(JSON.stringify(fixture('caught-guard')));
  e.session.session_id = id;
  e.verdict.verdict = verdict;
  e.verdict.findings = rules.map((rule_id) => ({ rule_id, explanation: 'x', severity: 'error', evidence: [] }));
  if (events !== null) e.events = e.events.slice(0, events);
  return e;
};
// A session as the page holds it: prepared, so it has steps.
const made = (id, extra = {}, fields = {}) => prepareSession({ fromServer: true, isSample: false, fileName: `${id}.json`, export: exp(id, extra), ...fields });
const listing = (...ids) => ids.map((session_id) => ({ session_id, verdict: 'UNVERIFIED', steps: 1, event_count: 1 }));

const baseState = (over = {}) => ({
  sessions: [made('A')],
  samples: [],
  projectSessions: listing('A'),
  activeSessionIndex: 0,
  selection: 2,
  activeFindingIndex: null,
  waiting: false,
  ...over,
});

// ---- reload ----

test('a reload puts the new session in the place of the one on screen and remembers what it replaced', () => {
  const state = baseState();
  const before = state.sessions[0];
  const next = made('A');
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: next, list: null });
  assert.equal(r.dropped, false);
  assert.equal(r.state.sessions[0], next);
  assert.equal(next.replaces, before);
  assert.equal(r.state.activeSessionIndex, 0);
});

test('a reload keeps the other sessions on the page where they are', () => {
  const file = made('F', {}, { fromServer: false });
  const state = baseState({ sessions: [file, made('A')], activeSessionIndex: 1 });
  const next = made('A');
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: next, list: null });
  assert.equal(r.state.sessions[0], file);
  assert.equal(r.state.sessions[1], next);
  assert.equal(r.state.activeSessionIndex, 1);
});

test('a reload does not change the state it was given', () => {
  const state = baseState({ activeFindingIndex: 0 });
  const snapshot = { sessions: [...state.sessions], projectSessions: state.projectSessions, selection: state.selection, activeFindingIndex: state.activeFindingIndex };
  applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A', { verdict: 'VERIFIED' }), list: null });
  assert.equal(state.sessions.length, snapshot.sessions.length);
  assert.equal(state.sessions[0], snapshot.sessions[0]);
  assert.equal(state.projectSessions, snapshot.projectSessions);
  assert.equal(state.selection, snapshot.selection);
  assert.equal(state.activeFindingIndex, snapshot.activeFindingIndex);
});

test('a reload whose first finding has the same rule id keeps the finding the person opened', () => {
  const state = baseState({ activeFindingIndex: 0 });
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A', { rules: ['NO_TEST_RUN', 'OTHER'] }), list: null });
  assert.equal(r.state.activeFindingIndex, 0);
});

test('a reload whose first finding has a different rule id clears the opened finding', () => {
  const state = baseState({ activeFindingIndex: 0 });
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A', { rules: ['LAST_TEST_FAILED'] }), list: null });
  assert.equal(r.state.activeFindingIndex, null);
});

test('a reload that has no findings list clears the opened finding instead of calling it the same', () => {
  const state = baseState({ activeFindingIndex: 0 });
  const bare = made('A');
  delete bare.export.verdict.findings;
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: bare, list: null });
  assert.equal(r.state.activeFindingIndex, null);
});

test('with no opened finding a reload leaves it unset', () => {
  const r = applyOutcome(baseState(), { kind: 'reload', shownId: 'A', session: made('A'), list: null });
  assert.equal(r.state.activeFindingIndex, null);
});

test('a person on the last step stays on the last step when events were added, anyone else keeps the step', () => {
  const short = made('A', { events: 6 });
  const last = short.steps.length - 1;
  const onLast = baseState({ sessions: [short], selection: last });
  const grown = made('A');
  assert.ok(grown.steps.length > short.steps.length);
  assert.equal(applyOutcome(onLast, { kind: 'reload', shownId: 'A', session: grown, list: null }).state.selection, grown.steps.length - 1);
  const elsewhere = baseState({ sessions: [made('A', { events: 6 })], selection: 0 });
  assert.equal(applyOutcome(elsewhere, { kind: 'reload', shownId: 'A', session: made('A'), list: null }).state.selection, 0);
});

test('a reload brings the menu entry up to date, or takes the list the check brought', () => {
  const next = made('A', { verdict: 'VERIFIED' });
  const patched = applyOutcome(baseState(), { kind: 'reload', shownId: 'A', session: next, list: null }).state.projectSessions;
  assert.equal(patched[0].verdict, 'VERIFIED');
  assert.equal(patched[0].steps, next.steps.length);
  const given = listing('B', 'A');
  assert.equal(applyOutcome(baseState(), { kind: 'reload', shownId: 'A', session: made('A'), list: given }).state.projectSessions, given);
});

test('a reload says the verdict once, when it changed, and says nothing when it did not', () => {
  const changed = applyOutcome(baseState(), { kind: 'reload', shownId: 'A', session: made('A', { verdict: 'VERIFIED' }), list: null });
  assert.equal(changed.said, 'Verdict is now VERIFIED');
  const same = applyOutcome(baseState(), { kind: 'reload', shownId: 'A', session: made('A'), list: null });
  assert.equal(same.said, null);
});

test('a reload prepares the session once', () => {
  const calls = [];
  const next = made('A');
  applyOutcome(baseState(), { kind: 'reload', shownId: 'A', session: next, list: null }, { prepare: (s) => { calls.push(s); return s; } });
  assert.deepEqual(calls, [next]);
});

test('a reload when no session is on screen changes nothing and says nothing', () => {
  for (const state of [baseState({ sessions: [], projectSessions: [] }), baseState({ activeSessionIndex: 3 })]) {
    const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A'), list: null });
    assert.equal(r.dropped, true);
    assert.equal(r.state, state);
    assert.equal(r.said, null);
  }
});

// ---- switch ----

test('a switch shows the newer session, drops the server sessions it replaces and keeps the files', () => {
  const file = made('F', {}, { fromServer: false });
  const state = baseState({ sessions: [file, made('A')], activeSessionIndex: 1, activeFindingIndex: 1 });
  const next = made('B', { verdict: 'VERIFIED' });
  const r = applyOutcome(state, { kind: 'switch', shownId: 'A', session: next, list: listing('B', 'A') });
  assert.equal(r.dropped, false);
  assert.ok(r.state.sessions.includes(file));
  assert.ok(r.state.sessions.includes(next));
  assert.equal(r.state.sessions.some((s) => s.export.session.session_id === 'A'), false);
  assert.equal(r.state.sessions[r.state.activeSessionIndex], next);
  assert.equal(r.state.activeFindingIndex, null);
  assert.equal(r.state.waiting, false);
  assert.deepEqual(r.state.projectSessions.map((e) => e.session_id), ['B', 'A']);
  assert.equal(r.said, 'Verdict is now VERIFIED');
});

test('a switch follows to the newest step of the new session', () => {
  const next = made('B');
  const r = applyOutcome(baseState(), { kind: 'switch', shownId: 'A', session: next, list: null });
  assert.equal(r.state.selection, next.steps.length - 1);
});

test('a switch to a session with no steps selects nothing', () => {
  const next = made('B');
  next.export.events = [];
  next.export.pairings = [];
  const r = applyOutcome(baseState(), { kind: 'switch', shownId: 'A', session: next, list: null }, { prepare: (s) => Object.assign(s, { steps: [], evidence: new Map() }) });
  assert.equal(r.state.selection, null);
});

test('a switch with no list leaves the menu as it was', () => {
  const state = baseState();
  const r = applyOutcome(state, { kind: 'switch', shownId: 'A', session: made('B'), list: null });
  assert.equal(r.state.projectSessions, state.projectSessions);
});

test('a switch prepares the session once, not again when it is added to the list', () => {
  const calls = [];
  const next = made('B');
  applyOutcome(baseState(), { kind: 'switch', shownId: 'A', session: next, list: null }, { prepare: (s) => { calls.push(s); return s; } });
  assert.deepEqual(calls, [next]);
});

test('the first session of a page that was waiting is shown, and the waiting ends', () => {
  const state = baseState({ sessions: [], projectSessions: [], waiting: true, selection: null, activeSessionIndex: 0 });
  const next = made('B');
  const r = applyOutcome(state, { kind: 'switch', shownId: null, session: next, list: listing('B') });
  assert.equal(r.dropped, false);
  assert.equal(r.state.waiting, false);
  assert.deepEqual(r.state.sessions, [next]);
  assert.equal(r.state.activeSessionIndex, 0);
  assert.equal(r.said, null, 'there was no verdict before, so nothing changed');
});

// ---- menu ----

test('a menu outcome replaces the list and nothing else', () => {
  const state = baseState({ activeFindingIndex: 0 });
  const list = listing('B', 'A');
  const r = applyOutcome(state, { kind: 'menu', shownId: 'A', list });
  assert.equal(r.dropped, false);
  assert.equal(r.state.projectSessions, list);
  assert.equal(r.state.sessions, state.sessions);
  assert.equal(r.state.selection, state.selection);
  assert.equal(r.state.activeFindingIndex, 0);
  assert.equal(r.said, null);
});

test('a menu outcome with no session on screen still brings the list', () => {
  const list = listing('B');
  const r = applyOutcome(baseState({ sessions: [], projectSessions: [] }), { kind: 'menu', shownId: null, list });
  assert.equal(r.state.projectSessions, list);
});

test('an outcome of a kind the page does not know changes nothing', () => {
  const state = baseState();
  for (const outcome of [{ kind: 'other' }, {}, null]) {
    const r = applyOutcome(state, outcome);
    assert.equal(r.dropped, true);
    assert.equal(r.state, state);
    assert.equal(r.said, null);
  }
});

// ---- the step the page follows to is not announced; only a change of verdict is ----

test('every applied outcome marks the selection it ends on as announced, so following a session is silent', () => {
  const state = baseState();
  const reload = applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A', { events: 6 }), list: null });
  assert.equal(reload.announced, reload.state.selection);
  const sw = applyOutcome(state, { kind: 'switch', shownId: 'A', session: made('B'), list: null });
  assert.equal(sw.announced, sw.state.selection);
  const menu = applyOutcome(state, { kind: 'menu', shownId: 'A', list: listing('B', 'A') });
  assert.equal(menu.announced, state.selection);
});

// ---- a result that arrives after the person chose something else is not applied (F-4) ----

test('a reload for a session that is no longer the one on screen changes nothing', () => {
  const file = made('F', {}, { fromServer: false });
  const state = baseState({ sessions: [made('A'), file], activeSessionIndex: 1 }); // the person chose the other session
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A'), list: null });
  assert.equal(r.dropped, true);
  assert.equal(r.state, state);
  assert.equal(r.said, null);
});

test('a reload does not overwrite a file the person opened, even a file of the same session', () => {
  const file = made('A', {}, { fromServer: false, fileName: 'a.export.json' });
  const state = baseState({ sessions: [file], activeSessionIndex: 0 });
  const r = applyOutcome(state, { kind: 'reload', shownId: 'A', session: made('A'), list: null });
  assert.equal(r.dropped, true);
  assert.equal(r.state.sessions[0], file);
});

test('a reload does not overwrite a bundled sample', () => {
  const sample = made('A', {}, { fromServer: false, isSample: true });
  const r = applyOutcome(baseState({ sessions: [sample] }), { kind: 'reload', shownId: 'A', session: made('A'), list: null });
  assert.equal(r.dropped, true);
});

test('a switch decided for one session is dropped when another is on screen', () => {
  const state = baseState({ sessions: [made('A'), made('C')], activeSessionIndex: 1 });
  const r = applyOutcome(state, { kind: 'switch', shownId: 'A', session: made('B'), list: listing('B', 'A') });
  assert.equal(r.dropped, true);
  assert.equal(r.state, state);
});

test('a switch for a page that was waiting is dropped when a file was opened since', () => {
  const file = made('F', {}, { fromServer: false });
  const state = baseState({ sessions: [file], waiting: true });
  const r = applyOutcome(state, { kind: 'switch', shownId: null, session: made('B'), list: listing('B') });
  assert.equal(r.dropped, true);
  assert.equal(r.state.sessions[0], file);
});

test('a menu outcome is still applied when another session was chosen: the list is true whatever is on screen', () => {
  const state = baseState({ sessions: [made('A'), made('C')], activeSessionIndex: 1 });
  const list = listing('B', 'A', 'C');
  const r = applyOutcome(state, { kind: 'menu', shownId: 'A', list });
  assert.equal(r.dropped, false);
  assert.equal(r.state.projectSessions, list);
});
