import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verdictModel, findingTarget, findingMarks, pageTitle, VERDICT_PHRASES,
  stampWord, factsModel, verifiedLine, flagsFor, isLocalHost, unsanitizedPlacement, noticesModel,
} from '../js/verdict.js';
import { mulberry32, int, pick } from './rng.mjs';
import { sample as loadSample, sessionOf, fixture } from './fixtures.mjs';
import { beatFor } from '../js/beats.js';
import { guardPlan } from '../js/story.js';
import { titleFor, rowViewModel } from '../js/rows.js';
import { announcement } from '../js/evidence.js';

// The sample with the recorder members (test_outcome, counts_as_change, changed_files) added.
const sample = loadSample();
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
  assert.equal(n.phrase, 'nothing was changed');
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
  assert.equal(a.sanitizedNote, 'This session is not sanitized and may contain paths and secrets');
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
  assert.deepEqual(f.evidence[0], { seq: 5, stepIndex: owner, stepNumber: owner + 1, label: `step ${owner + 1}`, missing: null });
  assert.deepEqual(f.evidence[1], { seq: 4242, stepIndex: null, stepNumber: null, label: 'event not in this session', missing: 'event not in this session' });
});

test('evidenceLinks name the step, once per step, and a seq in no step as plain text', () => {
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([5, 4242])] });
  const [f] = verdictModel(s, null).findings;
  assert.deepEqual(f.evidenceLinks, [
    { stepIndex: 2, stepNumber: 3, label: 'step 3', missing: null },
    { stepIndex: null, stepNumber: null, label: 'event not in this session', missing: 'event not in this session' },
  ]);
  const masked = sessionOf(fixture('masked-failure'));
  const [g] = verdictModel(masked, null).findings;
  assert.deepEqual(g.evidence.map((e) => e.seq), [5, 6], 'two events of one step');
  assert.deepEqual(g.evidenceLinks.map((e) => e.label), ['step 4'], 'one link, not "step 4, step 4"');
  const many = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([9001, 5, 9002, 10, 13])] });
  assert.deepEqual(verdictModel(many, null).findings[0].evidenceLinks.map((e) => e.label), ['event not in this session', 'step 3', 'step 5', 'step 6']);
});

