// Verdict block. `verdictModel`, `findingTarget`, `findingMarks` and `pageTitle` are pure
// (no DOM) and unit-tested; `mount` and `render` build the DOM with textContent only.
import { formatTimestamp, durationWords } from './format.js';
import { field } from './steps.js';
import { storyStart } from './story.js';

export const VERDICT_PHRASES = {
  VERIFIED: 'the heart is at rest',
  UNVERIFIED: 'the heart is still beating',
  NO_CHANGES: 'nothing was changed',
};

// One icon shape per label, drawn by `iconSvg`. Unknown labels get their own.
const ICONS = { VERIFIED: 'check', UNVERIFIED: 'pulse', NO_CHANGES: 'dash' };
const STAMP_WORDS = { VERIFIED: 'VERIFIED', UNVERIFIED: 'UNVERIFIED', NO_CHANGES: 'NO CHANGES' };
const SEVERITY_CLASSES = ['error', 'warning', 'note'];
const NOT_IN_EXPORT = 'event not in this export';
const NOT_SANITIZED = 'This export is not sanitized and may contain paths and secrets';

const owns = (hasOwn, key) => Object.prototype.hasOwnProperty.call(hasOwn, key);

export function pageTitle(session) {
  if (!session) return 'Tell-Tale heartbeat viewer';
  return `${session.export.verdict.verdict}: Tell-Tale heartbeat viewer`;
}

function findingsOf(session) {
  const list = session?.export?.verdict?.findings;
  return Array.isArray(list) ? list : [];
}

function evidenceOf(finding) {
  return Array.isArray(finding?.evidence) ? finding.evidence : [];
}

/**
 * Step index to select for finding `index` (0-based): the earliest step that holds
 * any of its evidence seqs. Null when there is none.
 */
export function findingTarget(session, index) {
  if (index === null || index === undefined) return null;
  const finding = findingsOf(session)[index];
  if (!finding) return null;
  let best = null;
  for (const seq of evidenceOf(finding)) {
    const i = session.evidence.get(seq);
    if (i !== undefined && (best === null || i < best)) best = i;
  }
  return best;
}

/** Map of step index -> "finding N" for the active finding's evidence steps. */
export function findingMarks(session, index) {
  const marks = new Map();
  if (!session || index === null || index === undefined) return marks;
  const finding = findingsOf(session)[index];
  if (!finding) return marks;
  for (const seq of evidenceOf(finding)) {
    const i = session.evidence.get(seq);
    if (i !== undefined) marks.set(i, `finding ${index + 1}`);
  }
  return marks;
}

/** The word on the Stamp: `NO CHANGES` for NO_CHANGES, the received text for an unknown label. */
export function stampWord(label) {
  return owns(STAMP_WORDS, label) ? STAMP_WORDS[label] : label;
}

const stepsOf = (session) => (Array.isArray(session?.steps) ? session.steps : []);
const exitOf = (step) => field(step, 'exit_code');
const isApplied = (step) => step.kind === 'edit' && field(step, 'applied') === true;

/**
 * Last applied edit followed by the last test run when that run passed:
 * `{ edit: { index, number }, test: { index, number } }`, else null.
 */
export function verifiedLine(session) {
  const steps = stepsOf(session);
  let edit = -1;
  let test = -1;
  steps.forEach((st, i) => {
    if (isApplied(st)) edit = i;
    if (st.kind === 'test_run') test = i;
  });
  if (edit === -1 || test <= edit || exitOf(steps[test]) !== 0) return null;
  return {
    edit: { index: edit, number: steps[edit].stepNumber },
    test: { index: test, number: steps[test].stepNumber },
  };
}

const lastSegment = (path) => (typeof path === 'string' ? path.split(/[/\\]/).filter((p) => p !== '').pop() ?? null : null);

/** Seven facts for the band. `value` is null when unavailable. */
export function factsModel(session) {
  const exp = session.export;
  const steps = stepsOf(session);
  const id = typeof exp.session.session_id === 'string' && exp.session.session_id !== '' ? exp.session.session_id : null;
  const cwd = typeof exp.session.cwd === 'string' && exp.session.cwd !== '' ? exp.session.cwd : null;
  const tests = steps.filter((st) => st.kind === 'test_run');
  const passed = tests.filter((st) => exitOf(st) === 0).length;
  const failed = tests.filter((st) => exitOf(st) !== null && exitOf(st) !== 0).length;
  const unknown = tests.length - passed - failed;
  const edits = steps.filter((st) => st.kind === 'edit');
  const applied = edits.filter((st) => field(st, 'applied') === true).length;
  const cancelled = edits.filter((st) => field(st, 'applied') === false).length;
  const fact = (key, label, value, title = null, copy = null) => ({ key, label, value, title, copy });
  return [
    fact('project', 'project', lastSegment(cwd), cwd),
    fact('session', 'session', id === null ? null : id.slice(0, 13), id, id),
    fact('started', 'started', formatTimestamp(exp.session.first_seen)),
    fact('duration', 'duration', durationWords(exp.session.first_seen, exp.session.last_seen)),
    fact('steps', 'steps', String(steps.length)),
    fact('tests', 'test runs', `${tests.length} (${passed} passed, ${failed} failed)${unknown > 0 ? `, ${unknown} unknown` : ''}`),
    fact('edits', 'edits', `${edits.length} (${applied} applied, ${cancelled} cancelled)`),
  ];
}

