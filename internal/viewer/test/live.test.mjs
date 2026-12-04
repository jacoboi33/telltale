// The decisions of a page that follows a session as it is recorded (viewer-design task 57).
// Pure: no DOM, no fetch, no timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POLL_MS, MAX_DELAY_MS, delayAfter, shouldPoll, baseline, decide, selectionAfter, verdictAnnouncement, markFor, patchListing, sameFinding,
} from '../js/live.js';

const state = (newest, ...counts) => ({ newest, sessions: counts.map(([id, events]) => ({ id, events })) });

test('the interval is 2 seconds, and a failure backs off 2, 4, 8 ... up to 30 seconds', () => {
  assert.equal(POLL_MS, 2000);
  assert.equal(MAX_DELAY_MS, 30000);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 50, 1000].map(delayAfter), [2000, 2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
});

test('delayAfter never decreases as failures pile up and never exceeds the cap', () => {
  let last = 0;
  for (let n = 0; n < 200; n++) {
    const d = delayAfter(n);
    assert.ok(d >= last && d <= MAX_DELAY_MS && d >= POLL_MS, `n=${n} d=${d}`);
    last = d;
  }
});

test('only a page served by telltale open that shows a recorded project session (or waits for one) polls', () => {
  const server = { fromServer: true, isSample: false };
  const file = { fromServer: false, isSample: false };
  const sample = { fromServer: false, isSample: true };
  assert.equal(shouldPoll({ staticMode: false, localMode: true, waiting: false, session: server }), true);
  assert.equal(shouldPoll({ staticMode: false, localMode: true, waiting: true, session: null }), true);
  // the static demo, in every shape
  assert.equal(shouldPoll({ staticMode: true, localMode: false, waiting: false, session: sample }), false);
  assert.equal(shouldPoll({ staticMode: true, localMode: true, waiting: true, session: null }), false);
  assert.equal(shouldPoll({ staticMode: true, localMode: true, waiting: false, session: server }), false);
  // no server behind the page: a bundled sample, or a plain static file host
  assert.equal(shouldPoll({ staticMode: false, localMode: false, waiting: false, session: sample }), false);
  assert.equal(shouldPoll({ staticMode: false, localMode: false, waiting: false, session: null }), false);
  // an opened session file, and a sample, even on a page that has a server
  assert.equal(shouldPoll({ staticMode: false, localMode: true, waiting: false, session: file }), false);
  assert.equal(shouldPoll({ staticMode: false, localMode: true, waiting: true, session: file }), false);
  assert.equal(shouldPoll({ staticMode: false, localMode: true, waiting: false, session: sample }), false);
  assert.equal(shouldPoll({ staticMode: false, localMode: true, waiting: false, session: null }), false);
});

test('the first baseline is the session on screen: its own event count, and the newest the page knows', () => {
  assert.deepEqual(baseline({ shownId: 'a', shownEvents: 7, newest: 'a' }), state('a', ['a', 7]));
  assert.deepEqual(baseline({ shownId: 'a', shownEvents: 7, newest: 'b' }), state('b', ['a', 7]));
  assert.deepEqual(baseline({ shownId: null, shownEvents: 0, newest: null }), state(null));
});

test('nothing new: nothing to do', () => {
  assert.deepEqual(decide(state('a', ['a', 5]), state('a', ['a', 5]), 'a'), { action: 'none', follow: true, reload: false });
  assert.equal(decide(state('a', ['a', 5], ['z', 9]), state('a', ['a', 5], ['z', 9]), 'z').action, 'none');
});

test('more events in the session on screen: reload it', () => {
  const d = decide(state('a', ['a', 5]), state('a', ['a', 6]), 'a');
  assert.deepEqual(d, { action: 'reload', follow: true, reload: true });
  const older = decide(state('b', ['b', 1], ['a', 5]), state('b', ['b', 1], ['a', 8]), 'a');
  assert.equal(older.action, 'reload', 'an older session that grew is reloaded too');
  assert.equal(older.follow, false);
});