// Feature: viewer-design, Property 18: No seq on the page
test('Property 18: no text a person reads names a seq (seeded)', () => {
  const SEQS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 4242];
  for (let i = 0; i < 150; i++) {
    const seed = 1800 + i;
    const rng = mulberry32(seed);
    const exp = pick(rng, [sample, fixture('masked-failure'), fixture('change-by-command'), fixture('tracking-limited')]);
    const findings = Array.from({ length: int(rng, 0, 4) }, () => finding(Array.from({ length: int(rng, 0, 5) }, () => pick(rng, SEQS)), { severity: pick(rng, ['error', 'note']) }));
    const s = sessionOf({ ...exp, verdict: { ...exp.verdict, verdict: pick(rng, ['VERIFIED', 'UNVERIFIED']), findings } });
    const m = verdictModel(s, int(rng, 0, 3) === 0 ? null : 0);
    const shown = [
      ...m.findings.flatMap((f) => f.evidenceLinks.map((l) => l.label)),
      ...m.facts.flatMap((f) => [f.label, f.value, f.title]),
      m.noFindingsLine?.text,
      ...s.steps.flatMap((st) => [beatFor(st).accessibleName, titleFor(st, '/work/toy-go'), announcement(st), ...rowViewModel(st, '/work/toy-go').chips.map((c) => c.text)]),
    ].filter((t) => typeof t === 'string');
    for (const t of shown) assert.ok(!/\bseq\b/i.test(t), `seed ${seed}: "${t}"`);
    for (const f of m.findings) for (const l of f.evidenceLinks) assert.match(l.label, /^(step [1-9]\d*|event not in this session)$/, `seed ${seed}`);
  }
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

test('stampWord: the three labels, and the received text for an unknown one', () => {
  assert.equal(stampWord('VERIFIED'), 'VERIFIED');
  assert.equal(stampWord('UNVERIFIED'), 'UNVERIFIED');
  assert.equal(stampWord('NO_CHANGES'), 'NO CHANGES');
  assert.equal(stampWord('MAYBE'), 'MAYBE');
  assert.equal(stampWord('toString'), 'toString');
});

test('verdictModel adds stampWord, facts, noFindingsLine, unsanitized and severityClass', () => {
  const m = verdictModel(sessionOf(sample), null);
  assert.equal(m.stampWord, 'VERIFIED');
  assert.equal(m.facts.length, 7);
  assert.equal(m.unsanitized, sample.sanitized === false);
  assert.equal(verdictModel(sessionOf({ ...sample, sanitized: true }), null).unsanitized, false);
  assert.equal(m.noFindings, 'No findings');
  assert.match(m.noFindingsLine.text, /^No findings\. The last change \(step 5\) was followed by a passing test run \(step 6\)\.$/);
  assert.equal(verdictModel(sessionOf({ ...sample, sanitized: false }), null).unsanitized, true);
  assert.equal(verdictModel(withVerdict({ verdict: 'NO_CHANGES' }), null).stampWord, 'NO CHANGES');
  const s = withVerdict({ verdict: 'UNVERIFIED', findings: [finding([5]), finding([5], { severity: 'warning' }), finding([5], { severity: 'note' }), finding([5], { severity: 'odd' })] });
  const m2 = verdictModel(s, null);
  assert.deepEqual(m2.findings.map((f) => f.severityClass), ['error', 'warning', 'note', 'unknown']);
  assert.equal(m2.noFindingsLine, null);
});

test('noFindingsLine is plain "No findings." when the verified line cannot be built', () => {
  const m = verdictModel(withVerdict({ verdict: 'NO_CHANGES' }), null);
  assert.deepEqual(m.noFindingsLine, { text: 'No findings.', links: null });
  const u = verdictModel(withVerdict({ verdict: 'UNVERIFIED' }), null);
  assert.equal(u.noFindingsLine.text, 'No findings.');
});

test('factsModel on the sample', () => {
  const f = Object.fromEntries(factsModel(sessionOf(sample)).map((x) => [x.key, x]));
  assert.deepEqual(factsModel(sessionOf(sample)).map((x) => x.key), ['project', 'session', 'started', 'duration', 'steps', 'tests', 'changes']);
  assert.equal(f.project.value, 'toy-go');
  assert.equal(f.project.title, '/work/toy-go');
  assert.equal(f.session.value, 'sess_bb0504ed');
  assert.equal(f.session.title, sample.session.session_id);
  assert.equal(f.session.copy, sample.session.session_id);
  assert.match(f.started.value, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC[+-]\d{2}:\d{2}$/);
  assert.equal(f.duration.value, '10 seconds');
  assert.equal(f.steps.value, '8');
  assert.equal(f.tests.value, '2 (1 passed, 1 failed)');
  assert.equal(f.changes.value, '1 (1 by edit tool, 0 by command)');
  assert.equal(f.label, undefined);
  assert.equal(factsModel(sessionOf(sample))[0].label, 'project');
  assert.equal(factsModel(sessionOf(sample))[5].label, 'test runs');
  assert.equal(factsModel(sessionOf(sample))[6].label, 'changes');
});

test('factsModel: null cwd, id or times give null values; project takes the last non-empty segment', () => {
  const a = factsModel(sessionOf({ ...sample, session: { ...sample.session, cwd: null, first_seen: null, session_id: null } }));
  const by = Object.fromEntries(a.map((x) => [x.key, x]));
  assert.equal(by.project.value, null);
  assert.equal(by.session.value, null);
  assert.equal(by.started.value, null);
  assert.equal(by.duration.value, null);
  assert.equal(by.session.copy, null);
  const w = factsModel(sessionOf({ ...sample, session: { ...sample.session, cwd: 'C:\\work\\app\\' } }));
  assert.equal(w[0].value, 'app');
  const bad = factsModel(sessionOf({ ...sample, session: { ...sample.session, last_seen: 'nope' } }));
  assert.equal(bad[3].value, null);
});

test('factsModel: a test run without an outcome counts as unknown', () => {
  const exp = { ...sample, events: sample.events.map((e) => (e.seq === 5 ? { ...e, test_outcome: null } : e)) };
  const tests = factsModel(sessionOf(exp)).find((x) => x.key === 'tests');
  assert.equal(tests.value, '2 (1 passed, 0 failed), 1 unknown');
  const bare = factsModel(sessionOf({ ...sample, events: sample.events.map((e) => ({ ...e, test_outcome: undefined })) }));
  assert.equal(bare.find((x) => x.key === 'tests').value, '2 (0 passed, 0 failed), 2 unknown', 'an export without test_outcome: the exit code is no fallback');
});

test('verifiedLine on the sample, and null when the last test failed or no applied edit exists', () => {
  const v = verifiedLine(sessionOf(sample));
  assert.equal(v.edit.number, 5);
  assert.equal(v.test.number, 6);
  assert.equal(v.edit.index, 4);
  assert.equal(v.test.index, 5);
  assert.equal(v.same, false);
  const failed = { ...sample, events: sample.events.map((e) => (e.seq === 13 ? { ...e, exit_code: 1, test_outcome: 'failed' } : e)) };
  assert.equal(verifiedLine(sessionOf(failed)), null);
  const cancelled = { ...sample, events: sample.events.map((e) => (e.seq === 10 ? { ...e, applied: false } : e)) };
  assert.equal(verifiedLine(sessionOf(cancelled)), null);
});

test('outcome and change counts on the hand-written fixtures', () => {
  const by = (name) => Object.fromEntries(factsModel(sessionOf(fixture(name))).map((x) => [x.key, x.value]));
  assert.equal(by('change-by-command').tests, '2 (1 passed, 1 failed)');
  assert.equal(by('change-by-command').changes, '1 (0 by edit tool, 1 by command)');
  assert.equal(by('masked-failure').tests, '2 (0 passed, 1 failed), 1 unknown', 'a masked failure counts as failed');
  assert.equal(by('masked-failure').changes, '1 (0 by edit tool, 1 by command)');
  assert.equal(by('tracking-limited').tests, '1 (0 passed, 0 failed), 1 unknown');
  assert.equal(by('sanitized').tests, '0 (0 passed, 0 failed)');
});

test('a command change counts with an applied edit in the changes fact (Property 14)', () => {
  const exp = fixture('change-by-command');
  const edit = { seq: 90, hook_event_name: 'PostToolUse', kind: 'edit', applied: true, exit_code: null, path: '/work/toy-go/a.go' };
  const both = { ...exp, events: [...exp.events, edit] };
  const f = factsModel(sessionOf(both)).find((x) => x.key === 'changes');
  assert.equal(f.value, '2 (1 by edit tool, 1 by command)');
});

test('verifiedLine: a command that changed the code and ran the passing tests is one step', () => {
  const v = verifiedLine(sessionOf(fixture('change-by-command')));
  assert.deepEqual(v, { edit: { index: 3, number: 4 }, test: { index: 3, number: 4 }, same: true });
});

test('verifiedLine: a command change followed by a separate passing test run', () => {
  const exp = fixture('change-by-command');
  const events = exp.events.map((e) => (e.seq === 5 || e.seq === 6 ? { ...e, kind: 'command', is_test_run: false, test_outcome: null } : e));
  const pre = { ...exp.events[2], seq: 90 };
  const post = { ...exp.events[3], seq: 91, test_outcome: 'passed', exit_code: 0 };
  const s = sessionOf({ ...exp, events: [...events, pre, post], pairings: [...exp.pairings, { pre_seq: 90, post_seq: 91 }] });
  assert.deepEqual(verifiedLine(s), { edit: { index: 3, number: 4 }, test: { index: 6, number: 7 }, same: false });
  const m = verdictModel(s, null);
  assert.equal(m.noFindingsLine.text, 'No findings. The last change (step 4) was followed by a passing test run (step 7).');
});

test('verifiedLine is null when the last test run has no outcome or a masked failure', () => {
  assert.equal(verifiedLine(sessionOf(fixture('masked-failure'))), null);
  assert.equal(verifiedLine(sessionOf(fixture('tracking-limited'))), null);
});

test('noFindingsLine for a change that also ran the tests', () => {
  const m = verdictModel(sessionOf(fixture('change-by-command')), null);
  assert.equal(m.noFindingsLine.text, 'No findings. The last change (step 4) also ran the tests, and they passed.');
  assert.equal(m.noFindingsLine.links.same, true);
});

test('findings with TEST_ORDER_UNKNOWN and CHANGE_TRACKING_LIMITED render like any finding', () => {
  const m = verdictModel(sessionOf(fixture('tracking-limited')), null);
  assert.deepEqual(m.findings.map((f) => [f.ruleId, f.severityClass]), [['TEST_ORDER_UNKNOWN', 'error'], ['CHANGE_TRACKING_LIMITED', 'note']]);
  assert.equal(m.noFindingsLine, null);
});

test('isLocalHost and unsanitizedPlacement', () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]']) assert.equal(isLocalHost(h), true, h);
  assert.equal(isLocalHost('example.com'), false);
  assert.equal(isLocalHost(''), false);
  assert.equal(unsanitizedPlacement(true, 'example.com'), 'top');
  assert.equal(unsanitizedPlacement(true, 'localhost'), 'footer');
  assert.equal(unsanitizedPlacement(false, 'example.com'), 'none');
  assert.equal(unsanitizedPlacement(false, 'localhost'), 'none');
});

