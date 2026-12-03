// Pure step navigation. Every function takes the steps array and the current
// selection (an index or null) and returns the index to select, or null when the
// move has nowhere to go. A null result is what disables the matching control.

export const CONTROLS = [
  { action: 'first', label: 'First' },
  { action: 'prev', label: 'Previous' },
  { action: 'next', label: 'Next' },
  { action: 'last', label: 'Last' },
  { action: 'testRun', label: 'Next test run' },
  { action: 'edit', label: 'Next edit' },
];

function nextOfKind(steps, selection, kind) {
  for (let i = (selection ?? -1) + 1; i < steps.length; i++) {
    if (steps[i].kind === kind) return i;
  }
  return null;
}

export function target(action, steps, selection) {
  const last = steps.length - 1;
  switch (action) {
    case 'first':
      return last >= 0 ? 0 : null;
    case 'last':
      return last >= 0 ? last : null;
    case 'prev':
      return selection !== null && selection > 0 ? selection - 1 : null;
    case 'next': {
      const i = selection === null ? 0 : selection + 1;
      return i <= last ? i : null;
    }
    case 'testRun':
      return nextOfKind(steps, selection, 'test_run');
    case 'edit':
      return nextOfKind(steps, selection, 'edit');
    default:
      return null;
  }
}

/** The six controls with a `disabled` flag, for the current selection. */
export function controls(steps, selection) {
  return CONTROLS.map((c) => ({ ...c, disabled: target(c.action, steps, selection) === null }));
}
