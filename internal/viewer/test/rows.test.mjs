import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

const sample = JSON.parse(readFileSync(fileURLToPath(new URL('../sample/median-fix.export.json', import.meta.url)), 'utf8'));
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

const event = (over) => ({ seq: 1, hook_event_name: 'PostToolUse', kind: 'command', exit_code: null, applied: false, is_cached: false, command: null, path: null, prompt: null, message: null, ...over });
const step = (kind, parts = {}, extra = {}) => ({ kind, stepNumber: 1, seqs: [1], pre: parts.pre ?? null, post: parts.post ?? null, event: parts.event ?? null, unpaired: null, ...extra });

test('guard step: first sentence of the message', () => {
  const g = step('guard', { event: event({ kind: 'guard', hook_event_name: 'TelltaleGuard', message: 'Edits came after the last test. Run the tests.' }) });
  assert.deepEqual(primaryText(g, DIR), { prefix: '', text: 'Edits came after the last test.', unavailable: false });
  assert.deepEqual(unavailableFields(g), []);
  assert.deepEqual(rowViewModel(g, DIR).chips, []);
  assert.equal(rowViewModel(g, DIR).tag, 'GUARD');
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
  const cached = step('test_run', { post: event({ kind: 'test_run', command: 'go test', exit_code: 0, is_cached: true }) });
  assert.deepEqual(chipsFor(cached).map((c) => c.text), ['passed', 'cached']);
  const cancelled = step('edit', { post: event({ kind: 'edit', path: '/a', applied: false }) });
  assert.deepEqual(chipsFor(cancelled).map((c) => [c.text, c.tone]), [['cancelled', 'muted']]);
});

test('isExpected', () => {
  const post = step('test_run', { post: event({ kind: 'test_run' }) });
  const pre = step('test_run', { pre: event({ kind: 'test_run' }) }, { unpaired: 'pre' });
  assert.equal(isExpected(post, 'command'), true);
  assert.equal(isExpected(post, 'exit_code'), true);
  assert.equal(isExpected(pre, 'exit_code'), false);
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
  const expectedFor = { command: ['command', 'exit_code'], test_run: ['command', 'exit_code'], edit: ['path'], read: ['path'], guard: ['message'] };
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const kind = pick(rng, kinds);
    const maybe = (v) => (rng() < 0.5 ? null : v);
    const body = { kind, command: maybe('cd /x && make'), path: maybe('/work/toy-go/a.go'), message: maybe('Stop. Now.'), prompt: maybe('hi'), exit_code: maybe(int(rng, 0, 3)), applied: rng() < 0.5, is_cached: rng() < 0.3 };
    const shape = pick(rng, ['pair', 'pre', 'post', 'lone']);
    let s;
    if (shape === 'pair') s = step(kind, { pre: event({ ...body, hook_event_name: 'PreToolUse' }), post: event(body) }, { seqs: [1, 2] });
    else if (shape === 'pre') s = step(kind, { pre: event({ ...body, hook_event_name: 'PreToolUse' }) }, { unpaired: 'pre' });
    else if (shape === 'post') s = step(kind, { post: event(body) }, { unpaired: 'post' });
    else s = step(kind, { event: event(body) });
    const want = (expectedFor[kind] ?? []).filter((n) => (n !== 'exit_code' || s.post) && (n === 'exit_code' ? body.exit_code : body[n]) === null);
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