test('more events in a session that is not on screen change nothing on screen', () => {
  assert.equal(decide(state('b', ['b', 1], ['a', 5]), state('b', ['b', 4], ['a', 5]), 'a').action, 'none');
});

test('a newer session while the page shows the newest: switch to it', () => {
  const d = decide(state('a', ['a', 5]), state('b', ['b', 1], ['a', 5]), 'a');
  assert.deepEqual(d, { action: 'newer', follow: true, reload: false });
});

test('a newer session while the page shows an older one: only the menu changes', () => {
  const d = decide(state('b', ['b', 1], ['a', 5]), state('c', ['c', 1], ['b', 1], ['a', 5]), 'a');
  assert.deepEqual(d, { action: 'newer', follow: false, reload: false });
});

test('a newer session and more events in the older one on screen: not following, but reload', () => {
  const d = decide(state('b', ['b', 1], ['a', 5]), state('c', ['c', 1], ['b', 1], ['a', 6]), 'a');
  assert.deepEqual(d, { action: 'newer', follow: false, reload: true });
});

test('while waiting for the first event, the first session is followed', () => {
  assert.deepEqual(decide(state(null), state('a', ['a', 1]), null), { action: 'newer', follow: true, reload: false });
});

test('a state with no sessions after one with sessions changes nothing on screen', () => {
  assert.equal(decide(state('a', ['a', 5]), state(null), 'a').action, 'none');
  assert.equal(decide(state(null), state(null), null).action, 'none');
});

test('a session that is no longer in the list (past the newest few) is never reloaded', () => {
  assert.equal(decide(state('b', ['a', 5]), state('b', ['b', 1]), 'a').action, 'none');
});

test('a smaller count is not a reason to reload: counts that disagree must not loop', () => {
  assert.equal(decide(state('a', ['a', 10]), state('a', ['a', 9]), 'a').action, 'none');
});

// ---- Selection ----

const steps = (n) => Array.from({ length: n }, (_, i) => ({ stepNumber: i + 1 }));

test('a person on the last step stays on the last step, and follows the new ones', () => {
  assert.equal(selectionAfter(steps(5), 4, steps(7)), 6);
  assert.equal(selectionAfter(steps(5), 4, steps(5)), 4);
  assert.equal(selectionAfter(steps(1), 0, steps(3)), 2);
});

test('a person on another step keeps that step', () => {
  assert.equal(selectionAfter(steps(5), 1, steps(8)), 1);
  assert.equal(selectionAfter(steps(5), 3, steps(8)), 3, 'the one before the last is not the last');
  assert.equal(selectionAfter(steps(5), 0, steps(8)), 0);
});

test('the step is found again by its number, so a change of the list does not move the person', () => {
  const before = [{ stepNumber: 1 }, { stepNumber: 2 }, { stepNumber: 4 }, { stepNumber: 5 }];
  const after = [{ stepNumber: 1 }, { stepNumber: 2 }, { stepNumber: 3 }, { stepNumber: 4 }, { stepNumber: 5 }, { stepNumber: 6 }];
  assert.equal(selectionAfter(before, 2, after), 3, 'step 4 is now at index 3');
});

test('no selection yet: an empty session starts following, a session with steps stays unselected', () => {
  assert.equal(selectionAfter([], null, steps(2)), 1);
  assert.equal(selectionAfter(steps(3), null, steps(5)), null);
  assert.equal(selectionAfter(steps(2), 1, []), null);
});

test('a step that is gone gives the nearest one that is there', () => {
  assert.equal(selectionAfter([{ stepNumber: 1 }, { stepNumber: 9 }, { stepNumber: 10 }], 1, steps(3)), 1);
  assert.equal(selectionAfter(steps(9), 6, steps(3)), 2);
});

// ---- Words ----

