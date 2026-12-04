import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { storyStart, nextEditLink, nextRerunLink, storySteps, stepperModel, initialSelection, guardPlan, guardNextLink } from '../js/story.js';
import { mulberry32, int, pick } from './rng.mjs';

import { sample as loadSample, sessionOf, fixture, withEvents as patchEvents } from './fixtures.mjs';

const sample = loadSample();

const seqOf = (session, i) => session.steps[i].seqs[0];

// Rewrite the events matching `seq` (all kinds of the same step share the rewrite).
function withEvents(patch) {
  return { ...sample, events: sample.events.map((e) => (patch[e.seq] ? { ...e, ...patch[e.seq] } : e)) };
}

test('median-fix: start, then "Next: the edit", then "Next: the rerun" select seq 5, 10, 13', () => {
  const s = sessionOf(sample);
  const start = storyStart(s);
  assert.equal(start.form, 'failing');
  assert.equal(seqOf(s, start.index), 3);
  assert.ok(s.steps[start.index].seqs.includes(5));

  const edit = nextEditLink(s.steps, start.index);
  assert.ok(s.steps[edit].seqs.includes(10));
  assert.equal(nextEditLink(s.steps, edit), null, 'an edit step gets no edit link');

  const rerun = nextRerunLink(s.steps, edit);
  assert.ok(s.steps[rerun].seqs.includes(13));
  assert.equal(nextRerunLink(s.steps, start.index), null, 'a test run gets no rerun link');
});

test('no failing test run: no failing-test form', () => {
  const passing = withEvents({ 5: { exit_code: 0, test_outcome: 'passed' } });
  assert.equal(storyStart(sessionOf(passing)), null);
  const noExit = withEvents({ 5: { exit_code: 1, test_outcome: null } });
  assert.equal(storyStart(sessionOf(noExit)), null, 'an unknown outcome is not a failure');
});

test('failing test with no later applied edit: no start and no edit link', () => {
  const cancelled = withEvents({ 10: { applied: false } });
  const s = sessionOf(cancelled);
  assert.equal(storyStart(s), null);
  const failing = s.steps.findIndex((st) => st.seqs.includes(5));
  assert.equal(nextEditLink(s.steps, failing), null);
});

test('edit link only from a failing test run; rerun link only from an applied edit', () => {
  const s = sessionOf(sample);
  const passing = s.steps.findIndex((st) => st.seqs.includes(13));
  assert.equal(nextEditLink(s.steps, passing), null);
  const read = s.steps.findIndex((st) => st.seqs.includes(7));
  assert.equal(nextEditLink(s.steps, read), null);
  assert.equal(nextRerunLink(s.steps, read), null);
  const cancelled = sessionOf(withEvents({ 10: { applied: false } }));
  const edit = cancelled.steps.findIndex((st) => st.seqs.includes(10));
  assert.equal(nextRerunLink(cancelled.steps, edit), null, 'a cancelled edit is not an applied edit');
  assert.equal(nextEditLink(s.steps, null), null);
});

test('rerun link needs a later test run', () => {
  const s = sessionOf(sample);
  const edit = s.steps.findIndex((st) => st.seqs.includes(10));
  const cut = { ...s, steps: s.steps.filter((st) => !st.seqs.includes(13)) };
  assert.equal(nextRerunLink(cut.steps, edit), null);
});

test('VERIFIED without the failing, edit, pass sequence has no story', () => {
  const noRerun = { ...sample, events: sample.events.filter((e) => e.seq !== 11 && e.seq !== 12 && e.seq !== 13), pairings: sample.pairings.filter((p) => p.pre_seq !== 11) };
  assert.equal(storyStart(sessionOf(noRerun)), null);
});

test('NO_CHANGES has no story', () => {
  const exp = { ...sample, verdict: { ...sample.verdict, verdict: 'NO_CHANGES' } };
  assert.equal(storyStart(sessionOf(exp)), null);
});