test('flagsFor: error findings flag their steps, the active finding flags whatever its severity', () => {
  const s = withVerdict({
    verdict: 'UNVERIFIED',
    findings: [finding([5]), finding([10], { severity: 'warning' }), finding([13], { severity: 'note' })],
  });
  const at = (seq) => s.evidence.get(seq);
  const none = flagsFor(s, null);
  assert.deepEqual([...none.keys()], [at(5)]);
  assert.deepEqual(none.get(at(5)), [{ number: 1, active: false }]);
  const act = flagsFor(s, 1);
  assert.deepEqual(act.get(at(10)), [{ number: 2, active: true }]);
  const both = flagsFor(s, 0);
  assert.deepEqual(both.get(at(5)), [{ number: 1, active: true }]);
  assert.equal(flagsFor(null, 0).size, 0);
});

test('Property 12: flags only for cited steps (seeded)', () => {
  const SEQS = [1, 3, 5, 6, 8, 10, 11, 13, 14, 15, 4242];
  const SEVERITIES = ['error', 'warning', 'note', 'odd'];
  for (let i = 0; i < 150; i++) {
    const seed = 1200 + i;
    const rng = mulberry32(seed);
    const findings = Array.from({ length: int(rng, 0, 5) }, () => finding(Array.from({ length: int(rng, 0, 4) }, () => pick(rng, SEQS)), { severity: pick(rng, SEVERITIES) }));
    const s = withVerdict({ verdict: 'UNVERIFIED', findings });
    const active = findings.length === 0 || int(rng, 0, 3) === 0 ? null : int(rng, 0, findings.length - 1);
    const want = new Set();
    findings.forEach((f, n) => {
      if (f.severity !== 'error' && n !== active) return;
      for (const q of f.evidence) if (s.evidence.has(q)) want.add(s.evidence.get(q));
    });
    const got = flagsFor(s, active);
    assert.deepEqual([...got.keys()].sort((a, b) => a - b), [...want].sort((a, b) => a - b), `seed ${seed}`);
    for (const [, list] of got) {
      const numbers = list.map((x) => x.number);
      assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), `seed ${seed} finding order`);
      assert.equal(new Set(numbers).size, numbers.length, `seed ${seed} no duplicates`);
      for (const x of list) assert.equal(x.active, x.number - 1 === active, `seed ${seed}`);
    }
  }
});

