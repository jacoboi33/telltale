// Detail panel. `detailModel` is pure (no DOM) and unit-tested; `mount` and `render`
// build the DOM, putting every recorded value in with textContent.
import { field } from './steps.js';
import { parseDiff } from './diff.js';
import { formatTimestamp, truncateText, truncateTail, focusWindow, splitAtLine } from './format.js';
import { nextEditLink, nextRerunLink, guardNextLink } from './story.js';
import { isMaskedFailure, isCommandChange, changedFiles, testOutcome, firstFailureLine } from './outcome.js';
import { chipsFor, isExpected, namedFindings, titleFor } from './rows.js';
import { h, chipsNode } from './dom.js';
import { isSameShown } from './sessions.js';

export const UNAVAILABLE = 'unavailable';
const CACHE_LABEL = "from Go's test cache";
export const MASKED_FAILURE = "The command's exit code was 0, but its output shows the tests failed.";
export const GUARD_NOTE = 'Kiro runs this hook when the agent tries to finish. Tell-Tale exits 1 with this message, and Kiro hands it to the agent.';
const OUTPUT_WRAPPER = /^Output:\n([\s\S]*)\n\nExit Code: (-?\d+)\s*$/;

/**
 * Kiro wraps command output as "Output:\n…\n\nExit Code: N". Returns the text between (without
 * trailing newlines) and N; text without the wrapper is returned as it is.
 */
export function parseOutput(text) {
  if (typeof text !== 'string') return { output: text ?? null, exitCode: null, wrapped: false };
  const m = OUTPUT_WRAPPER.exec(text);
  if (!m) return { output: text, exitCode: null, wrapped: false };
  return { output: m[1].replace(/\n+$/, ''), exitCode: Number(m[2]), wrapped: true };
}
// A command block shows this many lines before it is cut at 220 px and offers "Show all".
export const COMMAND_LINES = 10;

/** How long a command is, in lines (a closing newline is no line), and whether its block is cut. */
export function commandModel(command) {
  if (typeof command !== 'string' || command === '') return { lines: 0, cut: false };
  const lines = command.replace(/\n$/, '').split('\n').length;
  return { lines, cut: lines > COMMAND_LINES };
}

const SYMBOLS = { remove: '-', add: '+', context: ' ' };

const text = (v) => (v === null ? null : String(v));

// Which fields each step kind shows. `tool_response` and `diff` get special handling.
const FIELDS = {
  command: ['command', 'tool_response', 'exit_code'],
  test_run: ['command', 'tool_response', 'exit_code'],
  edit: ['path', 'applied', 'diff'],
  prompt: ['prompt'],
  session_end: ['reason'],
  read: ['path', 'tool_response'],
  guard: ['message'],
};

function fieldEntry(step, name) {
  const v = field(step, name);
  if (name === 'tool_response') {
    const t = truncateText(v === null ? null : String(v));
    return { label: name, value: text(v), shown: t.shown, rest: t.rest, length: t.length };
  }
  if (name === 'applied') return { label: name, value: v === null ? null : v ? 'applied' : 'not applied' };
  return { label: name, value: text(v) };
}

// `meta` marks hunk headers and the file headers before the first hunk: the rows parseDiff
// gives a kind other than 'line'.
function diffRows(d) {
  return parseDiff(d).map((r) => ({ type: r.type, text: r.text, symbol: SYMBOLS[r.type], meta: r.kind !== 'line' }));
}

function json(v) {
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
}

function endpoint(e) {
  return { seq: e.seq, arrivedAt: formatTimestamp(e.arrived_at) };
}

// The output block of a command. A test run's result is at the end of its output, so it opens there and a
// long one is cut at its start. A run the recorder ruled failed opens at its first failure marker instead,
// which for `go test ./... | head -30; cat file` is far from the end; `failure` carries the text around it.
function outputModel(step, parsed) {
  const text = parsed.output;
  const testRun = step.kind === 'test_run';
  const line = testRun && testOutcome(step) === 'failed' ? firstFailureLine(text) : null;
  const failure = line === null ? null : { line: line + 1, view: focusWindow(text, line) };
  return {
    text,
    wrapped: parsed.wrapped,
    opensAtEnd: testRun && failure === null,
    tail: testRun && failure === null && typeof text === 'string' ? truncateTail(text) : null,
    failure,
  };
}

