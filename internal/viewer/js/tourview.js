// DOM: the tour card, the invitation and the outline. The card and the invitation are static
// elements of index.html that are shown and hidden, so there is never a second card. All text goes in
// with textContent, all looks come from classes. The order of events is in js/tourflow.js.
import { createTourFlow } from './tourflow.js';
import { shouldInvite, readAnswer, writeAnswer } from './tour.js';
import { prefersLessMotion, withoutTour } from './link.js';

let flow = null;
let outlined = []; // names of the parts the current step is about

const el = (id) => document.getElementById(id);
const getStorage = () => window.localStorage;

// The parts of the page a step can be about. A render replaces the verdict's children, so these are
// looked up again after every render (refresh), not kept.
const TARGETS = {
  band: () => el('band'),
  trace: () => el('trace'),
  detail: () => el('detail'),
  finding: () => document.querySelector('#verdict .finding'),
};

function lessMotion() {
  return prefersLessMotion(document.documentElement, typeof matchMedia === 'function' ? matchMedia : undefined);
}

function clearOutline() {
  for (const e of document.querySelectorAll('.tour-target')) e.classList.remove('tour-target');
}

function applyOutline(scroll) {
  clearOutline();
  let first = null;
  for (const name of outlined) {
    const target = TARGETS[name]?.() ?? null;
    if (target === null) continue;
    target.classList.add('tour-target');
    first ??= target;
  }
  if (scroll && first !== null) {
    const less = lessMotion();
    first.scrollIntoView({ block: 'nearest', behavior: less ? 'auto' : 'smooth' });
  }
}

/** Called after every render: the verdict band was rebuilt, so its outline is put back. */
export function refresh() {
  if (outlined.length > 0) applyOutline(false);
}

function show(view) {
  const card = el('tour-card');
  if (view === null) {
    card.hidden = true;
    outlined = [];
    clearOutline();
    document.documentElement.classList.remove('tour-open');
    return;
  }
  el('tour-counter').textContent = `${view.n} of ${view.total}`;
  const title = el('tour-title');
  title.textContent = view.title;
  el('tour-text').textContent = view.text;
  const list = el('tour-commands');
  list.replaceChildren();
  (view.commands ?? []).forEach((command, i) => {
    const li = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = command;
    li.append(code);
    const note = view.notes?.[i] ?? null;
    if (note !== null) {
      const span = document.createElement('span');
      span.className = 'tour-note';
      span.textContent = note;
      li.append(' ', span);
    }
    list.append(li);
  });
  list.hidden = view.commands === null;
  for (const [id, text] of [['tour-after', view.after ?? null], ['tour-aside', view.aside ?? null]]) {
    el(id).textContent = text ?? '';
    el(id).hidden = text === null;
  }
  el('tour-back').disabled = !view.canGoBack;
  el('tour-next').textContent = view.last ? 'Finish' : 'Next';
  card.hidden = false;
  document.documentElement.classList.add('tour-open');
  outlined = view.outline;
  applyOutline(true);
  title.focus({ preventScroll: true });
}

/** Takes `tour=1` out of the address so that a reload does not start the tour again. */
export function clearAddress() {
  const search = withoutTour(location.search);
  if (search !== location.search) history.replaceState(null, '', location.pathname + search + location.hash);
}

/**
 * `actions` is what the page does for the tour: loadPlan, ensureSample, selectStep, loadFinal
 * (see js/tourflow.js).
 */
export function mount(actions) {
  flow = createTourFlow({
    ...actions,
    show,
    announce: (text) => {
      el('announce').textContent = text;
    },
    // Looked up when needed: the picker builds the button after this module is mounted.
    focusButton: () => {
      const take = el('take-tour');
      if (take) take.focus();
    },
    remember: (answer) => writeAnswer(getStorage, answer),
    clearAddress,
  });
  el('tour-back').addEventListener('click', () => flow.back());
  el('tour-next').addEventListener('click', () => flow.next());
  el('tour-restart').addEventListener('click', () => flow.restart());
  el('tour-end').addEventListener('click', () => flow.end({ focus: true }));
  el('tour-invite-start').addEventListener('click', () => start());
  el('tour-invite-dismiss').addEventListener('click', () => {
    el('tour-invite').hidden = true;
    writeAnswer(getStorage, 'dismissed');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !flow.isActive()) return;
    event.preventDefault();
    flow.end({ focus: true });
  });
}

/** "Take the tour", the invitation's "Start the tour" and ?tour=1: from the first step. */
export function start() {
  el('tour-invite').hidden = true;
  return flow.start();
}

/** The visitor chose another sample or session, or opened an export: the tour ends, focus stays. */
export function endQuietly() {
  flow?.endQuietly();
}

/** Shows the invitation when `shouldInvite` says so. */
export function invite({ staticMode, samples, linkTour }) {
  el('tour-invite').hidden = !shouldInvite({ staticMode, samples, answer: readAnswer(getStorage), linkTour });
}