test('noticesModel: sanitized export puts the redactions count in the footer', () => {
  const s = sessionOf({ ...sample, sanitized: true, redactions: 4 });
  assert.deepEqual(noticesModel(s, 'localhost'), { warning: null, footer: ['Sanitized session: 4 redactions.'] });
  assert.deepEqual(noticesModel(sessionOf({ ...sample, sanitized: true, redactions: 1 }), 'example.com').footer, ['Sanitized session: 1 redaction.']);
  assert.deepEqual(noticesModel(sessionOf({ ...sample, sanitized: true, redactions: 0 }), 'example.com').footer, ['Sanitized session: 0 redactions.']);
});

test('noticesModel: unsanitized export goes to the footer on localhost and the top bar elsewhere', () => {
  const s = sessionOf({ ...sample, sanitized: false });
  const text = 'This session is not sanitized and may contain paths and secrets';
  assert.deepEqual(noticesModel(s, 'localhost'), { warning: null, footer: ['Unsanitized session from this machine.'] });
  assert.deepEqual(noticesModel(s, '127.0.0.1').footer, ['Unsanitized session from this machine.']);
  assert.deepEqual(noticesModel(s, 'example.com'), { warning: text, footer: [] }, 'the top warning keeps its text');
});

test('noticesModel: ignored pairings add a footer warning; no session gives nothing', () => {
  const s = sessionOf({ ...sample, sanitized: true, redactions: 0 });
  s.ignoredPairings = 2;
  assert.deepEqual(noticesModel(s, 'example.com').footer, ['Sanitized session: 0 redactions.', '2 pairing(s) ignored']);
  assert.deepEqual(noticesModel(undefined, 'localhost'), { warning: null, footer: [] });
});