test('a verdict that changed is announced once, as a sentence; one that did not is not', () => {
  assert.equal(verdictAnnouncement('UNVERIFIED', 'VERIFIED'), 'Verdict is now VERIFIED');
  assert.equal(verdictAnnouncement('VERIFIED', 'UNVERIFIED'), 'Verdict is now UNVERIFIED');
  assert.equal(verdictAnnouncement('UNVERIFIED', 'NO_CHANGES'), 'Verdict is now NO CHANGES');
  assert.equal(verdictAnnouncement('UNVERIFIED', 'UNVERIFIED'), null);
  assert.equal(verdictAnnouncement(undefined, 'VERIFIED'), null, 'no earlier verdict: this is a first look, not a change');
  assert.equal(verdictAnnouncement('VERIFIED', undefined), null);
});

test('the live mark: "● LIVE" while polling, "● connection lost, retrying" after a failed check, none otherwise', () => {
  assert.equal(markFor('live'), '● LIVE');
  assert.equal(markFor('lost'), '● connection lost, retrying');
  assert.equal(markFor(null), null);
  assert.equal(markFor(undefined), null);
  assert.equal(markFor('something else'), null);
});

test('the Session menu entry of the session on screen follows what was just loaded', () => {
  const list = [
    { session_id: 'b', verdict: 'UNVERIFIED', steps: 2, event_count: 3 },
    { session_id: 'a', verdict: 'UNVERIFIED', steps: 4, event_count: 6 },
  ];
  const session = { steps: new Array(7), export: { session: { session_id: 'a' }, verdict: { verdict: 'VERIFIED' }, events: new Array(12) } };
  const patched = patchListing(list, session);
  assert.deepEqual(patched[1], { session_id: 'a', verdict: 'VERIFIED', steps: 7, event_count: 12 });
  assert.deepEqual(patched[0], list[0]);
  assert.notEqual(patched, list);
  assert.equal(list[1].steps, 4, 'the old list is not changed');
  assert.deepEqual(patchListing(list, { ...session, export: { ...session.export, session: { session_id: 'zzz' } } }), list);
});

// ---- sameFinding: is the finding the person had open still there after a reload? ----

const withFindings = (...ids) => ({ export: { verdict: { findings: ids.map((rule_id) => ({ rule_id })) } } });

test('sameFinding is true when both sessions have a finding at the index with the same rule', () => {
  assert.equal(sameFinding(withFindings('NO_TEST_RUN', 'X'), withFindings('NO_TEST_RUN'), 0), true);
  assert.equal(sameFinding(withFindings('A', 'B'), withFindings('C', 'B'), 1), true);
});

test('sameFinding is false when the rule at the index differs, or the index is one the other list lacks', () => {
  assert.equal(sameFinding(withFindings('NO_TEST_RUN'), withFindings('LAST_TEST_FAILED'), 0), false);
  assert.equal(sameFinding(withFindings('A', 'B'), withFindings('A'), 1), false);
  assert.equal(sameFinding(withFindings('A'), withFindings('A', 'B'), 1), false);
});

test('two missing findings lists are not the same finding', () => {
  const none = { export: { verdict: {} } };
  assert.equal(sameFinding(none, none, 0), false);
  assert.equal(sameFinding(none, withFindings('A'), 0), false);
  assert.equal(sameFinding(withFindings('A'), none, 0), false);
  assert.equal(sameFinding({ export: {} }, { export: {} }, 0), false);
  assert.equal(sameFinding(null, null, 0), false);
  assert.equal(sameFinding(undefined, withFindings('A'), 0), false);
});

test('two findings with no rule id are not the same finding, and neither is no active finding', () => {
  const blank = { export: { verdict: { findings: [{}] } } };
  assert.equal(sameFinding(blank, blank, 0), false);
  for (const index of [null, undefined, -1, 1.5, '0', NaN]) assert.equal(sameFinding(withFindings('A'), withFindings('A'), index), false, String(index));
});