export function detailModel(step, events) {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const names = FIELDS[step.kind] ?? [];
  const fields = names.filter((n) => n !== 'diff').map((n) => fieldEntry(step, n));

  let diff = null;
  if (names.includes('diff')) {
    const d = field(step, 'diff');
    diff = d === null ? { kind: 'unavailable' } : { kind: 'rows', rows: diffRows(d) };
  }

  const notes = [];
  if (step.unpaired === 'pre') notes.push('no result recorded');
  if (step.unpaired === 'post') notes.push('no start recorded');

  const listing = (seqs) =>
    seqs.map((seq) => ({ seq, arrivedAt: formatTimestamp(bySeq.get(seq)?.arrived_at) }));
  const own = [step.pre, step.post, step.event].filter(Boolean);

  const isCommand = step.kind === 'command' || step.kind === 'test_run';
  const response = field(step, 'tool_response');
  const parsed = isCommand && response !== null ? parseOutput(String(response)) : null;
  const command = field(step, 'command');
  // A test run's result is at the end of its output: the output opens there, and a long one is cut at its start.
  const testRun = step.kind === 'test_run';

  return {
    kind: step.kind,
    stepNumber: step.stepNumber,
    fields,
    commandBlock: isCommand && command !== null ? commandModel(String(command)) : null,
    output: parsed === null ? null : outputModel(step, parsed),
    maskedFailure: isMaskedFailure(step) ? MASKED_FAILURE : null,
    changedFiles: isCommandChange(step) ? { files: (changedFiles(step) ?? []).length > 0 ? changedFiles(step) : null } : null,
    guardNote: step.kind === 'guard' ? GUARD_NOTE : null,
    diff,
    cached: field(step, 'is_cached') === true ? CACHE_LABEL : null,
    notes,
    seqs: step.seqs,
    first: endpoint(bySeq.get(step.seqs[0]) ?? { seq: step.seqs[0], arrived_at: null }),
    last: endpoint(bySeq.get(step.seqs.at(-1)) ?? { seq: step.seqs.at(-1), arrived_at: null }),
    permissions: listing(step.permissions),
    unmatchedPermissions: listing(step.unmatchedPermissions),
    raw: own.map((e) => ({ seq: e.seq, hookEventName: e.hook_event_name, payload: json(e.payload), toolInput: json(e.tool_input), toolResponse: e.tool_response ?? null })),
  };
}

let root = null;
let shownStep = null;
let shownSession = null;
let handlers = { onSelect: () => {}, onFinding: () => {} };

export function mount(el, h) {
  root = el;
  if (h) handlers = { ...handlers, ...h };
}

function unavailableSpan() {
  return h('span', 'unavailable', UNAVAILABLE);
}

function showRest(f) {
  const pre = h('pre', 'terminal-body', f.shown);
  const wrap = h('div', 'terminal-response');
  wrap.append(pre);
  if (f.rest !== '') {
    wrap.append(h('p', 'truncation-note', `Showing the first ${f.shown.length.toLocaleString('en-US')} of ${f.length.toLocaleString('en-US')} characters.`));
    const b = h('button', null, 'Show the rest');
    b.type = 'button';
    b.addEventListener('click', () => {
      pre.textContent = f.value;
      b.remove();
    });
    wrap.append(b);
  }
  return wrap;
}

function commandLine(step, m) {
  const command = m.fields.find((f) => f.label === 'command');
  if (!command) return null;
  const block = h('div', 'command-block');
  const pre = h('pre', 'command-text terminal-command');
  pre.append(h('span', 'terminal-prompt', '$ '));
  if (command.value !== null) pre.append(document.createTextNode(command.value));
  else if (isExpected(step, 'command')) pre.append(unavailableSpan());
  block.append(pre);
  if (m.commandBlock?.cut) {
    const b = h('button', 'show-all', 'Show all');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', () => {
      const all = block.classList.toggle('command-block--all');
      b.textContent = all ? 'Show less' : 'Show all';
      b.setAttribute('aria-expanded', all ? 'true' : 'false');
    });
    block.append(b);
  }
  return block;
}

// An output that opens at its end: a test run's result is there. A long one shows its last
// characters, and "Show all" puts the rest in front.
function showTail(output) {
  const t = output.tail;
  const pre = h('pre', 'terminal-body', t.shown);
  pre.dataset.openAtEnd = '';
  const wrap = h('div', 'terminal-response');
  wrap.append(pre);
  if (t.truncated) {
    wrap.append(h('p', 'truncation-note', `Showing the last ${Array.from(t.shown).length.toLocaleString('en-US')} of ${t.length.toLocaleString('en-US')} characters.`));
    const b = h('button', null, 'Show all');
    b.type = 'button';
    b.addEventListener('click', () => {
      pre.textContent = output.text;
      pre.scrollTop = pre.scrollHeight;
      b.remove();
    });
    wrap.append(b);
  }
  return wrap;
}