test('a sanitized project ($PROJECT) is "hidden in this session file", a path with it is kept as it is', () => {
  const hidden = factsModel(sessionOf(fixture('sanitized')))[0];
  assert.deepEqual([hidden.key, hidden.value, hidden.hidden, hidden.title], ['project', 'hidden in this session file', true, null]);
  const inside = factsModel(sessionOf({ ...sample, session: { ...sample.session, cwd: '$PROJECT/mathx' } }))[0];
  assert.deepEqual([inside.value, inside.hidden, inside.title], ['mathx', false, '$PROJECT/mathx']);
  const plain = factsModel(sessionOf(sample))[0];
  assert.equal(plain.hidden, false);
  const none = factsModel(sessionOf({ ...sample, session: { ...sample.session, cwd: null } }))[0];
  assert.deepEqual([none.value, none.hidden], [null, false], 'a missing project is "unavailable", not "hidden"');
});

test('the project fact prefers session.project_name, then the last segment of cwd, then "hidden"', () => {
  const withSession = (extra) => factsModel(sessionOf({ ...sample, session: { ...sample.session, ...extra } }))[0];
  const named = withSession({ project_name: 'mathx-demo' });
  assert.deepEqual([named.value, named.hidden, named.title], ['mathx-demo', false, '/work/toy-go']);
  // A sanitized export hides the directory but keeps the name.
  const sanitized = withSession({ cwd: '$PROJECT', project_name: 'app' });
  assert.deepEqual([sanitized.value, sanitized.hidden, sanitized.title], ['app', false, null]);
  // No name: the last segment of cwd, as before.
  assert.equal(withSession({ project_name: null }).value, 'toy-go');
  assert.equal(withSession({ project_name: '' }).value, 'toy-go');
  assert.equal(withSession({ project_name: 7 }).value, 'toy-go');
  // Neither gives a name.
  const hidden = withSession({ cwd: '$PROJECT', project_name: null });
  assert.deepEqual([hidden.value, hidden.hidden], ['hidden in this session file', true]);
  const none = withSession({ cwd: null, project_name: null });
  assert.deepEqual([none.value, none.hidden], [null, false]);
  // A name without a cwd still shows.
  assert.equal(withSession({ cwd: null, project_name: 'x' }).value, 'x');
});

// ---- A caught session ----

test('caught session: the band keeps the recorder\'s story sentence and says it in "No findings"', () => {
  const m = verdictModel(sessionOf(fixture('caught-guard')), null);
  assert.equal(m.summary, 'Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 7).');
  assert.equal(m.noFindingsLine.text, 'No findings. The change (step 4) was caught: Tell-Tale spoke at step 6, and the tests passed at step 7.');
  const g = m.noFindingsLine.links.guard;
  assert.deepEqual([g.change.number, g.speaks.number, g.test.number], [4, 6, 7]);
  assert.equal(m.caught, true);
});

