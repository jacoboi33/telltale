// Shared test helpers: the bundled sample, the hand-written fixtures and a session builder.
// The sample is a byte copy of a Go fixture made before the recorder wrote `test_outcome`,
// `changed_files` and `counts_as_change`. `withOutcomes` adds those members the way the
// recorder now writes them for the sample's events, so tests that check pass or fail by
// exit code keep their meaning.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldSteps, evidenceIndex } from '../js/steps.js';

const read = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'));

export function withOutcomes(exp) {
  return {
    ...exp,
    events: exp.events.map((e) => ({
      ...e,
      test_outcome: e.is_test_run && e.hook_event_name === 'PostToolUse' && e.exit_code !== null && e.exit_code !== undefined ? (e.exit_code === 0 ? 'passed' : 'failed') : null,
      changed_files: null,
      counts_as_change: false,
    })),
  };
}

/** A recording from before the recorder members existed (counts_as_change, test_outcome, changed_files). */
export const rawSample = () => read('./fixtures/legacy-median-fix.export.json');

/** The sample with the recorder members added. */
export const sample = () => withOutcomes(rawSample());

export const FIXTURES = ['change-by-command', 'masked-failure', 'tracking-limited', 'sanitized'];

export const fixture = (name) => read(`./fixtures/${name}.export.json`);

/** A session as app.js builds it: folded steps and the evidence index. */
export function sessionOf(exp) {
  const { steps, ignoredPairings } = foldSteps(exp.events, exp.pairings);
  return { export: exp, steps, ignoredPairings, evidence: evidenceIndex(steps) };
}

/** Rewrites the events matching a seq. */
export function withEvents(exp, patch) {
  return { ...exp, events: exp.events.map((e) => (patch[e.seq] ? { ...e, ...patch[e.seq] } : e)) };
}
