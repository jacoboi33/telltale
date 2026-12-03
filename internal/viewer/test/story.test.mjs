import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps, evidenceIndex } from '../js/steps.js';
import { storyStart, nextEditLink, nextRerunLink, storySteps, stepperModel } from '../js/story.js';
import { mulberry32, int, pick } from './rng.mjs';

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/median-fix.export.json', import.meta.url)), 'utf8'));

function sessionOf(exp) {
  const { steps } = foldSteps(exp.events, exp.pairings);
  return { export: exp, steps, evidence: evidenceIndex(steps) };
}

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
  const passing = withEvents({ 5: { exit_code: 0 } });
  assert.equal(storyStart(sessionOf(passing)), null);
  const noExit = withEvents({ 5: { exit_code: null } });
  assert.equal(storyStart(sessionOf(noExit)), null, 'an unknown exit code is not a failure');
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
  assert.equal(storySteps(sessionOf(withEvents({ 5: { exit_code: 0 } }))), null);
  assert.equal(storySteps(null), null);
});

test('Property 11: the story stepper is ordered (seeded)', () => {
  let found = 0;
  for (let i = 0; i < 400; i++) {
    const seed = 1100 + i;
    const rng = mulberry32(seed);
    const steps = Array.from({ length: int(rng, 0, 14) }, (_, n) => {
      const kind = pick(rng, ['test_run', 'test_run', 'edit', 'edit', 'read']);
      const post = kind === 'test_run' ? { exit_code: pick(rng, [0, 1, 2, null]) } : kind === 'edit' ? { applied: pick(rng, [true, true, false, null]) } : null;
      return { stepNumber: n + 1, kind, seqs: [n + 1], pre: null, post, event: null };
    });
    const session = { export: { verdict: { verdict: pick(rng, ['VERIFIED', 'VERIFIED', 'UNVERIFIED']), findings: [] } }, steps, evidence: new Map() };
    const got = storySteps(session);
    if (got === null) continue;
    found++;
    assert.equal(got.length, 3, `seed ${seed}`);
    assert.ok(got[0] < got[1] && got[1] < got[2], `seed ${seed} increasing`);
    const exit = (st) => st.post?.exit_code ?? null;
    assert.equal(steps[got[0]].kind, 'test_run', `seed ${seed}`);
    assert.ok(exit(steps[got[0]]) !== null && exit(steps[got[0]]) !== 0, `seed ${seed} failing`);
    assert.equal(steps[got[1]].kind, 'edit', `seed ${seed}`);
    assert.equal(steps[got[1]].post.applied, true, `seed ${seed} applied`);
    assert.equal(steps[got[2]].kind, 'test_run', `seed ${seed}`);
    assert.equal(exit(steps[got[2]]), 0, `seed ${seed} passing`);
  }
  assert.ok(found > 20, `the generator reaches the non-null case (${found})`);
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
  assert.equal(stepperModel(sessionOf(withEvents({ 5: { exit_code: 0 } })), null), null);
  assert.equal(stepperModel(null, null), null);
});
