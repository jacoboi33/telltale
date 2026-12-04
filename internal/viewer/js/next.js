// "To get this verified": what a person can do about an UNVERIFIED verdict. Pure: no DOM, no I/O.
// The page never runs anything. It words a prompt the person can paste into Kiro.
import { field } from './steps.js';

export const NEXT_TITLE = 'To get this verified';
export const NEXT_NOTE = 'Tell-Tale never runs anything itself. Paste this into Kiro.';
export const LIVE_NOTE = 'This page updates when Kiro acts.';

/** The prompt for every error rule that has no prompt of its own. */
export const FIRST_PROMPT = "Run the project's tests now. If any fail, fix them and run the tests again until they pass.";

const OWN_COMMAND = "Run the project's tests again as a command of their own, without piping the output into another command, and show me the result.";

const MAX_LABEL = 72;

// A label is recorded text from a session file that may not be the person's own. It never goes into
// a prompt that is pasted into Kiro; it is shown beside the prompt, cut to one line.
function cleanLabel(label) {
  if (typeof label !== 'string') return null;
  const one = label.replace(/\s+/g, ' ').trim();
  return one === '' ? null : one.slice(0, MAX_LABEL);
}

/**
 * One entry per error rule of internal/rules that has its own words: `missing` is the sentence that
 * says what is missing, `prompt()` the text for Kiro. A prompt is fixed words: no recorded text goes
 * into it. A rule that is not here gets FIRST_PROMPT, and a test keeps this table in step with the
 * rules the recorder has.
 */
export const PROMPTS = {
  NO_TEST_RUN: { missing: 'Files were changed and no test run was recorded.', prompt: () => FIRST_PROMPT },
  EDIT_AFTER_LAST_TEST: { missing: 'The code was changed after the last test run, so no test run covers the change.', prompt: () => FIRST_PROMPT },
  LAST_TEST_FAILED: {
    missing: 'The last test run failed, and no passing run has followed it.',
    prompt: () => 'The last test run failed. Find out why, fix it, and run the tests again until they pass.',
  },
  TEST_ORDER_UNKNOWN: { missing: 'One command changed files and ran tests, and the tests were not its last step, so the run does not cover the change.', prompt: () => OWN_COMMAND },
  TEST_RESULT_UNAVAILABLE: { missing: 'The last test run has no usable result: its output was cut or filtered.', prompt: () => OWN_COMMAND },
};

const OTHER = { missing: 'A test run that passes after the last change is missing.', prompt: () => FIRST_PROMPT };

const owns = (key) => Object.prototype.hasOwnProperty.call(PROMPTS, key);

// The label of the step a finding cites first, or null.
function citedLabel(session, finding) {
  const evidence = Array.isArray(finding?.evidence) ? finding.evidence : [];
  const steps = Array.isArray(session.steps) ? session.steps : [];
  for (const seq of evidence) {
    const index = session.evidence?.get(seq);
    if (index !== undefined && steps[index]) return cleanLabel(field(steps[index], 'label'));
  }
  return null;
}

/**
 * The box for an UNVERIFIED session, or null for any other verdict:
 * `{ ruleId, findingNumber, missing, prompt, stepLabel, note }`. The prompt follows the first error finding.
 * `stepLabel` is the recorded label of the failed run the finding cites (one line, at most 72
 * characters), for the page to show beside the prompt; it is null for every other rule and when
 * the step has no label.
 * `findingNumber` (1-based) says which finding the box sits under; it is null when the session
 * has no error finding (the box then follows the findings). `live` adds the line that says the
 * page follows the session.
 */
export function nextStep(session, { live = false } = {}) {
  const exp = session?.export;
  if (exp?.verdict?.verdict !== 'UNVERIFIED') return null;
  const findings = Array.isArray(exp.verdict.findings) ? exp.verdict.findings : [];
  const at = findings.findIndex((f) => f?.severity === 'error');
  const finding = at === -1 ? null : findings[at];
  const ruleId = finding && typeof finding.rule_id === 'string' ? finding.rule_id : null;
  const entry = ruleId !== null && owns(ruleId) ? PROMPTS[ruleId] : OTHER;
  return {
    ruleId,
    findingNumber: at === -1 ? null : at + 1,
    missing: entry.missing,
    prompt: entry.prompt(),
    stepLabel: ruleId === 'LAST_TEST_FAILED' ? citedLabel(session, finding) : null,
    note: live ? `${NEXT_NOTE} ${LIVE_NOTE}` : NEXT_NOTE,
  };
}
