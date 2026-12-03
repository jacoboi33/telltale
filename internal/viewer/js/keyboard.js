// One keydown listener. `actionFor` is pure over the event's fields and is unit-tested.

export const KEY_MAP = {
  ArrowRight: 'next', ArrowDown: 'next', j: 'next',
  ArrowLeft: 'prev', ArrowUp: 'prev', k: 'prev',
  Home: 'first', End: 'last', t: 'testRun', e: 'edit',
};

export const KEY_LEGEND = [
  { keys: 'ArrowRight, ArrowDown, j', action: 'Next' },
  { keys: 'ArrowLeft, ArrowUp, k', action: 'Previous' },
  { keys: 'Home', action: 'First' },
  { keys: 'End', action: 'Last' },
  { keys: 't', action: 'Next test run' },
  { keys: 'e', action: 'Next edit' },
];

/** The nav action for a key event, or null when the browser should handle it. */
export function actionFor(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const t = event.target;
  if (t) {
    if (t.closest?.('[role="slider"]')) return null;
    if (t.closest?.('[data-tour-card]')) return null;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return null;
    if (t.tagName !== 'SUMMARY' && t.closest?.('[data-raw-disclosure] *')) return null;
  }
  return Object.hasOwn(KEY_MAP, event.key) ? KEY_MAP[event.key] : null;
}

export function mount(onAction) {
  window.addEventListener('keydown', (event) => {
    const action = actionFor(event);
    if (action === null) return;
    event.preventDefault();
    onAction(action);
  });
}