test('UNVERIFIED starts at the first evidence step of the first finding', () => {
  const exp = {
    ...sample,
    verdict: {
      ...sample.verdict,
      verdict: 'UNVERIFIED',
      findings: [
        { rule_id: 'a', severity: 'error', explanation: 'x', evidence: [13, 10, 999] },
        { rule_id: 'b', severity: 'error', explanation: 'y', evidence: [3] },
      ],
    },
  };
  const s = sessionOf(exp);
  const start = storyStart(s);
  assert.equal(start.form, 'finding');
  assert.ok(s.steps[start.index].seqs.includes(10));
});

test('UNVERIFIED with no findings, or evidence in no step, has no story', () => {
  const none = { ...sample, verdict: { ...sample.verdict, verdict: 'UNVERIFIED', findings: [] } };
  assert.equal(storyStart(sessionOf(none)), null);
  const missing = { ...sample, verdict: { ...sample.verdict, verdict: 'UNVERIFIED', findings: [{ rule_id: 'a', severity: 'error', explanation: 'x', evidence: [999] }] } };
  assert.equal(storyStart(sessionOf(missing)), null);
});

test('storySteps on the sample: the steps with seq 5, 10 and 13', () => {
  const s = sessionOf(sample);
  const [a, b, c] = storySteps(s);
  assert.ok(s.steps[a].seqs.includes(5));
  assert.ok(s.steps[b].seqs.includes(10));
  assert.ok(s.steps[c].seqs.includes(13));
});

test('storySteps is null for UNVERIFIED, NO_CHANGES and with no failing test run', () => {
  const unverified = { ...sample, verdict: { ...sample.verdict, verdict: 'UNVERIFIED', findings: [{ rule_id: 'a', severity: 'error', explanation: 'x', evidence: [5] }] } };
  assert.equal(storySteps(sessionOf(unverified)), null);
  assert.equal(storySteps(sessionOf(withEvents({ 5: { exit_code: 0, test_outcome: 'passed' } }))), null);
  assert.equal(storySteps(null), null);
});

test('Property 11: the story stepper is ordered (seeded)', () => {
  let found = { 1: 0, 2: 0, 3: 0 };
  for (let i = 0; i < 600; i++) {
    const seed = 1100 + i;
    const rng = mulberry32(seed);
    const steps = Array.from({ length: int(rng, 0, 14) }, (_, n) => {
      const kind = pick(rng, ['test_run', 'test_run', 'command', 'edit', 'edit', 'read']);
      let post = null;
      if (kind === 'test_run') post = { test_outcome: pick(rng, ['passed', 'failed', null]), counts_as_change: pick(rng, [true, false, false]), exit_code: pick(rng, [0, 1, null]) };
      if (kind === 'command') post = { counts_as_change: pick(rng, [true, false]), exit_code: 0 };
      if (kind === 'edit') post = { applied: pick(rng, [true, true, false, null]) };
      return { stepNumber: n + 1, kind, seqs: [n + 1], pre: null, post, event: null };
    });
    const session = { export: { verdict: { verdict: pick(rng, ['VERIFIED', 'VERIFIED', 'UNVERIFIED']), findings: [] } }, steps, evidence: new Map() };
    const got = storySteps(session);
    if (got === null) continue;
    found[got.length]++;
    const msg = `seed ${seed}`;
    assert.ok(got.length >= 1 && got.length <= 3, msg);
    for (let k = 1; k < got.length; k++) assert.ok(got[k - 1] < got[k], `${msg} increasing`);
    const fail = (st) => st.kind === 'test_run' && st.post.test_outcome === 'failed';
    const pass = (st) => st.kind === 'test_run' && st.post.test_outcome === 'passed';
    const change = (st) => (st.kind === 'edit' && st.post.applied === true) || (st.kind !== 'read' && st.kind !== 'edit' && st.post.counts_as_change === true);
    if (got.length === 3) {
      assert.ok(fail(steps[got[0]]) && change(steps[got[1]]) && !pass(steps[got[1]]) && pass(steps[got[2]]), `${msg} three parts`);
    } else if (got.length === 2) {
      assert.ok(fail(steps[got[0]]) && change(steps[got[1]]) && pass(steps[got[1]]), `${msg} fix and rerun`);
    } else {
      assert.ok(change(steps[got[0]]) && pass(steps[got[0]]), `${msg} one part`);
      assert.ok(!steps.slice(0, got[0]).some(fail), `${msg} no earlier failing test`);
    }
  }
  assert.ok(found[1] > 5 && found[2] > 5 && found[3] > 5, `the generator reaches every plan size (${JSON.stringify(found)})`);
});

