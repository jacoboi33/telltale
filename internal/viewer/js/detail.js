// Detail panel. `detailModel` is pure (no DOM) and unit-tested; `mount` and `render`
// build the DOM, putting every recorded value in with textContent.
import { field } from './steps.js';
import { parseDiff } from './diff.js';
import { formatTimestamp, truncateText } from './format.js';
import { nextEditLink, nextRerunLink } from './story.js';

export const UNAVAILABLE = 'unavailable';
const CACHE_LABEL = "from Go's test cache";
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

function json(v) {
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
}

function endpoint(e) {
  return { seq: e.seq, arrivedAt: formatTimestamp(e.arrived_at) };
}

export function detailModel(step, events) {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const names = FIELDS[step.kind] ?? [];
  const fields = names.filter((n) => n !== 'diff').map((n) => fieldEntry(step, n));

  let diff = null;
  if (names.includes('diff')) {
    const d = field(step, 'diff');
    diff = d === null ? { kind: 'unavailable' } : { kind: 'rows', rows: parseDiff(d).map((r) => ({ ...r, symbol: SYMBOLS[r.type] })) };
  }

  const notes = [];
  if (step.unpaired === 'pre') notes.push('no result recorded');
  if (step.unpaired === 'post') notes.push('no start recorded');

  const listing = (seqs) =>
    seqs.map((seq) => ({ seq, arrivedAt: formatTimestamp(bySeq.get(seq)?.arrived_at) }));
  const own = [step.pre, step.post, step.event].filter(Boolean);

  return {
    kind: step.kind,
    stepNumber: step.stepNumber,
    fields,
    diff,
    cached: field(step, 'is_cached') === true ? CACHE_LABEL : null,
    notes,
    seqs: step.seqs,
    first: endpoint(bySeq.get(step.seqs[0]) ?? { seq: step.seqs[0], arrived_at: null }),
    last: endpoint(bySeq.get(step.seqs.at(-1)) ?? { seq: step.seqs.at(-1), arrived_at: null }),
    permissions: listing(step.permissions),
    unmatchedPermissions: listing(step.unmatchedPermissions),
    raw: own.map((e) => ({ seq: e.seq, hookEventName: e.hook_event_name, payload: json(e.payload), toolInput: json(e.tool_input) })),
  };
}

let root = null;
let handlers = { onSelect: () => {} };

export function mount(el, h) {
  root = el;
  if (h) handlers = h;
}

function h(tag, className, content) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (content !== undefined) e.textContent = content;
  return e;
}

function valueOrUnavailable(value, cls) {
  if (value === null) return h('span', 'unavailable', UNAVAILABLE);
  return h('pre', cls, value);
}

function responseBlock(f) {
  if (f.value === null) return valueOrUnavailable(null);
  const wrap = h('div', 'response');
  const pre = h('pre', 'mono', f.shown);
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

function diffBlock(diff) {
  if (diff.kind === 'unavailable') return valueOrUnavailable(null);
  const pre = h('pre', 'mono diff');
  for (const r of diff.rows) {
    const row = h('div', `diff-row diff-row--${r.type}`);
    const sym = h('span', 'diff-symbol', r.symbol);
    sym.setAttribute('aria-hidden', 'true');
    const label = r.type === 'remove' ? 'removed: ' : r.type === 'add' ? 'added: ' : '';
    row.append(sym, h('span', 'visually-hidden', label), h('span', 'diff-text', r.text));
    pre.append(row);
  }
  return pre;
}

function seqLine(label, p) {
  return h('li', null, `${label} seq ${p.seq}, arrived_at ${p.arrivedAt ?? UNAVAILABLE}`);
}

function rawBlock(raw) {
  const d = h('details', 'raw');
  d.setAttribute('data-raw-disclosure', '');
  d.append(h('summary', null, 'Raw payload and tool_input'));
  for (const r of raw) {
    d.append(h('h4', null, `${r.hookEventName} (seq ${r.seq})`));
    d.append(h('p', null, 'payload'), valueOrUnavailable(r.payload, 'mono'));
    d.append(h('p', null, 'tool_input'), valueOrUnavailable(r.toolInput, 'mono'));
  }
  return d;
}

export function render(state) {
  const session = state.sessions[state.activeSessionIndex];
  const step = session && state.selection !== null ? session.steps[state.selection] : null;
  if (!step) {
    root.replaceChildren();
    return;
  }
  const m = detailModel(step, session.export.events);
  const frag = document.createDocumentFragment();
  frag.append(h('h2', null, `Step ${m.stepNumber}: ${m.kind}`));
  if (m.cached) frag.append(h('p', 'cached', m.cached));
  for (const n of m.notes) frag.append(h('p', 'note', n));

  const dl = h('dl');
  for (const f of m.fields) {
    dl.append(h('dt', null, f.label), h('dd', null));
    dl.lastChild.append(f.label === 'tool_response' ? responseBlock(f) : valueOrUnavailable(f.value, f.label === 'exit_code' || f.label === 'applied' ? null : 'mono'));
  }
  if (m.diff) {
    dl.append(h('dt', null, 'diff'), h('dd', null));
    dl.lastChild.append(diffBlock(m.diff));
  }
  const when = (p) => `seq ${p.seq}, arrived_at ${p.arrivedAt ?? UNAVAILABLE}`;
  dl.append(h('dt', null, 'Step_Seqs'), h('dd', null, m.seqs.join(', ')));
  dl.append(h('dt', null, 'first event'), h('dd', null, when(m.first)));
  dl.append(h('dt', null, 'last event'), h('dd', null, when(m.last)));
  frag.append(dl);

  const links = [['Next: the edit', nextEditLink(session.steps, state.selection)], ['Next: the rerun', nextRerunLink(session.steps, state.selection)]];
  for (const [label, index] of links) {
    if (index === null) continue;
    const b = h('button', 'story-next', label);
    b.type = 'button';
    b.addEventListener('click', () => handlers.onSelect(index));
    frag.append(b);
  }

  for (const [title, list] of [['permission requests', m.permissions], ['unmatched permission request', m.unmatchedPermissions]]) {
    if (list.length === 0) continue;
    const ul = h('ul');
    list.forEach((p) => ul.append(seqLine(title, p)));
    frag.append(ul);
  }
  frag.append(rawBlock(m.raw));
  root.replaceChildren(frag);
}
