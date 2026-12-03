// Pure: the parts of the page address the viewer reads and writes. No DOM, no I/O.
// `?sample=NAME` opens a bundled sample, `#step=N` selects a step, `?motion=off` stops animation,
// `?tour=1` starts the guided tour.

const STEP_HASH = /^#step=([1-9][0-9]*)$/;
const SAMPLE_SUFFIX = '.export.json';

/** @returns {{ sample: string|null, step: number|null, motionOff: boolean, tour: boolean }} */
export function parseLink(search, hash) {
  const params = new URLSearchParams(search);
  const sample = params.get('sample');
  const m = STEP_HASH.exec(hash ?? '');
  return {
    sample: sample ? sample : null,
    step: m ? Number(m[1]) : null,
    motionOff: params.get('motion') === 'off',
    tour: params.get('tour') === '1',
  };
}

/** The query without the tour request (`tour=1`), other parameters kept in order; '' when none is left. */
export function withoutTour(search) {
  const params = new URLSearchParams(search);
  if (params.get('tour') !== '1') return search;
  params.delete('tour');
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Index of the entry whose file is NAME.export.json; 0 for any other name; null for no entries. */
export function sampleIndex(entries, name) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  if (typeof name !== 'string' || name === '') return 0;
  const i = entries.findIndex((e) => e.file === `${name}${SAMPLE_SUFFIX}`);
  return i === -1 ? 0 : i;
}

/** Index of the step numbered n, or null. */
export function stepIndex(steps, n) {
  if (!Number.isInteger(n)) return null;
  const i = steps.findIndex((s) => s.stepNumber === n);
  return i === -1 ? null : i;
}

/** The sample name of a bundled sample's file name, or null for any other file. */
export function sampleName(fileName) {
  return typeof fileName === 'string' && fileName.endsWith(SAMPLE_SUFFIX) && fileName.length > SAMPLE_SUFFIX.length
    ? fileName.slice(0, -SAMPLE_SUFFIX.length)
    : null;
}

/** The query and hash to show: other parameters are kept. */
export function viewLink(search, { sample, step }) {
  const params = new URLSearchParams(search);
  if (sample) params.set('sample', sample);
  else params.delete('sample');
  const query = params.toString();
  return `${query ? `?${query}` : ''}${step ? `#step=${step}` : ''}`;
}

/**
 * The address to show for a view, or null when the address already shows it (so nothing is written
 * and the history is not touched). `search` and `hash` are the current ones; the result is the new
 * search and hash together.
 */
export function linkUpdate(search, hash, view) {
  const next = viewLink(search, view);
  return next === `${search}${hash}` ? null : next;
}

/** True when `?motion=off` marked <html> with data-motion="off", or the visitor prefers reduced motion. */
export function prefersLessMotion(root, matchMediaFn) {
  if (root?.getAttribute?.('data-motion') === 'off') return true;
  return typeof matchMediaFn === 'function' && matchMediaFn('(prefers-reduced-motion: reduce)').matches;
}
