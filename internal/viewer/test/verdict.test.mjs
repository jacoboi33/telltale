import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verdictModel, findingTarget, findingMarks, pageTitle, VERDICT_PHRASES } from '../js/verdict.js';
import { foldSteps, evidenceIndex } from '../js/steps.js';

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/median-fix.export.json', import.meta.url)), 'utf8'));

function sessionOf(exp) {
  const { steps, ignoredPairings } = foldSteps(exp.events, exp.pairings);
  return { export: exp, steps, ignoredPairings, evidence: evidenceIndex(steps) };
}
function withVerdict(patch, top = {}) {
  return sessionOf({ ...sample, ...top, verdict: { ...sample.verdict, ...patch } });
}
const finding = (evidence, extra = {}) => ({
  rule_id: 'edits_after_last_test', severity: 'error', explanation: 'Edited after the last test.', evidence, ...extra,
});

test('VERIFIED shows the label, the at-rest phrase and a summary', () => {
  const m = verdictModel(sessionOf(sample), null);
  assert.equal(m.label, 'VERIFIED');
  assert.equal(m.known, true);
  assert.equal(m.phrase, 'the heart is at rest');
  assert.equal(m.summary, sample.verdict.summary);
  assert.equal(m.unknownNote, null);
});

test('UNVERIFIED and NO_CHANGES phrases, distinct icon shapes for all three', () => {
  const u = verdictModel(withVerdict({ verdict: 'UNVERIFIED' }), null);
  const n = verdictModel(withVerdict({ verdict: 'NO_CHANGES' }), null);
  const v = verdictModel(sessionOf(sample), null);
  assert.equal(u.phrase, 'the heart is still beating');
  assert.equal(n.phrase, 'No file was changed');
  assert.equal(new Set([u.icon, n.icon, v.icon]).size, 3);
  assert.deepEqual(Object.keys(VERDICT_PHRASES).sort(), ['NO_CHANGES', 'UNVERIFIED', 'VERIFIED']);
});

test('an unknown label is shown as received with a note and no phrase', () => {
  const m = verdictModel(withVerdict({ verdict: 'MAYBE' }), null);
  assert.equal(m.label, 'MAYBE');
  assert.equal(m.known, false);
  assert.equal(m.unknownNote, 'unknown verdict label');
  assert.equal(m.phrase, null);
  assert.equal(m.icon, 'unknown');
  assert.ok(m.findings.length === 0);
});

test('the page title includes the verdict label, also an unknown one', () => {
  assert.match(pageTitle(sessionOf(sample)), /VERIFIED/);
  assert.match(pageTitle(withVerdict({ verdict: 'MAYBE' })), /MAYBE/);
  assert.match(pageTitle(null), /Tell-Tale/);
});

test('session details: id, project, first and last seen with a UTC offset', () => {
  const m = verdictModel(sessionOf(sample), null);
  assert.equal(m.sessionId, sample.session.session_id);
  assert.equal(m.project, sample.session.cwd);
  assert.match(m.firstSeen, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC[+-]\d{2}:\d{2}$/);
  assert.match(m.lastSeen, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC[+-]\d{2}:\d{2}$/);
});

test('a null project or time shows as unavailable text, not a guess', () => {
  const exp = { ...sample, session: { ...sample.session, cwd: null, first_seen: null } };
  const m = verdictModel(sessionOf(exp), null);
  assert.equal(m.project, null);
  assert.equal(m.firstSeen, null);
});

test('not sanitized shows the note and no redaction count; sanitized shows the count', () => {
  const a = verdictModel(sessionOf({ ...sample, sanitized: false, redactions: 0 }), null);
  assert.equal(a.sanitizedNote, 'This export is not sanitized and may contain paths and secrets');
  assert.equal(a.redactions, null);
  const b = verdictModel(sessionOf({ ...sample, sanitized: true, redactions: 7 }), null);
  assert.equal(b.sanitizedNote, null);
  assert.equal(b.redactions, 7);
});