// An output that opens at its first failure line, which is marked. A window around the line is shown when
// the output is long, and "Show all" puts the whole text in.
function showFailure(output) {
  const { view } = output.failure;
  const pre = h('pre', 'terminal-body');
  pre.dataset.openAtFailure = '';
  const fill = ({ before, marked, after }) => pre.replaceChildren(before, h('mark', 'failure-line', marked), after);
  fill(view);
  const wrap = h('div', 'terminal-response');
  wrap.append(pre);
  if (view.truncated) {
    const n = (v) => v.toLocaleString('en-US');
    wrap.append(h('p', 'truncation-note', `Showing characters ${n(view.from + 1)} to ${n(view.to)} of ${n(view.length)}, around the first failure.`));
    const b = h('button', null, 'Show all');
    b.type = 'button';
    b.addEventListener('click', () => {
      fill(splitAtLine(output.text, output.failure.line - 1));
      scrollToFailure(pre);
      b.remove();
      wrap.querySelector('.truncation-note')?.remove();
    });
    wrap.append(b);
  }
  return wrap;
}

// Puts the marked line a little below the top of its scroll box.
function scrollToFailure(pre) {
  const mark = pre.querySelector('.failure-line');
  if (mark) pre.scrollTop = Math.max(0, mark.offsetTop - 24);
}

// The terminal block: the command line (unless `withCommand` is false) and the output.
function terminal(step, m, withCommand = true) {
  const t = h('div', 'terminal');
  const line = withCommand ? commandLine(step, m) : null;
  if (line) t.append(line);
  if (m.output) {
    if (m.output.text === '') t.append(h('p', 'terminal-empty unavailable', 'No output.'));
    else if (m.output.failure) t.append(showFailure(m.output));
    else if (m.output.tail) t.append(showTail(m.output));
    else t.append(showRest({ ...truncateText(m.output.text), value: m.output.text }));
    return t;
  }
  const response = m.fields.find((f) => f.label === 'tool_response');
  if (response && response.value !== null) t.append(showRest(response));
  return t;
}

function changedFilesBlock(cf) {
  const wrap = h('div', 'changed-files');
  wrap.append(h('h3', 'changed-files-title', 'Files changed by this command'));
  if (cf.files === null) {
    wrap.append(h('p', 'unavailable', UNAVAILABLE));
    return wrap;
  }
  const ul = h('ul', 'changed-files-list');
  for (const f of cf.files) ul.append(h('li', 'mono-inline', f));
  wrap.append(ul);
  return wrap;
}

function diffBlock(diff) {
  const pre = h('pre', 'mono diff');
  for (const r of diff.rows) {
    const row = h('div', `diff-row diff-row--${r.meta ? 'meta' : r.type}`);
    if (!r.meta) {
      const sym = h('span', 'diff-symbol', r.symbol);
      sym.setAttribute('aria-hidden', 'true');
      row.append(sym);
      const label = r.type === 'remove' ? 'removed: ' : r.type === 'add' ? 'added: ' : '';
      if (label) row.append(h('span', 'visually-hidden', label));
    }
    row.append(h('span', 'diff-text', r.text));
    pre.append(row);
  }
  return pre;
}

function pathLine(step, m) {
  const f = m.fields.find((x) => x.label === 'path');
  if (f && f.value !== null) return h('p', 'detail-path mono-inline', f.value);
  if (!isExpected(step, 'path')) return null;
  const p = h('p', 'detail-path');
  p.append(unavailableSpan());
  return p;
}

function guardBlock(m, findings, onFinding) {
  const wrap = h('div', 'guard-main');
  const message = m.fields.find((f) => f.label === 'message');
  const quote = h('blockquote', 'quote quote--heart');
  if (message.value === null) quote.append(unavailableSpan());
  else quote.textContent = message.value;
  wrap.append(quote, h('p', 'guard-note', m.guardNote));
  const named = message.value === null ? [] : namedFindings(findings, message.value);
  if (named.length > 0) {
    const ul = h('ul', 'named-findings');
    for (const i of named) {
      const b = h('button', 'finding-open', `Finding ${i + 1}: ${findings[i].rule_id}`);
      b.type = 'button';
      b.addEventListener('click', () => onFinding(i + 1));
      const li = h('li');
      li.append(b);
      ul.append(li);
    }
    wrap.append(ul);
  }
  return wrap;
}

