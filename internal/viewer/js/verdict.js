// Verdict block. `verdictModel`, `findingTarget`, `findingMarks` and `pageTitle` are pure
// (no DOM) and unit-tested; `mount` and `render` build the DOM with textContent only.
import { formatTimestamp } from './format.js';
import { storyStart } from './story.js';

export const VERDICT_PHRASES = {
  VERIFIED: 'the heart is at rest',
  UNVERIFIED: 'the heart is still beating',
  NO_CHANGES: 'No file was changed',
};

// One icon shape per label, drawn by `iconSvg`. Unknown labels get their own.
const ICONS = { VERIFIED: 'check', UNVERIFIED: 'pulse', NO_CHANGES: 'dash' };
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
    evidence: evidenceOf(f).map((seq) => {
      const stepIndex = session.evidence.get(seq);
      return stepIndex === undefined
        ? { seq, stepIndex: null, missing: NOT_IN_EXPORT }
        : { seq, stepIndex, missing: null };
    }),
  }));
  return {
    label,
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
let handlers = { onEvidence: () => {}, onFinding: () => {}, onStory: () => {} };

export function mount(el, h) {
  root = el;
  handlers = h;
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

export function render(state) {
  const session = state.sessions[state.activeSessionIndex];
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
  if (m.redactions !== null) row(dl, 'redactions', m.redactions);
  frag.append(dl);
  if (m.sanitizedNote) frag.append(h('p', 'note sanitize-note', m.sanitizedNote));
  if (m.pairingsWarning) frag.append(h('p', 'note pairings-warning', m.pairingsWarning));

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