test('pairing warning appears only when pairings were ignored', () => {
  assert.equal(verdictModel(sessionOf(sample), null).pairingsWarning, null);
  const exp = { ...sample, pairings: [...sample.pairings, { pre_seq: 999, post_seq: 1000 }, { pre_seq: 998, post_seq: 3 }] };
  assert.equal(verdictModel(sessionOf(exp), null).pairingsWarning, '2 pairing(s) ignored');
});

test('no findings shows "No findings"', () => {
  const m = verdictModel(sessionOf(sample), null);
  assert.equal(m.noFindings, 'No findings');
  assert.deepEqual(m.findings, []);
});

test('findings are numbered from 1 in export order with rule, severity, explanation', () => {
  const s = withVerdict({
    verdict: 'UNVERIFIED',
    findings: [finding([10]), finding([5], { rule_id: 'last_test_failed', severity: 'warning', explanation: 'second' })],
  });
  const m = verdictModel(s, null);
  assert.equal(m.noFindings, null);
  assert.deepEqual(m.findings.map((f) => f.number), [1, 2]);
  assert.equal(m.findings[1].ruleId, 'last_test_failed');
  assert.equal(m.findings[1].severity, 'warning');
  assert.equal(m.findings[1].explanation, 'second');
});

test('each evidence seq links to its owning step; a seq in no step is plain text', () => {
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([5, 4242])] });
  const [f] = verdictModel(s, null).findings;
  const owner = s.steps.findIndex((st) => st.seqs.includes(5));
  assert.deepEqual(f.evidence[0], { seq: 5, stepIndex: owner, missing: null });
  assert.deepEqual(f.evidence[1], { seq: 4242, stepIndex: null, missing: 'event not in this export' });
});

test('a permission seq links to the step that owns it', () => {
  const perm = sample.events.find((e) => e.kind === 'permission');
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([perm.seq])] });
  const [f] = verdictModel(s, null).findings;
  assert.equal(f.evidence[0].stepIndex, s.steps.findIndex((st) => st.seqs.includes(perm.seq)));
  assert.notEqual(f.evidence[0].stepIndex, null);
});

test('active finding is flagged in the model', () => {
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([5]), finding([10])] });
  const m = verdictModel(s, 1);
  assert.deepEqual(m.findings.map((f) => f.active), [false, true]);
});

test('findingTarget picks the earliest step holding any evidence seq', () => {
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([13, 4242, 5])] });
  const want = Math.min(...[13, 5].map((q) => s.evidence.get(q)));
  assert.equal(findingTarget(s, 0), want);
});

test('findingTarget is null when no evidence is in any step, or the finding is absent', () => {
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([4242]), finding([])] });
  assert.equal(findingTarget(s, 0), null);
  assert.equal(findingTarget(s, 1), null);
  assert.equal(findingTarget(s, 5), null);
  assert.equal(findingTarget(s, null), null);
});

test('findingMarks maps every evidence step to "finding N", and is empty with no active finding', () => {
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([5, 10, 4242]), finding([13])] });
  const marks = findingMarks(s, 0);
  assert.deepEqual([...marks.keys()].sort((a, b) => a - b), [s.evidence.get(5), s.evidence.get(10)].sort((a, b) => a - b));
  for (const label of marks.values()) assert.equal(label, 'finding 1');
  assert.equal(findingMarks(s, null).size, 0);
  assert.equal(findingMarks(s, 9).size, 0);
  assert.equal(findingMarks(null, 0).size, 0);
});

test('markup in recorded strings stays plain model data', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const s = withVerdict({ verdict: evil, summary: evil, findings: [finding([5], { explanation: evil, rule_id: evil })] });
  const m = verdictModel(s, null);
  assert.equal(m.label, evil);
  assert.equal(m.findings[0].explanation, evil);
  assert.equal(m.known, false);
});
