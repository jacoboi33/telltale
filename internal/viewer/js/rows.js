// Pure: row text, outcome chips and the unavailable rule for one Step (design.md,
// "The unavailable rule" and "Row text and chips"). No DOM.
import { field } from './steps.js';
import { testOutcome, isCommandChange, changedFiles, changeCount } from './outcome.js';

const TAGS = {
  prompt: 'PROMPT',
  session_start: 'START',
  session_end: 'END',
  read: 'READ',
  command: 'CMD',
  test_run: 'TEST',
  edit: 'EDIT',
  stop: 'STOP',
  guard: 'GUARD',
};

const KIND_LABELS = {
  prompt: 'Prompt',
  session_start: 'Start',
  session_end: 'End',
  read: 'Read',
  command: 'Command',
  test_run: 'Test run',
  edit: 'Edit',
  stop: 'Stop',
  guard: 'Guard',
  other: 'Other',
};

// Fields Kiro (or Tell-Tale) could have sent, by kind. Kinds not listed have none.
const EXPECTED = {
  command: ['command', 'exit_code'],
  test_run: ['command', 'test_outcome'],
  edit: ['path'],
  read: ['path'],
  guard: ['message'],
};

const CD_PREFIX = /^cd\s+("[^"]*"|'[^']*'|[^\s&;|]+)\s*&&\s*/;
const CD_SHOWN = 'cd ... && ';

const trimDir = (dir) => dir.replace(/[\\/]+$/, '');

// The path relative to the project directory. The path as recorded when it is outside
// the directory or when there is no usable directory.
export function relativePath(path, projectDir) {
  if (path === null || path === undefined) return null;
  if (typeof projectDir !== 'string') return path;
  const dir = trimDir(projectDir);
  if (dir === '') return path;
  if (path === dir) return '.';
  if (path.startsWith(dir + '/') || path.startsWith(dir + '\\')) return path.slice(dir.length + 1);
  return path;
}

// Only a leading `cd <dir> &&` is shortened.
export function splitCd(command) {
  const m = CD_PREFIX.exec(command);
  if (!m) return { prefix: '', text: command };
  return { prefix: CD_SHOWN, text: command.slice(m[0].length) };
}

export function firstLine(text) {
  if (text === null || text === undefined) return '';
  return String(text).split('\n')[0].trim();
}

export function firstSentence(text) {
  const line = firstLine(text);
  const m = /[.!?](?=\s|$)/.exec(line);
  return m ? line.slice(0, m.index + 1) : line;
}

// A result (`exit_code`, `test_outcome`) is expected only once the step has a result event.
// The file list is expected of a command the recorder counted as a change.
export function isExpected(step, name) {
  if (name === 'changed_files') return isCommandChange(step);
  if (!(EXPECTED[step.kind] ?? []).includes(name)) return false;
  return name === 'exit_code' || name === 'test_outcome' ? Boolean(step.post) : true;
}

export function unavailableFields(step) {
  const names = (EXPECTED[step.kind] ?? []).filter((name) => isExpected(step, name) && field(step, name) === null);
  if (isExpected(step, 'changed_files') && (changedFiles(step) ?? []).length === 0) names.push('changed_files');
  return names;
}

// The recorder's short name for the command (export member `label`), or null for an export
// from before the member existed.
const labelOf = (step) => {
  const label = field(step, 'label');
  return typeof label === 'string' && label.trim() !== '' ? label : null;
};

export function primaryText(step, projectDir) {
  const none = { prefix: '', text: '', unavailable: false };
  switch (step.kind) {
    case 'prompt':
      return { ...none, text: firstLine(field(step, 'prompt')) };
    case 'command':
    case 'test_run': {
      const command = field(step, 'command');
      const label = labelOf(step);
      if (label !== null) return { ...none, text: label };
      return command === null ? { ...none, unavailable: true } : { ...splitCd(command), unavailable: false };
    }
    case 'edit':
    case 'read': {
      const path = field(step, 'path');
      return path === null ? { ...none, unavailable: true } : { ...none, text: relativePath(path, projectDir) };
    }
    case 'guard': {
      const message = field(step, 'message');
      return message === null ? { ...none, unavailable: true } : { ...none, text: firstSentence(message) };
    }
    case 'other': {
      const command = field(step, 'command');
      if (labelOf(step) !== null) return { ...none, text: labelOf(step) };
      if (command !== null) return { ...splitCd(command), unavailable: false };
      return { ...none, text: relativePath(field(step, 'path'), projectDir) ?? '' };
    }
    default:
      return none;
  }
}

const chip = (text, tone, unavailable = false) => ({ text, tone, unavailable });

function outcomeChip(step, exit) {
  const outcome = testOutcome(step);
  if (outcome === 'passed') return chip('passed', 'ok');
  if (outcome === 'failed') return chip(typeof exit === 'number' && exit !== 0 ? `failed (exit ${exit})` : 'failed', 'bad');
  return step.post ? chip('result unavailable', 'muted', true) : null;
}

// The outcome chip, then the change chip, then the rest.
export function chipsFor(step) {
  if (step.unpaired === 'pre') return [chip('no result recorded', 'muted')];
  const chips = [];
  const exit = field(step, 'exit_code');
  if (step.kind === 'test_run') {
    const c = outcomeChip(step, exit);
    if (c) chips.push(c);
  } else if (step.kind === 'command') {
    if (exit !== null) chips.push(chip(`exit ${exit}`, exit === 0 ? 'ok' : 'bad'));
    else if (step.post) chips.push(chip('exit unavailable', 'muted', true));
  } else if (step.kind === 'edit') {
    chips.push(field(step, 'applied') === true ? chip('applied', 'edit') : chip('cancelled', 'muted'));
  }
  if (isCommandChange(step)) {
    const files = changedFiles(step);
    const known = files !== null && files.length > 0;
    chips.push(chip(changeCount(files), known ? 'edit' : 'muted', !known));
  }
  if (step.kind === 'test_run' && field(step, 'is_cached') === true) chips.push(chip('cached', 'neutral'));
  if (step.unpaired === 'post') chips.push(chip('no start recorded', 'muted'));
  return chips;
}

// "Step 5 · Edit · mathx/median.go"
// A guard Step's message is shown once, in the quotation, so its title names who spoke.
export function titleFor(step, projectDir) {
  const { text } = step.kind === 'guard' ? { text: 'Tell-Tale spoke' } : primaryText(step, projectDir);
  const parts = [`Step ${step.stepNumber}`, KIND_LABELS[step.kind] ?? KIND_LABELS.other];
  if (text !== '') parts.push(text);
  return parts.join(' · ');
}

// Indexes of the findings whose rule_id appears in the guard message.
export function namedFindings(findings, message) {
  if (!Array.isArray(findings) || typeof message !== 'string') return [];
  const out = [];
  findings.forEach((f, i) => {
    if (typeof f?.rule_id === 'string' && f.rule_id !== '' && message.includes(f.rule_id)) out.push(i);
  });
  return out;
}

export function rowViewModel(step, projectDir) {
  return {
    number: step.stepNumber,
    tag: TAGS[step.kind] ?? 'OTHER',
    kindLabel: KIND_LABELS[step.kind] ?? KIND_LABELS.other,
    primary: primaryText(step, projectDir),
    chips: chipsFor(step),
  };
}