/**
 * Map of step index -> [{ number, active }] in finding order. Steps holding evidence of an
 * `error` finding or of the active finding are flagged; `active` marks the active finding.
 */
export function flagsFor(session, activeFindingIndex) {
  const flags = new Map();
  if (!session) return flags;
  findingsOf(session).forEach((f, i) => {
    const active = activeFindingIndex === i;
    if (f?.severity !== 'error' && !active) return;
    const seen = new Set();
    for (const seq of evidenceOf(f)) {
      const at = session.evidence.get(seq);
      if (at === undefined || seen.has(at)) continue;
      seen.add(at);
      if (!flags.has(at)) flags.set(at, []);
      flags.get(at).push({ number: i + 1, active });
    }
  });
  return flags;
}

/** True for the hosts that mean this machine. */
export function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** Where the "not sanitized" notice goes: `top` bar, `footer` note or `none`. */
export function unsanitizedPlacement(unsanitized, hostname) {
  if (!unsanitized) return 'none';
  return isLocalHost(hostname) ? 'footer' : 'top';
}

/**
 * Notices outside the band: `warning` for the top bar, `footer` for the footer note.
 * Redactions count, the unsanitized notice on localhost, and the ignored pairings.
 */
export function noticesModel(session, hostname) {
  if (!session) return { warning: null, footer: [] };
  const m = verdictModel(session, null);
  const placement = unsanitizedPlacement(m.unsanitized, hostname);
  const footer = [];
  if (m.redactions !== null) footer.push(`${m.redactions} ${m.redactions === 1 ? 'redaction' : 'redactions'}`);
  if (placement === 'footer') footer.push(NOT_SANITIZED);
  if (m.pairingsWarning) footer.push(m.pairingsWarning);
  return { warning: placement === 'top' ? NOT_SANITIZED : null, footer };
}

export function verdictModel(session, activeFindingIndex) {
  const exp = session.export;
  const label = exp.verdict.verdict;
  const known = owns(VERDICT_PHRASES, label);
  const findings = findingsOf(session).map((f, i) => ({
    number: i + 1,
    ruleId: f.rule_id,
    severity: f.severity,
    explanation: f.explanation,
    active: activeFindingIndex === i,
    severityClass: SEVERITY_CLASSES.includes(f.severity) ? f.severity : 'unknown',
    evidence: evidenceOf(f).map((seq) => {
      const stepIndex = session.evidence.get(seq);
      return stepIndex === undefined
        ? { seq, stepIndex: null, missing: NOT_IN_EXPORT }
        : { seq, stepIndex, missing: null };
    }),
  }));
  const verified = label === 'VERIFIED' ? verifiedLine(session) : null;
  return {
    label,
    stampWord: stampWord(label),
    facts: factsModel(session),
    unsanitized: exp.sanitized === false,
    noFindingsLine: findings.length > 0 ? null : {
      text: verified
        ? `No findings. The last change (step ${verified.edit.number}) was followed by a passing test run (step ${verified.test.number}).`
        : 'No findings.',
      links: verified,
    },
    known,
    phrase: known ? VERDICT_PHRASES[label] : null,
    icon: known ? ICONS[label] : 'unknown',
    unknownNote: known ? null : 'unknown verdict label',
    summary: exp.verdict.summary ?? null,
    sessionId: exp.session.session_id ?? null,
    project: exp.session.cwd ?? null,
    firstSeen: formatTimestamp(exp.session.first_seen),
    lastSeen: formatTimestamp(exp.session.last_seen),
    sanitizedNote: exp.sanitized === false ? NOT_SANITIZED : null,
    redactions: exp.sanitized === true ? (exp.redactions ?? 0) : null,
    pairingsWarning: session.ignoredPairings > 0 ? `${session.ignoredPairings} pairing(s) ignored` : null,
    findings,
    noFindings: findings.length === 0 ? 'No findings' : null,
  };
}

const SVG = 'http://www.w3.org/2000/svg';
const ICON_PATHS = {
  check: 'M3,12 L9,18 L21,5',
  pulse: 'M2,12 L7,12 L10,4 L14,20 L17,12 L22,12',
  dash: 'M5,12 L19,12',
  unknown: 'M9,9 Q9,5 12,5 Q15,5 15,8 Q15,10 12,12 L12,14 M12,18 L12,19',
};