test('the "caught at the door" badge shows only for a guard that was answered', () => {
  assert.equal(verdictModel(sessionOf(fixture('caught-guard')), null).caught, true);
  const exp = JSON.parse(JSON.stringify(fixture('caught-guard')));
  exp.verdict.guard.answered_by_step = null;
  assert.equal(verdictModel(sessionOf(exp), null).caught, false, 'finished anyway');
  delete exp.verdict.guard;
  assert.equal(verdictModel(sessionOf(exp), null).caught, false, 'no guard member');
  exp.verdict.guard = null;
  assert.equal(verdictModel(sessionOf(exp), null).caught, false, 'guard is null');
  assert.equal(verdictModel(sessionOf(sample), null).caught, false, 'an ordinary session');
});

test('a guard that points at no step is not a story: the generic line stays', () => {
  const exp = JSON.parse(JSON.stringify(fixture('caught-guard')));
  exp.verdict.guard = { spoke_at_step: 99, times: 1, change_step: 4, answered_by_step: 7 };
  const m = verdictModel(sessionOf(exp), null);
  assert.equal(m.caught, false);
  assert.equal(m.noFindingsLine.text, 'No findings. The last change (step 4) was followed by a passing test run (step 7).');
});

// ---- A band that stays short for a long session (viewer-design task 28) ----
import { collapsedSummary, EVIDENCE_LINKS_SHOWN } from '../js/verdict.js';
import { prop, rule } from './cssrules.mjs';

const mkf = (severity, rule_id, evidence_steps = [], explanation = 'x') => ({ rule_id, explanation, severity, evidence: [], evidence_steps });

test('collapsedSummary counts warnings and notes', () => {
  assert.equal(collapsedSummary([]), null);
  assert.equal(collapsedSummary([mkf('warning', 'A')]), '1 warning');
  assert.equal(collapsedSummary([mkf('warning', 'A'), mkf('warning', 'B'), mkf('warning', 'C'), mkf('note', 'D')]), '3 warnings, 1 note');
  assert.equal(collapsedSummary([mkf('note', 'A'), mkf('note', 'B')]), '2 notes');
});

test('errors are cards; warnings and notes are collapsed behind one line', () => {
  const exp = { ...sample, verdict: { ...sample.verdict, verdict: 'UNVERIFIED', findings: [mkf('note', 'N'), mkf('error', 'E'), mkf('warning', 'W1'), mkf('warning', 'W2'), mkf('mystery', 'M')] } };
  const m = verdictModel(sessionOf(exp), null);
  assert.deepEqual(m.cards.map((f) => f.ruleId), ['E', 'M'], 'an unknown severity is never hidden');
  assert.deepEqual(m.collapsed.findings.map((f) => f.ruleId), ['N', 'W1', 'W2']);
  assert.equal(m.collapsed.text, '2 warnings, 1 note');
  assert.deepEqual(m.findings.map((f) => f.number), [1, 2, 3, 4, 5], 'finding numbers stay those of the export');
});

test('with no error the band has only the collapsed line, and with no finding neither', () => {
  const exp = { ...sample, verdict: { ...sample.verdict, findings: [mkf('warning', 'W')] } };
  const m = verdictModel(sessionOf(exp), null);
  assert.equal(m.cards.length, 0);
  assert.equal(m.collapsed.text, '1 warning');
  const none = verdictModel(sessionOf({ ...sample, verdict: { ...sample.verdict, findings: [] } }), null);
  assert.equal(none.collapsed, null);
});

test('the active finding opens the collapsed group it is in', () => {
  const exp = { ...sample, verdict: { ...sample.verdict, findings: [mkf('error', 'E'), mkf('warning', 'W')] } };
  assert.equal(verdictModel(sessionOf(exp), null).collapsed.forcedOpen, false);
  assert.equal(verdictModel(sessionOf(exp), 1).collapsed.forcedOpen, true);
  assert.equal(verdictModel(sessionOf(exp), 0).collapsed.forcedOpen, false);
});