test('a failing test, then one command that changes the code and passes: two parts', () => {
  const s = sessionOf(fixture('change-by-command'));
  const plan = stepperModel(s, null);
  assert.deepEqual(plan.map((p) => p.label), ['1 The failing test', '2 The fix and rerun']);
  assert.deepEqual(plan.map((p) => p.index), [2, 3]);
  assert.deepEqual(storySteps(s), [2, 3]);
  assert.deepEqual(stepperModel(s, 3).map((p) => p.current), [false, true]);
});

test('no earlier failing test: the change that passes is a one-part story', () => {
  const s = sessionOf(patchEvents(fixture('change-by-command'), { 4: { exit_code: 0, test_outcome: 'passed' } }));
  assert.deepEqual(stepperModel(s, null).map((p) => [p.label, p.index]), [['1 The fix and rerun', 3]]);
});

test('a plain edit then a passing test needs a failing test to have a story', () => {
  const noFail = withEvents({ 5: { exit_code: 0, test_outcome: 'passed' } });
  assert.equal(storySteps(sessionOf(noFail)), null);
});

test('a failing test, a command change, then a separate passing run: three parts', () => {
  const exp = fixture('change-by-command');
  const events = exp.events.map((e) => (e.seq === 5 || e.seq === 6 ? { ...e, kind: 'command', is_test_run: false, test_outcome: null } : e));
  const pre = { ...exp.events[2], seq: 90 };
  const post = { ...exp.events[3], seq: 91, test_outcome: 'passed', exit_code: 0 };
  const s = sessionOf({ ...exp, events: [...events, pre, post], pairings: [...exp.pairings, { pre_seq: 90, post_seq: 91 }] });
  assert.deepEqual(stepperModel(s, null).map((p) => [p.label, p.index]), [['1 The failing test', 2], ['2 The edit', 3], ['3 The passing rerun', 6]]);
  assert.equal(nextEditLink(s.steps, 2), 3, 'a failing test links to the next change, a command here');
  assert.equal(nextRerunLink(s.steps, 3), 6, 'a command change links to the next test run');
});

test('a change that is itself a test run gets no rerun link; a failing test links to it as the change', () => {
  const s = sessionOf(fixture('change-by-command'));
  assert.equal(nextEditLink(s.steps, 2), 3);
  assert.equal(nextRerunLink(s.steps, 3), null);
});

test('a masked failure counts as a failing test, an unknown outcome does not', () => {
  const masked = sessionOf({ ...fixture('change-by-command'), verdict: { verdict: 'VERIFIED', findings: [] }, events: fixture('change-by-command').events.map((e) => (e.seq === 4 ? { ...e, exit_code: 0 } : e)) });
  assert.deepEqual(storySteps(masked), [2, 3], 'outcome failed with exit code 0 still starts the story');
  const unknown = sessionOf({ ...fixture('change-by-command'), events: fixture('change-by-command').events.map((e) => (e.seq === 4 ? { ...e, test_outcome: null } : e)) });
  assert.deepEqual(storySteps(unknown), [3], 'only the one-part story is left');
});

test('stepperModel gives the three labelled parts and marks the selected one current', () => {
  const s = sessionOf(sample);
  const none = stepperModel(s, null);
  assert.deepEqual(none.map((p) => p.label), ['1 The failing test', '2 The edit', '3 The passing rerun']);
  assert.deepEqual(none.map((p) => s.steps[p.index].seqs.includes(5) || s.steps[p.index].seqs.includes(10) || s.steps[p.index].seqs.includes(13)), [true, true, true]);
  assert.deepEqual(none.map((p) => p.current), [false, false, false]);
  const second = stepperModel(s, none[1].index);
  assert.deepEqual(second.map((p) => p.current), [false, true, false]);
  const elsewhere = stepperModel(s, 0);
  assert.ok(elsewhere.every((p) => !p.current));
});

