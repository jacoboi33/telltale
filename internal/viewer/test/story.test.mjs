import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps, evidenceIndex } from '../js/steps.js';
import { storyStart, nextEditLink, nextRerunLink } from '../js/story.js';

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