test('a finding with many evidence steps shows the first five links and "+N more"', () => {
  const s = sessionOf(sample);
  const seqs = s.export.events.map((e) => e.seq);
  const exp = { ...s.export, verdict: { ...s.export.verdict, findings: [{ ...mkf('error', 'E'), evidence: seqs }] } };
  const f = verdictModel(sessionOf(exp), null).findings[0];
  assert.equal(EVIDENCE_LINKS_SHOWN, 5);
  assert.equal(f.evidenceShown.length, Math.min(5, f.evidenceLinks.length));
  assert.equal(f.evidenceMore, f.evidenceLinks.length - f.evidenceShown.length);
  assert.ok(f.evidenceLinks.length > 5 && f.evidenceMore > 0);
});

test('the summary and finding text are clamped, and the band is at most 60% of the window', () => {
  assert.equal(prop('.verdict-summary.clamp', '-webkit-line-clamp'), '3');
  assert.equal(prop('.finding-explanation.clamp', '-webkit-line-clamp'), '4');
  assert.match(prop('.band', 'max-height'), /60vh/);
  assert.match(prop('.band', 'overflow-y') ?? prop('.band', 'overflow'), /auto/);
  assert.match(rule('.clamp--open'), /-webkit-line-clamp:\s*unset|display:\s*block/);
});

// ---- Facts of a long session (viewer-design task 30) ----
test('the guard fact says how often the guard spoke, and only when it did', () => {
  const none = factsModel(sessionOf(sample));
  assert.equal(none.find((f) => f.key === 'guard'), undefined);
  const spoke = (times) => factsModel(sessionOf({ ...sample, verdict: { ...sample.verdict, guard: { spoke_at_step: 3, times, change_step: 2, answered_by_step: null } } }));
  const f = spoke(3).find((x) => x.key === 'guard');
  assert.deepEqual([f.label, f.value], ['guard', 'spoke 3 times']);
  assert.equal(spoke(1).find((x) => x.key === 'guard').value, 'spoke 1 time');
  assert.deepEqual(spoke(2).map((x) => x.key), ['project', 'session', 'started', 'duration', 'steps', 'tests', 'changes', 'guard']);
  const odd = factsModel(sessionOf({ ...sample, verdict: { ...sample.verdict, guard: { times: 'x' } } }));
  assert.equal(odd.find((x) => x.key === 'guard'), undefined, 'a guard member without a count says nothing');
});

test('the test run fact keeps its counts for a long session', () => {
  assert.match(factsModel(sessionOf(sample)).find((f) => f.key === 'tests').value, /^\d+ \(\d+ passed, \d+ failed\)(, \d+ unknown)?$/);
});

// ---- The "No findings" line reads as a sentence (viewer-design task 35) ----
import { readFileSync } from 'node:fs';
import { noFindingsNode } from '../js/verdict.js';

// A fake DOM that keeps strings and elements as children, like a real one, and reads
// textContent as the children's text in order.
function fakeDocument() {
  const make = (tag) => ({
    tag, className: '', children: [], attrs: {},
    set textContent(v) { this.children = [String(v)]; },
    get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); },
    append(...nodes) { this.children.push(...nodes); },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener() {},
  });
  return { createElement: make };
}

function lineText(exp) {
  globalThis.document = fakeDocument();
  const m = verdictModel(sessionOf(exp), null);
  if (m.noFindingsLine === null) return null;
  const node = noFindingsNode(m.noFindingsLine);
  return { text: node.textContent, links: node.children.filter((c) => typeof c !== 'string') };
}
const sampleFile = (n) => JSON.parse(readFileSync(new URL(`../sample/${n}.export.json`, import.meta.url), 'utf8'));

test('the "No findings" line has no space inside the parentheses or before the full stop', () => {
  for (const name of ['proven', 'caught']) {
    const { text } = lineText(sampleFile(name));
    assert.doesNotMatch(text, /\( |\s\)|\s\./, `${name}: ${text}`);
    assert.match(text, /^No findings\. The (last )?change \(step \d+\)/);
  }
  assert.equal(lineText(sampleFile('proven')).text, 'No findings. The last change (step 4) also ran the tests, and they passed.');
  assert.equal(lineText(sampleFile('caught')).text, 'No findings. The change (step 4) was caught: Tell-Tale spoke at step 6, and the tests passed at step 7.');
  assert.equal(lineText(sampleFile('untested')), null, 'the session with a finding has no such line');
});