function mainBlock(step, m, findings, onFinding) {
  const main = h('div', 'detail-main');
  switch (step.kind) {
    case 'edit': {
      const p = pathLine(step, m);
      if (p) main.append(p);
      if (m.diff && m.diff.kind === 'rows') main.append(diffBlock(m.diff));
      break;
    }
    case 'command':
    case 'test_run': {
      if (m.maskedFailure) main.append(h('p', 'masked-failure', m.maskedFailure));
      if (m.changedFiles) {
        // The command first, then the files it changed, then its output.
        const t = h('div', 'terminal terminal--command');
        const line = commandLine(step, m);
        if (line) t.append(line);
        main.append(t, changedFilesBlock(m.changedFiles), terminal(step, m, false));
      } else {
        main.append(terminal(step, m));
      }
      break;
    }
    case 'prompt': {
      const p = m.fields.find((f) => f.label === 'prompt');
      if (p.value !== null) main.append(h('blockquote', 'quote', p.value));
      break;
    }
    case 'guard':
      main.append(guardBlock(m, findings, onFinding));
      break;
    case 'read': {
      const p = pathLine(step, m);
      if (p) main.append(p);
      main.append(terminal(step, m));
      break;
    }
    case 'session_end': {
      const r = m.fields.find((f) => f.label === 'reason');
      if (r.value !== null) main.append(h('p', 'detail-reason', r.value));
      break;
    }
    default:
      break;
  }
  return main;
}

function valueOrUnavailable(value, cls) {
  if (value === null) return unavailableSpan();
  return h('pre', cls, value);
}

function seqLine(label, p) {
  return h('li', null, `${label} seq ${p.seq}, arrived_at ${p.arrivedAt ?? UNAVAILABLE}`);
}

function recordDetails(m) {
  const d = h('details', 'raw');
  d.setAttribute('data-raw-disclosure', '');
  d.append(h('summary', null, 'Record details'));
  const when = (p) => `seq ${p.seq}, arrived_at ${p.arrivedAt ?? UNAVAILABLE}`;
  const dl = h('dl');
  dl.append(h('dt', null, 'Step_Seqs'), h('dd', null, m.seqs.join(', ')));
  dl.append(h('dt', null, 'first event'), h('dd', null, when(m.first)));
  dl.append(h('dt', null, 'last event'), h('dd', null, when(m.last)));
  d.append(dl);
  for (const n of m.notes) d.append(h('p', 'note', n));
  for (const [title, list] of [['permission request', m.permissions], ['unmatched permission request', m.unmatchedPermissions]]) {
    if (list.length === 0) continue;
    const ul = h('ul');
    list.forEach((p) => ul.append(seqLine(title, p)));
    d.append(ul);
  }
  for (const r of m.raw) {
    d.append(h('h4', null, `${r.hookEventName} (seq ${r.seq})`));
    d.append(h('p', null, 'payload'), valueOrUnavailable(r.payload, 'mono'));
    d.append(h('p', null, 'tool_input'), valueOrUnavailable(r.toolInput, 'mono'));
    if (r.toolResponse !== null) d.append(h('p', null, 'tool_response'), h('pre', 'mono', String(r.toolResponse)));
  }
  return d;
}

export function render(state) {
  const session = state.sessions[state.activeSessionIndex];
  const step = session && state.selection !== null ? session.steps[state.selection] : null;
  if (!step) {
    root.replaceChildren(h('p', 'detail-placeholder', 'Select a step to see what it did.'));
    return;
  }
  const exp = session.export;
  const m = detailModel(step, exp.events);
  const findings = exp.verdict?.findings ?? [];
  const frag = document.createDocumentFragment();

  const head = h('div', 'detail-head');
  head.append(h('h2', 'detail-title', titleFor(step, exp.session?.cwd)));
  const chips = chipsNode(chipsFor(step));
  if (chips) head.append(chips);
  frag.append(head);

  frag.append(mainBlock(step, m, findings, (n) => handlers.onFinding(n)));

  // In the story of a caught session "Next" follows the stepper; elsewhere it is the edit or the rerun.
  const guardNext = guardNextLink(session, state.selection);
  const links =
    guardNext === undefined
      ? [['Next: the edit', nextEditLink(session.steps, state.selection)], ['Next: the rerun', nextRerunLink(session.steps, state.selection)]]
      : guardNext === null
        ? []
        : [[guardNext.label, guardNext.index]];
  const next = h('div', 'detail-next');
  for (const [label, index] of links) {
    if (index === null) continue;
    const b = h('button', 'story-next', label);
    b.type = 'button';
    b.addEventListener('click', () => handlers.onSelect(index));
    next.append(b);
  }
  if (next.childElementCount > 0) frag.append(next);

  frag.append(recordDetails(m));
  root.replaceChildren(frag);
  // The panel is a scroll box: another step starts at the top, and a test run's output opens at its end.
  if (state.selection !== shownStep || !isSameShown(shownSession, session)) root.scrollTop = 0;
  shownStep = state.selection;
  shownSession = session;
  for (const pre of root.querySelectorAll('[data-open-at-end]')) pre.scrollTop = pre.scrollHeight;
  for (const pre of root.querySelectorAll('[data-open-at-failure]')) scrollToFailure(pre);
}
