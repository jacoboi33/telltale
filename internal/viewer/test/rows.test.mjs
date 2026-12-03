import test from 'node:test';
import assert from 'node:assert/strict';
import { foldSteps } from '../js/steps.js';
import {
  relativePath,
  splitCd,
  firstLine,
  firstSentence,
  primaryText,
  chipsFor,
  isExpected,
  unavailableFields,
  titleFor,
  namedFindings,
  rowViewModel,
} from '../js/rows.js';
import { mulberry32, int, pick } from './rng.mjs';

import { sample as loadSample, fixture, sessionOf } from './fixtures.mjs';

const sample = loadSample();
const { steps } = foldSteps(sample.events, sample.pairings);
const DIR = '/work/toy-go';
const rows = steps.map((s) => rowViewModel(s, DIR));

test('sample: eight rows with kind tags and numbers', () => {
  assert.deepEqual(rows.map((r) => r.number), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(rows.map((r) => r.tag), ['PROMPT', 'START', 'TEST', 'READ', 'EDIT', 'TEST', 'STOP', 'END']);
  assert.deepEqual(rows.map((r) => r.kindLabel), ['Prompt', 'Start', 'Test run', 'Read', 'Edit', 'Test run', 'Stop', 'End']);
});

test('sample: primary text', () => {
  const p = rows.map((r) => r.primary);
  assert.deepEqual(p[0], { prefix: '', text: 'Fix the median function: it panics on even-length slices.', unavailable: false });
  assert.deepEqual(p[2], { prefix: 'cd ... && ', text: 'go test ./...', unavailable: false });
  assert.deepEqual(p[5], { prefix: 'cd ... && ', text: 'go test ./...', unavailable: false });
  assert.deepEqual(p[3], { prefix: '', text: 'mathx/median.go', unavailable: false });
  assert.deepEqual(p[4], { prefix: '', text: 'mathx/median.go', unavailable: false });
  for (const i of [1, 6, 7]) assert.deepEqual(p[i], { prefix: '', text: '', unavailable: false });
});

test('sample: chips', () => {
  const chips = rows.map((r) => r.chips);
  assert.deepEqual(chips[2], [{ text: 'failed (exit 1)', tone: 'bad', unavailable: false }]);
  assert.deepEqual(chips[5], [{ text: 'passed', tone: 'ok', unavailable: false }]);
  assert.deepEqual(chips[4], [{ text: 'applied', tone: 'edit', unavailable: false }]);
  for (const i of [0, 1, 3, 6, 7]) assert.deepEqual(chips[i], [], `row ${i + 1}`);
});

test('titleFor', () => {
  assert.equal(titleFor(steps[4], DIR), 'Step 5 · Edit · mathx/median.go');
  assert.equal(titleFor(steps[1], DIR), 'Step 2 · Start');
  assert.equal(titleFor(steps[5], DIR), 'Step 6 · Test run · go test ./...');
});

test('relativePath', () => {
  assert.equal(relativePath('/work/toy-go/a/b.go', DIR), 'a/b.go');
  assert.equal(relativePath('/work/toy-go/a/b.go', DIR + '/'), 'a/b.go');
  assert.equal(relativePath('/work/toy-go', DIR), '.');
  assert.equal(relativePath('/elsewhere/a.go', DIR), '/elsewhere/a.go');
  assert.equal(relativePath('/work/toy-go-two/a.go', DIR), '/work/toy-go-two/a.go');
  assert.equal(relativePath('/work/toy-go/a.go', null), '/work/toy-go/a.go');
  assert.equal(relativePath('/work/toy-go/a.go', ''), '/work/toy-go/a.go');
  assert.equal(relativePath('/work/toy-go/a.go', '/'), '/work/toy-go/a.go');
  assert.equal(relativePath('C:\\proj\\a.go', 'C:\\proj\\'), 'a.go');
  assert.equal(relativePath(null, DIR), null);
});

test('splitCd shortens only a leading cd', () => {
  assert.deepEqual(splitCd('cd /work/toy-go && go test ./...'), { prefix: 'cd ... && ', text: 'go test ./...' });
  assert.deepEqual(splitCd('cd "my dir" && make'), { prefix: 'cd ... && ', text: 'make' });
  assert.deepEqual(splitCd("cd 'my dir' && make"), { prefix: 'cd ... && ', text: 'make' });
  assert.deepEqual(splitCd('cd a && cd b && x'), { prefix: 'cd ... && ', text: 'cd b && x' });
  assert.deepEqual(splitCd('make && cd a && x'), { prefix: '', text: 'make && cd a && x' });
  assert.deepEqual(splitCd('cd a; make'), { prefix: '', text: 'cd a; make' });
  assert.deepEqual(splitCd('go test ./...'), { prefix: '', text: 'go test ./...' });
});

test('firstLine and firstSentence', () => {
  assert.equal(firstLine('  one \ntwo'), 'one');
  assert.equal(firstLine(null), '');
  assert.equal(firstSentence('Edits came after the last test. Run the tests.'), 'Edits came after the last test.');
  assert.equal(firstSentence('Really? Yes.'), 'Really?');
  assert.equal(firstSentence('No stop here.x and more'), 'No stop here.x and more');
  assert.equal(firstSentence('Only one.\nSecond line.'), 'Only one.');
  assert.equal(firstSentence('no punctuation'), 'no punctuation');
  assert.equal(firstSentence(null), '');
});

const event = (over) => ({ seq: 1, hook_event_name: 'PostToolUse', kind: 'command', exit_code: null, test_outcome: null, counts_as_change: false, changed_files: null, applied: false, is_cached: false, command: null, path: null, prompt: null, message: null, ...over });
const step = (kind, parts = {}, extra = {}) => ({ kind, stepNumber: 1, seqs: [1], pre: parts.pre ?? null, post: parts.post ?? null, event: parts.event ?? null, unpaired: null, ...extra });

test('guard step: first sentence of the message', () => {
  const g = step('guard', { event: event({ kind: 'guard', hook_event_name: 'TelltaleGuard', message: 'Edits came after the last test. Run the tests.' }) });
  assert.deepEqual(primaryText(g, DIR), { prefix: '', text: 'Edits came after the last test.', unavailable: false });
  assert.deepEqual(unavailableFields(g), []);
  assert.deepEqual(rowViewModel(g, DIR).chips, []);
  assert.equal(rowViewModel(g, DIR).tag, 'GUARD');
  // Requirement 15.1: the message is in the quotation, so the title does not repeat it.
  assert.equal(titleFor(g, DIR), 'Step 1 · Guard · Tell-Tale spoke');
  assert.equal(titleFor(step('guard', { event: event({ kind: 'guard', hook_event_name: 'TelltaleGuard' }) }), DIR), 'Step 1 · Guard · Tell-Tale spoke');
  const bare = step('guard', { event: event({ kind: 'guard', hook_event_name: 'TelltaleGuard' }) });
  assert.deepEqual(unavailableFields(bare), ['message']);
  assert.equal(primaryText(bare, DIR).unavailable, true);
  assert.equal(primaryText(bare, DIR).text, '');
});

test('command chips: exit unavailable, exit N, no result recorded, cached', () => {
  const noExit = step('command', { pre: event({ hook_event_name: 'PreToolUse', command: 'ls' }), post: event({ command: 'ls' }) }, { seqs: [1, 2] });
  assert.deepEqual(chipsFor(noExit), [{ text: 'exit unavailable', tone: 'muted', unavailable: true }]);
  assert.deepEqual(unavailableFields(noExit), ['exit_code']);
  const ok = step('command', { post: event({ command: 'ls', exit_code: 0 }) });
  assert.deepEqual(chipsFor(ok).map((c) => [c.text, c.tone]), [['exit 0', 'ok']]);
  const bad = step('command', { post: event({ command: 'ls', exit_code: 2 }) });
  assert.deepEqual(chipsFor(bad).map((c) => [c.text, c.tone]), [['exit 2', 'bad']]);
  const open = step('command', { pre: event({ hook_event_name: 'PreToolUse', command: 'ls' }) }, { unpaired: 'pre' });
  assert.deepEqual(chipsFor(open), [{ text: 'no result recorded', tone: 'muted', unavailable: false }]);
  assert.deepEqual(unavailableFields(open), []);
  const cached = step('test_run', { post: event({ kind: 'test_run', command: 'go test', exit_code: 0, test_outcome: 'passed', is_cached: true }) });
  assert.deepEqual(chipsFor(cached).map((c) => c.text), ['passed', 'cached']);
  const cancelled = step('edit', { post: event({ kind: 'edit', path: '/a', applied: false }) });
  assert.deepEqual(chipsFor(cancelled).map((c) => [c.text, c.tone]), [['cancelled', 'muted']]);
});

const run = (over, parts = {}) => step('test_run', { post: event({ kind: 'test_run', command: 'go test ./...', ...over }), ...parts });
const chips = (st) => chipsFor(st).map((c) => [c.text, c.tone, c.unavailable]);

test('test run chips follow test_outcome and never the exit code', () => {
  assert.deepEqual(chips(run({ test_outcome: 'passed', exit_code: 0 })), [['passed', 'ok', false]]);
  assert.deepEqual(chips(run({ test_outcome: 'failed', exit_code: 1 })), [['failed (exit 1)', 'bad', false]]);
  assert.deepEqual(chips(run({ test_outcome: 'failed', exit_code: null })), [['failed', 'bad', false]]);
  assert.deepEqual(chips(run({ test_outcome: null, exit_code: 0 })), [['result unavailable', 'muted', true]]);
  assert.deepEqual(chips(run({ test_outcome: null, exit_code: 1 })), [['result unavailable', 'muted', true]]);
  assert.deepEqual(chips(run({})), [['result unavailable', 'muted', true]]);
});

test('a masked failure reads "failed", not "failed (exit 0)"', () => {
  assert.deepEqual(chips(run({ test_outcome: 'failed', exit_code: 0 })), [['failed', 'bad', false]]);
});

test('a test run with no result event shows only "no result recorded"', () => {
  const open = step('test_run', { pre: event({ hook_event_name: 'PreToolUse', kind: 'test_run' }) }, { unpaired: 'pre' });
  assert.deepEqual(chips(open), [['no result recorded', 'muted', false]]);
  assert.deepEqual(unavailableFields(open), ['command']);
});

test('a command change adds a second chip with the number of files', () => {
  assert.deepEqual(chips(run({ test_outcome: 'passed', exit_code: 0, counts_as_change: true, changed_files: ['a.go'] })), [['passed', 'ok', false], ['changed 1 file', 'edit', false]]);
  assert.deepEqual(chips(run({ test_outcome: 'failed', exit_code: 1, counts_as_change: true, changed_files: ['a.go', 'b.go'] })), [['failed (exit 1)', 'bad', false], ['changed 2 files', 'edit', false]]);
  const cmd = step('command', { post: event({ command: 'gofmt -w .', exit_code: 0, counts_as_change: true, changed_files: ['a.go', 'b.go', 'c.go'] }) });
  assert.deepEqual(chips(cmd), [['exit 0', 'ok', false], ['changed 3 files', 'edit', false]]);
  const cached = run({ test_outcome: 'passed', exit_code: 0, is_cached: true, counts_as_change: true, changed_files: ['a.go'] });
  assert.deepEqual(chipsFor(cached).map((c) => c.text), ['passed', 'changed 1 file', 'cached']);
});

test('a command change with no file list says so and counts as an unavailable field', () => {
  const st = step('command', { post: event({ command: 'go generate ./...', exit_code: 0, counts_as_change: true, changed_files: null }) });
  assert.deepEqual(chips(st), [['exit 0', 'ok', false], ['changed files unavailable', 'muted', true]]);
  assert.deepEqual(unavailableFields(st), ['changed_files']);
  assert.equal(isExpected(st, 'changed_files'), true);
  const empty = step('command', { post: event({ command: 'x', exit_code: 0, counts_as_change: true, changed_files: [] }) });
  assert.deepEqual(unavailableFields(empty), ['changed_files']);
  const plain = step('command', { post: event({ command: 'ls', exit_code: 0 }) });
  assert.equal(isExpected(plain, 'changed_files'), false);
  assert.deepEqual(unavailableFields(plain), []);
});

test('an edit made with an edit tool has no change chip', () => {
  const applied = step('edit', { post: event({ kind: 'edit', path: '/a', applied: true, counts_as_change: true, changed_files: ['a'] }) });
  assert.deepEqual(chipsFor(applied).map((c) => c.text), ['applied']);
});

test('fixture rows: change-by-command and masked-failure', () => {
  const rowsOf = (name) => sessionOf(fixture(name)).steps.map((st) => rowViewModel(st, '/work/toy-go'));
  const c = rowsOf('change-by-command');
  assert.deepEqual(c[2].chips.map((x) => x.text), ['failed (exit 1)']);
  assert.deepEqual(c[3].chips.map((x) => x.text), ['passed', 'changed 1 file']);
  assert.equal(c[3].primary.prefix, 'cd ... && ');
  const m = rowsOf('masked-failure');
  assert.deepEqual(m[2].chips.map((x) => x.text), ['exit 0', 'changed 2 files']);
  assert.deepEqual(m[3].chips.map((x) => x.text), ['failed']);
  assert.deepEqual(m[4].chips.map((x) => x.text), ['result unavailable']);
});

test('isExpected', () => {
  const post = step('test_run', { post: event({ kind: 'test_run' }) });
  const pre = step('test_run', { pre: event({ kind: 'test_run' }) }, { unpaired: 'pre' });
  assert.equal(isExpected(post, 'command'), true);
  assert.equal(isExpected(post, 'test_outcome'), true);
  assert.equal(isExpected(pre, 'test_outcome'), false);
  assert.equal(isExpected(post, 'exit_code'), false, 'a test run is judged by its outcome, not its exit code');
  assert.equal(isExpected(pre, 'command'), true);
  assert.equal(isExpected(post, 'path'), false);
  assert.equal(isExpected(step('prompt', { event: event({}) }), 'prompt'), false);
});

test('namedFindings returns indexes of findings whose rule_id is in the message', () => {
  const findings = [{ rule_id: 'edit-after-test' }, { rule_id: 'test-failed' }, { rule_id: 'never-ran' }];
  assert.deepEqual(namedFindings(findings, 'Blocked: edit-after-test and never-ran are open'), [0, 2]);
  assert.deepEqual(namedFindings(findings, 'nothing'), []);
  assert.deepEqual(namedFindings(findings, null), []);
  assert.deepEqual(namedFindings(null, 'edit-after-test'), []);
  assert.deepEqual(namedFindings([{ rule_id: null }, {}], 'x'), []);
});

// Feature: viewer-design, Property 8: Unavailable only where Kiro could have sent a value
test('Property 8: unavailable only where Kiro could have sent a value', () => {
  const kinds = ['prompt', 'session_start', 'stop', 'session_end', 'other', 'command', 'test_run', 'edit', 'read', 'guard'];
  const expectedFor = { command: ['command', 'exit_code'], test_run: ['command', 'test_outcome'], edit: ['path'], read: ['path'], guard: ['message'] };
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const kind = pick(rng, kinds);
    const maybe = (v) => (rng() < 0.5 ? null : v);
    const body = { kind, command: maybe('cd /x && make'), path: maybe('/work/toy-go/a.go'), message: maybe('Stop. Now.'), prompt: maybe('hi'), exit_code: maybe(int(rng, 0, 3)), test_outcome: maybe(pick(rng, ['passed', 'failed'])), counts_as_change: rng() < 0.4, changed_files: maybe(pick(rng, [['a.go'], []])), applied: rng() < 0.5, is_cached: rng() < 0.3 };
    const shape = pick(rng, ['pair', 'pre', 'post', 'lone']);
    let s;
    if (shape === 'pair') s = step(kind, { pre: event({ ...body, hook_event_name: 'PreToolUse' }), post: event(body) }, { seqs: [1, 2] });
    else if (shape === 'pre') s = step(kind, { pre: event({ ...body, hook_event_name: 'PreToolUse' }) }, { unpaired: 'pre' });
    else if (shape === 'post') s = step(kind, { post: event(body) }, { unpaired: 'post' });
    else s = step(kind, { event: event(body) });
    const want = (expectedFor[kind] ?? []).filter((n) => (!['exit_code', 'test_outcome'].includes(n) || s.post) && body[n] === null);
    // A command or test run the recorder counted as a change, with no file listed, lacks its file list.
    const changeWithoutFiles = ['command', 'test_run'].includes(kind) && s.post && body.counts_as_change && (body.changed_files === null || body.changed_files.length === 0);
    if (changeWithoutFiles) want.push('changed_files');
    // a pre-only exit_code is never expected; a pair reads the post event first, then the pre
    const got = unavailableFields(s);
    assert.deepEqual(got, want, `seed ${seed} kind ${kind} ${shape}`);
    const vm = rowViewModel(s, DIR);
    const words = [vm.primary.text, vm.primary.prefix, ...vm.chips.map((c) => c.text)].join('|');
    if (got.length === 0) assert.ok(!/unavailable/.test(words), `seed ${seed} text ${words}`);
    if (got.length === 0) assert.ok(vm.chips.every((c) => !c.unavailable) && !vm.primary.unavailable, `seed ${seed} flags`);
    if (!expectedFor[kind]) assert.deepEqual(got, [], `seed ${seed}`);
  }
});