test('the "No findings" line of a change that ran its own tests ends "they passed." with no stray space', () => {
  const { text } = lineText(fixture('change-by-command'));
  assert.doesNotMatch(text, /\( |\s\)|\s\./);
  assert.match(text, /\(step \d+\) also ran the tests, and they passed\.$/);
});

test('the "No findings" line is made of text nodes and links, with no padding between them', () => {
  const { links } = lineText(sampleFile('caught'));
  assert.equal(links.length, 3);
  for (const l of links) assert.match(l.textContent, /^step \d+$/);
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = css.match(/(?:^|\})\s*\.step-link\s*\{([^}]*)\}/);
  assert.ok(rule, 'a rule for .step-link alone');
  assert.match(rule[1], /padding:\s*0\s*;/);
  assert.doesNotMatch(rule[1], /padding:[^;]*var\(--s/);
});

// ---- The guard spoke, the tests ran and failed (recorder-and-verdict task 63) ----

function guardThenFailure() {
  const exp = JSON.parse(JSON.stringify(fixture('caught-guard')));
  exp.verdict.verdict = 'UNVERIFIED';
  exp.verdict.summary = 'The last test run (step 7: go test ./...) failed with exit code 1. Tell-Tale spoke at step 6 and Kiro ran the tests (step 7): they failed.';
  exp.verdict.findings = [
    { rule_id: 'LAST_TEST_FAILED', explanation: 'The last test run (step 7: go test ./...) failed with exit code 1.', severity: 'error', evidence: [9], evidence_steps: [7] },
  ];
  exp.verdict.guard = { spoke_at_step: 6, times: 1, change_step: 4, answered_by_step: null, last_spoke_step: 6, tested_by_step: 7, test_result: 'failed', ended: false };
  return exp;
}

test('guard spoke, tests ran and failed: no "caught at the door" badge and no caught sentence', () => {
  const m = verdictModel(sessionOf(guardThenFailure()), null);
  assert.equal(m.caught, false);
  assert.equal(m.noFindingsLine, null, 'it has a finding, so there is no "No findings" line to tell a story in');
  assert.match(m.summary, /they failed\.$/);
  assert.doesNotMatch(JSON.stringify(m), /caught at the door|was caught/);
});

test('the badge also needs a VERIFIED verdict, whatever the guard member says', () => {
  for (const [tested, result] of [[7, 'failed'], [7, 'passed'], [7, 'unknown'], [null, null]]) {
    const exp = guardThenFailure();
    exp.verdict.guard.answered_by_step = 7;
    exp.verdict.guard.tested_by_step = tested;
    exp.verdict.guard.test_result = result;
    assert.equal(verdictModel(sessionOf(exp), null).caught, false, `UNVERIFIED with an answer: ${result}`);
  }
});

// ---- Cold run (recorder-and-verdict task 68): VERIFIED, but the guard's own answer failed ----

function verifiedAfterAFailedAnswer() {
  const exp = JSON.parse(JSON.stringify(fixture('caught-guard')));
  exp.verdict.guard = { spoke_at_step: 6, times: 1, change_step: 4, answered_by_step: null, last_spoke_step: 6, tested_by_step: 7, test_result: 'failed', ended: true };
  exp.verdict.summary = 'The last change was followed by a passing test run: go test ./... (step 9). Tell-Tale spoke at step 6; the tests Kiro ran then failed.';
  return exp;
}

test('VERIFIED with a guard whose answer failed: no badge, no caught sentence, the summary is the plain one', () => {
  const exp = verifiedAfterAFailedAnswer();
  assert.equal(exp.verdict.verdict, 'VERIFIED');
  const m = verdictModel(sessionOf(exp), null);
  assert.equal(m.caught, false);
  assert.equal(m.summary, exp.verdict.summary);
  assert.doesNotMatch(JSON.stringify(m), /caught at the door|was caught|tried to finish/);
});

test('the story of that session ends at the guard\'s own answer, the failed run, not at a later pass', () => {
  const s = sessionOf(verifiedAfterAFailedAnswer());
  const plan = guardPlan(s);
  assert.equal(plan.answered, false);
  assert.deepEqual(plan.indexes.map((i) => s.steps[i].stepNumber), [4, 6, 7]);
});