test('stepperModel is null when there is no stepper', () => {
  assert.equal(stepperModel(sessionOf(withEvents({ 5: { exit_code: 0, test_outcome: 'passed' } })), null), null);
  assert.equal(stepperModel(null, null), null);
});

const withFindings = (exp, verdict, findings) => sessionOf({ ...exp, verdict: { ...exp.verdict, verdict, findings } });
const f = (severity, evidence) => ({ rule_id: 'R', severity, explanation: 'x', evidence });

test('initialSelection, UNVERIFIED: the first step cited by the first error finding', () => {
  assert.equal(initialSelection(sessionOf(fixture('masked-failure'))), 3);
  const s = withFindings(sample, 'UNVERIFIED', [f('note', [3]), f('error', [13, 10]), f('error', [5])]);
  assert.equal(initialSelection(s), s.evidence.get(10), 'the note comes first but the error finding wins; its earliest step');
});

test('initialSelection, UNVERIFIED: no error finding with evidence gives the first finding with evidence, then the first step', () => {
  const notes = withFindings(sample, 'UNVERIFIED', [f('note', [9999]), f('warning', [10])]);
  assert.equal(initialSelection(notes), notes.evidence.get(10));
  const errorMissing = withFindings(sample, 'UNVERIFIED', [f('error', [9999]), f('note', [13])]);
  assert.equal(initialSelection(errorMissing), errorMissing.evidence.get(13));
  assert.equal(initialSelection(withFindings(sample, 'UNVERIFIED', [])), 0);
});

test('initialSelection, VERIFIED: the first step of the story, else the last change, else the first step', () => {
  const s = sessionOf(sample);
  assert.equal(initialSelection(s), storySteps(s)[0]);
  assert.equal(initialSelection(sessionOf(fixture('change-by-command'))), 2);
  const noStory = sessionOf(withEvents({ 5: { exit_code: 0, test_outcome: 'passed' } }));
  assert.equal(storySteps(noStory), null);
  assert.equal(initialSelection(noStory), noStory.steps.findIndex((st) => st.seqs.includes(10)), 'the last change');
  const noChange = sessionOf(withEvents({ 5: { exit_code: 0, test_outcome: 'passed' }, 10: { applied: false } }));
  assert.equal(initialSelection(noChange), 0);
});

test('initialSelection, NO_CHANGES and an unknown label: the first step; no steps: null', () => {
  assert.equal(initialSelection(withFindings(sample, 'NO_CHANGES', [])), 0);
  assert.equal(initialSelection(withFindings(sample, 'MAYBE', [f('error', [13])])), 0);
  assert.equal(initialSelection({ export: { verdict: { verdict: 'VERIFIED', findings: [] } }, steps: [], evidence: new Map() }), null);
  assert.equal(initialSelection(null), null);
});

// ---- A caught session: the guard spoke (verdict.guard) ----

const caught = () => JSON.parse(JSON.stringify(fixture('caught-guard')));
// The same session where the agent finished anyway: no test run after the guard.
function unanswered() {
  const exp = caught();
  exp.events = exp.events.filter((e) => e.seq < 9);
  exp.pairings = exp.pairings.filter((p) => p.post_seq < 9);
  exp.verdict.verdict = 'UNVERIFIED';
  exp.verdict.guard.answered_by_step = null;
  exp.verdict.findings = [
    { rule_id: 'NO_TEST_RUN', explanation: 'a.go was edited and no test command was run.', severity: 'error', evidence: [6], evidence_steps: [4] },
  ];
  return exp;
}

test('caught session: the stepper is "1 The change, 2 Tell-Tale speaks, 3 The tests run"', () => {
  const s = sessionOf(caught());
  assert.deepEqual(
    stepperModel(s, null).map((p) => [p.label, s.steps[p.index].stepNumber]),
    [['1 The change', 4], ['2 Tell-Tale speaks', 6], ['3 The tests run', 7]],
  );
  assert.deepEqual(s.steps.map((st) => st.kind)[5], 'guard');
});