// Feature: viewer-design, Property 9: Primary text rules
test('Property 9: primary text rules', () => {
  const seg = (rng) => Array.from({ length: int(rng, 1, 4) }, () => pick(rng, ['a', 'b-c', 'src', 'x.go', 'dir 2'])).join('/');
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const lines = Array.from({ length: int(rng, 1, 4) }, () => pick(rng, ['Fix it', '  padded  ', 'a. b', '']));
    const prompt = lines.join('\n');
    const p = primaryText(step('prompt', { event: event({ kind: 'prompt', prompt }) }), DIR);
    assert.ok(!p.text.includes('\n'), `seed ${seed} newline`);
    assert.ok(lines[0].trim().startsWith(p.text), `seed ${seed} prefix`);

    const dir = '/' + seg(rng);
    const rel = seg(rng);
    assert.equal(relativePath(dir + '/' + rel, dir), rel, `seed ${seed} path`);

    const rest = pick(rng, ['go test ./...', 'make && make', 'x && cd b', 'echo cd a && b']);
    const lead = pick(rng, ['', 'cd /a/b && ', 'cd "q r" && ', "cd 'q r' &&  "]);
    const command = lead + rest;
    const c = splitCd(command);
    assert.equal(c.text, rest, `seed ${seed} text`);
    assert.equal(c.prefix, lead === '' ? '' : 'cd ... && ', `seed ${seed} prefix`);
    assert.equal(c.prefix + c.text, lead === '' ? command : 'cd ... && ' + rest, `seed ${seed} rebuilt`);
  }
});

