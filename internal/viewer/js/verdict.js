// Verdict block. `verdictModel`, `findingTarget`, `findingMarks` and `pageTitle` are pure
// (no DOM) and unit-tested; `mount` and `render` build the DOM with textContent only.
import { formatTimestamp, durationWords } from './format.js';
import { h } from './dom.js';
import { stepperModel, guardPlan } from './story.js';
import { testOutcome, isEditChange, isCommandChange, isChange } from './outcome.js';
import { nextStep, NEXT_TITLE } from './next.js';
import { isSameShown } from './sessions.js';

export const VERDICT_PHRASES = {
  VERIFIED: 'the heart is at rest',
  UNVERIFIED: 'the heart is still beating',
  NO_CHANGES: 'nothing was changed',
};

// One icon shape per label, drawn by `iconSvg`. Unknown labels get their own.
const ICONS = { VERIFIED: 'check', UNVERIFIED: 'pulse', NO_CHANGES: 'dash' };
const STAMP_WORDS = { VERIFIED: 'VERIFIED', UNVERIFIED: 'UNVERIFIED', NO_CHANGES: 'NO CHANGES' };
const SEVERITY_CLASSES = ['error', 'warning', 'note'];
const NOT_IN_EXPORT = 'event not in this session';
const HIDDEN_PROJECT = '$PROJECT';
const NOT_SANITIZED = 'This session is not sanitized and may contain paths and secrets';
const UNSANITIZED_HERE = 'Unsanitized session from this machine.';

/** How many evidence links a finding card shows before "+N more". */
export const EVIDENCE_LINKS_SHOWN = 5;

/** "3 warnings, 1 note" for the findings behind the collapsed line; null for none. */
export function collapsedSummary(findings) {
  const count = (severity) => findings.filter((f) => f.severity === severity).length;
  const parts = [];
  for (const [severity, word] of [['warning', 'warning'], ['note', 'note']]) {
    const n = count(severity);
    if (n > 0) parts.push(`${n} ${word}${n === 1 ? '' : 's'}`);
  }
  const other = findings.length - count('warning') - count('note');
  if (other > 0) parts.push(`${other} other`);
  return parts.length > 0 ? parts.join(', ') : null;
}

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

/**
 * The last change (an applied edit or a command change) and the last test run, when that
 * run passed and is not before the change:
 * `{ edit: { index, number }, test: { index, number }, same }`, else null. `same` is true
 * when one step is both the change and the passing test run.
 */
export function verifiedLine(session) {
  const steps = stepsOf(session);
  let edit = -1;
  let test = -1;
  steps.forEach((st, i) => {
    if (isChange(st)) edit = i;
    if (st.kind === 'test_run') test = i;
  });
  if (edit === -1 || test < edit || testOutcome(steps[test]) !== 'passed') return null;
  return {
    edit: { index: edit, number: steps[edit].stepNumber },
    test: { index: test, number: steps[test].stepNumber },
    same: edit === test,
  };
}

const lastSegment = (path) => (typeof path === 'string' ? path.split(/[/\\]/).filter((p) => p !== '').pop() ?? null : null);