test('caught session that finished anyway: two parts', () => {
  const s = sessionOf(unanswered());
  assert.deepEqual(stepperModel(s, null).map((p) => p.label), ['1 The change', '2 Tell-Tale speaks']);
});

test('on load the selected step is the guard, answered or not', () => {
  for (const exp of [caught(), unanswered()]) {
    const s = sessionOf(exp);
    assert.equal(s.steps[initialSelection(s)].kind, 'guard');
  }
});

test('"Next: ..." follows the caught story', () => {
  const s = sessionOf(caught());
  const [change, speaks, tests] = stepperModel(s, null).map((p) => p.index);
  assert.deepEqual(guardNextLink(s, change), { label: 'Next: Tell-Tale speaks', index: speaks });
  assert.deepEqual(guardNextLink(s, speaks), { label: 'Next: the tests run', index: tests });
  assert.equal(guardNextLink(s, tests), null, 'the last part has no next');
  const two = sessionOf(unanswered());
  assert.equal(guardNextLink(two, stepperModel(two, null)[1].index), null);
  assert.equal(guardNextLink(s, 0), undefined, 'a step outside the story is left to the other links');
  assert.equal(guardNextLink(sessionOf(sample), 0), undefined, 'a session without a guard has no guard story');
});

test('storyStart for a caught session names the guard form and the change step', () => {
  const s = sessionOf(caught());
  assert.deepEqual(storyStart(s), { form: 'guard', index: stepperModel(s, null)[0].index });
});

test('a guard member that is not usable is ignored: the session keeps its ordinary story', () => {
  for (const bad of [undefined, null, 'x', [], {}, { spoke_at_step: 'a', change_step: 4 }, { spoke_at_step: 99, change_step: 4, answered_by_step: null }, { spoke_at_step: 6, change_step: 99, answered_by_step: null }, { spoke_at_step: 6, change_step: 4, answered_by_step: 99 }]) {
    const exp = caught();
    exp.verdict.guard = bad;
    const s = sessionOf(exp);
    assert.equal(guardPlan(s), null, JSON.stringify(bad));
    assert.equal(guardNextLink(s, 0), undefined);
  }
});

test('an older export of the same session (no guard member) is read as before', () => {
  const exp = caught();
  delete exp.verdict.guard;
  const s = sessionOf(exp);
  assert.equal(guardPlan(s), null);
  assert.equal(stepperModel(s, null), null, 'no failing test, so no ordinary story either');
});

test('the caught sample tells the same story (skipped until the recorder re-exported it)', (t) => {
  const exp = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/caught.export.json', import.meta.url)), 'utf8'));
  if (!exp.verdict.guard) return t.skip('the sample has no guard member: samples.test.mjs reports it');
  const s = sessionOf(exp);
  assert.deepEqual(stepperModel(s, null).map((p) => p.label), ['1 The change', '2 Tell-Tale speaks', '3 The tests run']);
  assert.equal(s.steps[initialSelection(s)].kind, 'guard');
});

test('guard spoke and the tests ran and failed: the stepper has three parts, none says the guard won', () => {
  const exp = caught();
  exp.verdict.verdict = 'UNVERIFIED';
  exp.verdict.guard = { spoke_at_step: 6, times: 1, change_step: 4, answered_by_step: null, tested_by_step: 7, test_result: 'failed', ended: false };
  const s = sessionOf(exp);
  assert.deepEqual(
    stepperModel(s, null).map((p) => [p.label, s.steps[p.index].stepNumber]),
    [['1 The change', 4], ['2 Tell-Tale speaks', 6], ['3 The tests run', 7]],
  );
  assert.equal(guardPlan(s).answered, false);
  assert.equal(guardPlan(sessionOf(caught())).answered, true);
});

test('a tested_by_step that points at no step is ignored: two parts', () => {
  const exp = caught();
  exp.verdict.verdict = 'UNVERIFIED';
  exp.verdict.guard = { spoke_at_step: 6, times: 1, change_step: 4, answered_by_step: null, tested_by_step: 99, test_result: 'failed' };
  assert.equal(guardPlan(sessionOf(exp)).indexes.length, 2);
});