// ---- Long sessions: a command row shows the recorder's label (viewer-design task 26) ----

import { prop, rule } from './cssrules.mjs';

const labelled = (exp, make) => ({ ...exp, events: exp.events.map((e) => (typeof e.command === 'string' ? { ...e, label: make(e) } : e)) });

test('a command or test row shows event.label, with no "cd ... &&" prefix', () => {
  const exp = labelled(sample, () => 'go test ./..., node --test internal/viewer/');
  const s = foldSteps(exp.events, exp.pairings).steps;
  const p = rowViewModel(s[2], DIR).primary;
  assert.deepEqual(p, { prefix: '', text: 'go test ./..., node --test internal/viewer/', unavailable: false });
  assert.equal(titleFor(s[2], DIR), 'Step 3 · Test run · go test ./..., node --test internal/viewer/');
});

test('without a label the old shortening is used (exports from before the member)', () => {
  assert.deepEqual(rows[2].primary, { prefix: 'cd ... && ', text: 'go test ./...', unavailable: false });
});

test('a null or empty label falls back to the command', () => {
  for (const label of [null, '', 42]) {
    const exp = labelled(sample, () => label);
    const s = foldSteps(exp.events, exp.pairings).steps;
    assert.deepEqual(rowViewModel(s[2], DIR).primary, { prefix: 'cd ... && ', text: 'go test ./...', unavailable: false }, String(label));
  }
});