/** Seven facts for the band, and an eighth, "guard: spoke N times", when the stop guard spoke. `value` is null when unavailable. */
export function factsModel(session) {
  const exp = session.export;
  const steps = stepsOf(session);
  const id = typeof exp.session.session_id === 'string' && exp.session.session_id !== '' ? exp.session.session_id : null;
  const cwd = typeof exp.session.cwd === 'string' && exp.session.cwd !== '' ? exp.session.cwd : null;
  const tests = steps.filter((st) => st.kind === 'test_run');
  const passed = tests.filter((st) => testOutcome(st) === 'passed').length;
  const failed = tests.filter((st) => testOutcome(st) === 'failed').length;
  const unknown = tests.length - passed - failed;
  const byTool = steps.filter(isEditChange).length;
  const byCommand = steps.filter(isCommandChange).length;
  const fact = (key, label, value, title = null, copy = null, hidden = false) => ({ key, label, value, title, copy, hidden });
  // A sanitized export replaces the project directory with this placeholder but keeps
  // session.project_name. The name comes from project_name, else from cwd; "hidden" is for
  // a hidden directory that gave no name.
  const projectHidden = cwd === HIDDEN_PROJECT;
  const given = typeof exp.session.project_name === 'string' && exp.session.project_name !== '' ? exp.session.project_name : null;
  const name = given ?? (projectHidden ? null : lastSegment(cwd));
  const project =
    name === null && projectHidden
      ? fact('project', 'project', 'hidden in this session file', null, null, true)
      : fact('project', 'project', name, projectHidden ? null : cwd);
  const times = exp.verdict?.guard?.times;
  const guard = Number.isInteger(times) && times > 0 ? [fact('guard', 'guard', `spoke ${times} ${times === 1 ? 'time' : 'times'}`)] : [];
  return [
    project,
    fact('session', 'session', id === null ? null : id.slice(0, 13), id, id),
    fact('started', 'started', formatTimestamp(exp.session.first_seen)),
    fact('duration', 'duration', durationWords(exp.session.first_seen, exp.session.last_seen)),
    fact('steps', 'steps', String(steps.length)),
    fact('tests', 'test runs', `${tests.length} (${passed} passed, ${failed} failed)${unknown > 0 ? `, ${unknown} unknown` : ''}`),
    fact('changes', 'changes', `${byTool + byCommand} (${byTool} by edit tool, ${byCommand} by command)`),
    ...guard,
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
  if (m.redactions !== null) footer.push(`Sanitized session: ${m.redactions} ${m.redactions === 1 ? 'redaction' : 'redactions'}.`);
  if (placement === 'footer') footer.push(UNSANITIZED_HERE);
  if (m.pairingsWarning) footer.push(m.pairingsWarning);
  return { warning: placement === 'top' ? NOT_SANITIZED : null, footer };
}

function evidenceEntry(session, seq) {
  const stepIndex = session.evidence.get(seq);
  if (stepIndex === undefined) return { seq, stepIndex: null, stepNumber: null, label: NOT_IN_EXPORT, missing: NOT_IN_EXPORT };
  const stepNumber = stepsOf(session)[stepIndex]?.stepNumber ?? stepIndex + 1;
  return { seq, stepIndex, stepNumber, label: `step ${stepNumber}`, missing: null };
}

/**
 * What a finding card shows as evidence: one entry per distinct step, in the order of the
 * cited seqs, and one entry for all the seqs that are in no step. A person reads step numbers.
 */
function evidenceLinks(session, seqs) {
  const seen = new Set();
  const links = [];
  for (const seq of seqs) {
    const { stepIndex, stepNumber, label, missing } = evidenceEntry(session, seq);
    if (seen.has(label)) continue;
    seen.add(label);
    links.push({ stepIndex, stepNumber, label, missing });
  }
  return links;
}

function caughtLine(steps, plan) {
  const [change, speaks, test] = plan.indexes.map((index) => ({ index, number: steps[index].stepNumber }));
  return {
    text: `No findings. The change (step ${change.number}) was caught: Tell-Tale spoke at step ${speaks.number}, and the tests passed at step ${test.number}.`,
    links: { guard: { change, speaks, test } },
  };
}

export function verdictModel(session, activeFindingIndex, { live = false } = {}) {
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
    evidence: evidenceOf(f).map((seq) => evidenceEntry(session, seq)),
    evidenceLinks: evidenceLinks(session, evidenceOf(f)),
  }));
  // The box that says how to get verified sits under the first error finding; with none, after the findings.
  const next = nextStep(session, { live });
  for (const f of findings) {
    f.next = next !== null && next.findingNumber === f.number ? next : null;
    f.evidenceShown = f.evidenceLinks.slice(0, EVIDENCE_LINKS_SHOWN);
    f.evidenceMore = f.evidenceLinks.length - f.evidenceShown.length;
  }
  // Errors (and a severity this viewer does not know) are cards. Warnings and notes sit behind one line.
  const isCard = (f) => f.severityClass === 'error' || f.severityClass === 'unknown';
  const behind = findings.filter((f) => !isCard(f));
  const verified = label === 'VERIFIED' ? verifiedLine(session) : null;
  // The guard spoke and the agent then ran the tests: the band tells that story.
  const plan = guardPlan(session);
  const caught = plan !== null && plan.answered && label === 'VERIFIED';
  const story = caught ? caughtLine(stepsOf(session), plan) : null;
  return {
    label,
    stampWord: stampWord(label),
    facts: factsModel(session),
    unsanitized: exp.sanitized === false,
    caught,
    noFindingsLine: findings.length > 0 ? null : story ?? {
      text: verified
        ? verified.same
          ? `No findings. The last change (step ${verified.edit.number}) also ran the tests, and they passed.`
          : `No findings. The last change (step ${verified.edit.number}) was followed by a passing test run (step ${verified.test.number}).`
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
    cards: findings.filter(isCard),
    unplacedNext: next !== null && next.findingNumber === null ? next : null,
    collapsed: behind.length === 0 ? null : { findings: behind, text: collapsedSummary(behind), forcedOpen: behind.some((f) => f.active) },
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
let handlers = { onEvidence: () => {}, onFinding: () => {}, onStoryStep: () => {}, onCopy: () => {}, onCopyPrompt: () => {} };

/** `extra` holds the `warning` and `footerNote` elements that `render` fills. */
export function mount(el, h, extra = {}) {
  root = el;
  handlers = { ...handlers, ...h };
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

// A page with no clipboard (or no navigator at all) has no Copy button; the text stays on the page to select.
function hasClipboard() {
  return typeof navigator !== 'undefined' && Boolean(navigator.clipboard);
}

function button(className, text, onClick) {
  const b = h('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function factNode(f) {
  const div = h('div', `fact fact--${f.key}`);
  div.append(h('dt', null, f.label));
  const dd = h('dd', f.value === null ? 'unavailable' : f.hidden ? 'hidden-value' : 'mono-inline', f.value === null ? 'unavailable' : f.value);
  if (f.title !== null) dd.title = f.title;
  if (f.copy !== null && hasClipboard()) {
    const b = button('copy-id', 'Copy', () => handlers.onCopy(f.copy, { button: b, target: dd.firstChild }));
    dd.append(' ', b);
  }
  div.append(dd);
  return div;
}

function evidenceNode(findingNumber, ev) {
  if (ev.stepIndex === null) return h('span', 'evidence-missing', ev.missing);
  return button('evidence-link', ev.label, () => handlers.onEvidence(findingNumber, ev.stepIndex));
}

// What the person opened on this page: the collapsed group, long evidence lists and clamped text.
// It is dropped when another session is shown.
const opened = { session: null, others: false, evidence: new Set(), clamps: new Set() };
let lastCall = null;

function rerender() {
  if (lastCall) render(...lastCall);
}

// Text clamped to some lines, with a "more" toggle that is shown only when the text is cut.
function clamped(tag, className, text, key) {
  const wrap = h('div', 'clamp-wrap');
  const p = h(tag, `${className} clamp${opened.clamps.has(key) ? ' clamp--open' : ''}`, text);
  const toggle = h('button', 'clamp-toggle', opened.clamps.has(key) ? 'less' : 'more');
  toggle.type = 'button';
  toggle.hidden = !opened.clamps.has(key);
  toggle.setAttribute('aria-expanded', opened.clamps.has(key) ? 'true' : 'false');
  toggle.addEventListener('click', () => {
    if (!opened.clamps.delete(key)) opened.clamps.add(key);
    rerender();
  });
  wrap.append(p, toggle);
  return wrap;
}

// After the band is in the page: a toggle appears for text that does not fit its clamp.
function showClampToggles(container) {
  for (const wrap of container.querySelectorAll('.clamp-wrap')) {
    const p = wrap.querySelector('.clamp');
    const toggle = wrap.querySelector('.clamp-toggle');
    if (!p.classList.contains('clamp--open')) toggle.hidden = p.scrollHeight <= p.clientHeight + 1;
  }
}

/** The "To get this verified" box: the sentence, the prompt as text, the failed run's label when there is one, Copy prompt, and what Tell-Tale does not do. */
export function nextStepNode(next) {
  const box = h('div', 'next-step');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', NEXT_TITLE);
  const p = h('p', 'next-prompt mono-inline', next.prompt);
  box.append(h('strong', 'next-title', NEXT_TITLE), h('p', 'next-missing', next.missing), p);
  // A recorded label is shown beside the prompt, never inside the text that is copied.
  if (typeof next.stepLabel === 'string' && next.stepLabel !== '') box.append(h('p', 'next-cited mono-inline', `Failed run: ${next.stepLabel}`));
  if (hasClipboard()) {
    const b = button('next-copy', 'Copy prompt', () => handlers.onCopyPrompt(next.prompt, { button: b, target: p }));
    box.append(b);
  }
  box.append(h('p', 'next-note', next.note));
  return box;
}

function findingItem(f) {
  const li = h('li', `finding finding--${f.severityClass}${f.active ? ' finding--active' : ''}`);
  li.dataset.finding = String(f.number);
  const head = h('div', 'finding-head');
  head.append(
    h('strong', null, `Finding ${f.number}`),
    h('span', 'finding-rule mono-inline', f.ruleId ?? 'unavailable'),
    h('span', `chip chip--severity chip--${f.severityClass}`, f.severity ?? 'unavailable'),
  );
  const actions = h('span', 'finding-actions');
  const open = button('finding-open', 'Show the evidence', () => handlers.onFinding(f.number));
  open.setAttribute('aria-pressed', f.active ? 'true' : 'false');
  actions.append(open);
  if (f.active) actions.append(button('finding-clear', 'Clear finding', () => handlers.onFinding(null)));
  head.append(actions);
  li.append(head, clamped('p', 'finding-explanation', f.explanation ?? 'unavailable', `f${f.number}`));
  if (f.evidenceLinks.length > 0) {
    const all = opened.evidence.has(f.number);
    const links = all ? f.evidenceLinks : f.evidenceShown;
    const ev = h('p', 'finding-evidence', 'Evidence: ');
    links.forEach((e, i) => {
      if (i > 0) ev.append(', ');
      ev.append(evidenceNode(f.number, e));
    });
    if (!all && f.evidenceMore > 0) {
      ev.append(' ', button('evidence-more', `+${f.evidenceMore} more`, () => {
        opened.evidence.add(f.number);
        rerender();
      }));
    }
    li.append(ev);
  }
  if (f.next) li.append(nextStepNode(f.next));
  return li;
}

function othersNode(m) {
  const wrap = h('div', 'others');
  const show = opened.others || m.collapsed.forcedOpen;
  const toggle = button('others-toggle', `${m.collapsed.text} · ${show ? 'Hide' : 'Show'}`, () => {
    opened.others = !show;
    rerender();
  });
  toggle.setAttribute('aria-expanded', show ? 'true' : 'false');
  wrap.append(toggle);
  if (show) {
    const ol = h('ol', 'findings');
    m.collapsed.findings.forEach((f) => ol.append(findingItem(f)));
    wrap.append(ol);
  }
  return wrap;
}

export function noFindingsNode(line) {
  const p = h('p', 'no-findings');
  if (line.links === null) {
    p.textContent = line.text;
    return p;
  }
  if (line.links.guard) {
    const { change, speaks, test } = line.links.guard;
    p.append(
      'No findings. The change (',
      button('step-link', `step ${change.number}`, () => handlers.onStoryStep(change.index)),
      ') was caught: Tell-Tale spoke at ',
      button('step-link', `step ${speaks.number}`, () => handlers.onStoryStep(speaks.index)),
      ', and the tests passed at ',
      button('step-link', `step ${test.number}`, () => handlers.onStoryStep(test.index)),
      '.',
    );
    return p;
  }
  const { edit, test } = line.links;
  if (line.links.same) {
    p.append(
      'No findings. The last change (',
      button('step-link', `step ${edit.number}`, () => handlers.onStoryStep(edit.index)),
      ') also ran the tests, and they passed.',
    );
    return p;
  }
  p.append(
    'No findings. The last change (',
    button('step-link', `step ${edit.number}`, () => handlers.onStoryStep(edit.index)),
    ') was followed by a passing test run (',
    button('step-link', `step ${test.number}`, () => handlers.onStoryStep(test.index)),
    ').',
  );
  return p;
}

function stepperNode(parts) {
  const ol = h('ol', 'story-stepper');
  ol.setAttribute('aria-label', 'The story');
  for (const part of parts) {
    const b = button('stepper-part', part.label, () => handlers.onStoryStep(part.index));
    if (part.current) b.setAttribute('aria-current', 'step');
    const li = h('li');
    li.append(b);
    ol.append(li);
  }
  return ol;
}

export function render(state, { hostname = '' } = {}) {
  lastCall = [state, { hostname }];
  const session = state.sessions[state.activeSessionIndex];
  renderNotices(session, hostname);
  if (!session) {
    root.replaceChildren();
    return;
  }
  // What the person opened stays while the page follows the same session; another session starts closed.
  if (!isSameShown(opened.session, session)) Object.assign(opened, { session, others: false, evidence: new Set(), clamps: new Set() });
  opened.session = session;
  const m = verdictModel(session, state.activeFindingIndex, { live: state.live === true });
  const selection = state.selection ?? null;
  const main = h('div', 'band-main');

  const stamp = h('div', `stamp stamp--${m.known ? m.label.toLowerCase() : 'unknown'}`);
  stamp.append(iconSvg(m.icon), h('strong', 'stamp-word', m.stampWord));
  main.append(stamp);
  if (m.caught) main.append(h('p', 'caught-badge', 'caught at the door'));
  if (m.phrase) main.append(h('p', 'verdict-phrase', m.phrase));
  if (m.summary !== null) main.append(clamped('p', 'verdict-summary', m.summary, 'summary'));
  if (m.unknownNote) main.append(h('p', 'note', m.unknownNote));

  const parts = stepperModel(session, selection);
  if (parts) main.append(stepperNode(parts));

  if (m.noFindingsLine) {
    main.append(noFindingsNode(m.label === 'VERIFIED' ? m.noFindingsLine : { ...m.noFindingsLine, links: null }));
  } else {
    if (m.cards.length > 0) {
      const ol = h('ol', 'findings');
      m.cards.forEach((f) => ol.append(findingItem(f)));
      main.append(ol);
    }
    if (m.collapsed) main.append(othersNode(m));
    if (m.unplacedNext) main.append(nextStepNode(m.unplacedNext));
  }

  const dl = h('dl', 'facts');
  m.facts.forEach((f) => dl.append(factNode(f)));

  const focused = root.contains(document.activeElement) ? document.activeElement.closest('[data-finding]')?.dataset.finding : undefined;
  root.replaceChildren(main, dl);
  showClampToggles(root);
  if (focused !== undefined) root.querySelector(`[data-finding="${CSS.escape(focused)}"] .finding-open`)?.focus({ preventScroll: true });
}