function iconSvg(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', `verdict-icon verdict-icon--${name}`);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '28');
  svg.setAttribute('height', '28');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', ICON_PATHS[name]);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '3');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return svg;
}

let root = null;
let notices = { warning: null, footerNote: null };
let handlers = { onEvidence: () => {}, onFinding: () => {}, onStory: () => {} };

/** `extra` holds the `warning` and `footerNote` elements that `render` fills. */
export function mount(el, h, extra = {}) {
  root = el;
  handlers = h;
  notices = { warning: extra.warning ?? null, footerNote: extra.footerNote ?? null };
}

function renderNotices(session, hostname) {
  const n = noticesModel(session, hostname);
  if (notices.warning) {
    notices.warning.textContent = n.warning ?? '';
    notices.warning.hidden = n.warning === null;
  }
  if (notices.footerNote) notices.footerNote.textContent = n.footer.join(' · ');
}

function h(tag, className, content) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (content !== undefined) e.textContent = content;
  return e;
}

function row(dl, term, value) {
  dl.append(h('dt', null, term));
  const dd = h('dd', value === null ? 'unavailable' : 'mono-inline', value === null ? 'unavailable' : String(value));
  dl.append(dd);
}

function evidenceNode(findingNumber, ev) {
  if (ev.stepIndex === null) {
    return h('span', 'evidence-missing', `seq ${ev.seq}: ${ev.missing}`);
  }
  const b = h('button', 'evidence-link', `seq ${ev.seq}`);
  b.type = 'button';
  b.addEventListener('click', () => handlers.onEvidence(findingNumber, ev.stepIndex));
  return b;
}

function findingItem(f) {
  const li = h('li', `finding${f.active ? ' finding--active' : ''}`);
  li.dataset.finding = String(f.number);
  const head = h('div', 'finding-head');
  const open = h('button', 'finding-open', `Finding ${f.number}`);
  open.type = 'button';
  open.setAttribute('aria-pressed', f.active ? 'true' : 'false');
  open.addEventListener('click', () => handlers.onFinding(f.number));
  head.append(open, h('span', 'finding-rule mono-inline', f.ruleId ?? 'unavailable'), h('span', 'finding-severity', f.severity ?? 'unavailable'));
  li.append(head, h('p', 'finding-explanation', f.explanation ?? 'unavailable'));
  if (f.evidence.length > 0) {
    const ev = h('p', 'finding-evidence', 'Evidence: ');
    f.evidence.forEach((e, i) => {
      if (i > 0) ev.append(', ');
      ev.append(evidenceNode(f.number, e));
    });
    li.append(ev);
  }
  return li;
}

export function render(state, { hostname = '' } = {}) {
  const session = state.sessions[state.activeSessionIndex];
  renderNotices(session, hostname);
  if (!session) {
    root.replaceChildren();
    return;
  }
  const m = verdictModel(session, state.activeFindingIndex);
  const frag = document.createDocumentFragment();

  const head = h('div', `verdict-head verdict-head--${m.known ? m.label.toLowerCase() : 'unknown'}`);
  head.append(iconSvg(m.icon), h('strong', 'verdict-label', m.label));
  if (m.phrase) head.append(h('span', 'verdict-phrase', m.phrase));
  frag.append(head);
  if (m.unknownNote) frag.append(h('p', 'note', m.unknownNote));
  if (m.summary !== null) frag.append(h('p', 'verdict-summary', m.summary));

  const dl = h('dl', 'session-details');
  row(dl, 'session id', m.sessionId);
  row(dl, 'project', m.project);
  row(dl, 'first seen', m.firstSeen);
  row(dl, 'last seen', m.lastSeen);
  frag.append(dl);

  const story = storyStart(session);
  if (story) {
    const b = h('button', 'story-start', 'Follow the story');
    b.type = 'button';
    b.addEventListener('click', () => handlers.onStory(story));
    frag.append(b);
  }

  if (m.noFindings) {
    frag.append(h('p', 'no-findings', m.noFindings));
  } else {
    const ol = h('ol', 'findings');
    m.findings.forEach((f) => ol.append(findingItem(f)));
    frag.append(ol);
    if (state.activeFindingIndex !== null) {
      const clear = h('button', null, 'Clear finding');
      clear.type = 'button';
      clear.addEventListener('click', () => handlers.onFinding(null));
      frag.append(clear);
    }
  }
  const focused = root.contains(document.activeElement) ? document.activeElement.closest('[data-finding]')?.dataset.finding : undefined;
  root.replaceChildren(frag);
  if (focused !== undefined) root.querySelector(`[data-finding="${CSS.escape(focused)}"] .finding-open`)?.focus({ preventScroll: true });
}