test('a command that is shown by its label is still unavailable when the command is missing', () => {
  const exp = { ...sample, events: sample.events.map((e) => (typeof e.command === 'string' ? { ...e, command: null, label: null } : e)) };
  const s = foldSteps(exp.events, exp.pairings).steps;
  assert.equal(rowViewModel(s[2], DIR).primary.unavailable, true);
});

test('a prompt row shows the first line of the prompt only', () => {
  const exp = { ...sample, events: sample.events.map((e) => (e.kind === 'prompt' ? { ...e, prompt: 'First line\nSecond line\n' + 'x'.repeat(5000) } : e)) };
  const s = foldSteps(exp.events, exp.pairings).steps;
  assert.equal(rowViewModel(s[0], DIR).primary.text, 'First line');
});

test('a row is one or two lines: the text is clamped to two lines and the row is 34 to 52 px', () => {
  assert.equal(prop('.row-text', '-webkit-line-clamp'), '2');
  assert.match(rule('.row-text'), /overflow:\s*hidden/);
  assert.match(rule('.row-text'), /-webkit-box-orient:\s*vertical/);
  assert.equal(prop('.row-text', 'white-space') ?? 'normal', 'normal');
  assert.equal(prop('.evidence-open', 'min-height'), '34px');
  assert.equal(prop('.evidence-open', 'max-height'), '52px');
  assert.match(prop('.evidence-open', 'overflow'), /hidden/);
});

test('the chips stay on the first line at the right', () => {
  assert.match(prop('.evidence-open', 'flex-wrap') ?? 'nowrap', /nowrap/);
  assert.match(prop('.evidence-open', 'align-items'), /flex-start/);
  assert.match(prop('.chips', 'flex-wrap') ?? 'nowrap', /nowrap/);
  assert.match(prop('.evidence-row .chips', 'flex') ?? prop('.chips', 'flex') ?? '', /none|0 0 auto/);
});
