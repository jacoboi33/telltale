// Pure: folds export events and pairings into Steps. No DOM, no I/O, never throws on
// well-typed input.

const STEP_KINDS = new Set([
  'test_run',
  'command',
  'edit',
  'read',
  'prompt',
  'session_start',
  'stop',
  'guard',
  'session_end',
  'other',
]);

const isTool = (e) => e.hook_event_name === 'PreToolUse' || e.hook_event_name === 'PostToolUse';

function kindOf(e) {
  return STEP_KINDS.has(e.kind) ? e.kind : 'other';
}

// Structural JSON equality: object keys in any order, arrays in order.
function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && deepEqual(a[k], b[k]));
}

// Top-level keys whose value is null or undefined count as absent: Kiro's
// PermissionRequest omits `cwd` and `timeout`, which the PreToolUse sends as null.
function dropNulls(input) {
  const out = {};
  for (const [k, v] of Object.entries(input)) if (v !== null && v !== undefined) out[k] = v;
  return out;
}

function sameCall(a, b) {
  if (a.tool_name == null || a.tool_name !== b.tool_name) return false;
  const ia = a.tool_input;
  const ib = b.tool_input;
  const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!plain(ia) || !plain(ib)) return false;
  return deepEqual(dropNulls(ia), dropNulls(ib));
}

// Value of `name` from the post event, else the pre event, else the lone event of a
// lifecycle step. Null when none has it (Requirement 4.11).
export function field(step, name) {
  for (const e of [step.post, step.pre, step.event]) {
    const v = e?.[name] ?? null;
    if (v !== null) return v;
  }
  return null;
}

// The identity of a tool call: two events are the same call (`sameCall`) exactly when their keys are
// equal. Null for an event that can match nothing (no tool name, or an input that is not an object).
function callKey(e) {
  const input = e.tool_input;
  if (e.tool_name == null || input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  return `${e.tool_name}\u0000${canonical(dropNulls(input))}`;
}

// JSON with object keys in sorted order, so structurally equal values give equal text.
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}

// Assigns every permission to the step that owns it (Assumption A4), in one pass over the events in
// order. A permission belongs to the earliest step that either
//  - is a paired Pre/Post still open at the permission (pre.seq < p.seq < post.seq) and has the same
//    call as the Pre or the Post, or
//  - is an unpaired Pre of the same call, with no other event of that call between the Pre and the
//    permission (so the Pre is the latest event of that call before it).
// Otherwise it is unmatched and goes to the last step that started before it (the first step when none
// did). Returns Map<permission seq, { index, matched }>.
function placePermissions(events, steps) {
  const stepOf = new Map();
  steps.forEach((s, i) => {
    for (const e of [s.pre, s.post, s.event]) if (e) stepOf.set(e.seq, i);
  });
  const placed = new Map();
  const open = new Map(); // call key -> indexes of paired steps open now
  const latest = new Map(); // call key -> index of the unpaired Pre that is the latest event of that call
  const toggle = (index, add) => {
    for (const e of [steps[index].pre, steps[index].post]) {
      const key = callKey(e);
      if (key === null) continue;
      if (add) {
        if (!open.has(key)) open.set(key, new Set());
        open.get(key).add(index);
      } else {
        open.get(key)?.delete(index);
      }
    }
  };
  let started = 0; // the last step whose first event has been seen
  for (const e of events) {
    if (e.kind === 'permission') {
      const key = callKey(e);
      let best = Infinity;
      if (key !== null) {
        for (const index of open.get(key) ?? []) best = Math.min(best, index);
        const hung = latest.get(key);
        if (hung !== undefined) best = Math.min(best, hung);
      }
      placed.set(e.seq, best === Infinity ? { index: started, matched: false } : { index: best, matched: true });
      continue;
    }
    const index = stepOf.get(e.seq);
    if (index === undefined) continue;
    const step = steps[index];
    if (step.seqs[0] === e.seq) started = index;
    if (!isTool(e)) continue;
    const key = callKey(e);
    if (step.pre && step.post) toggle(index, e === step.pre);
    if (key !== null) {
      if (step.pre === e && !step.post) latest.set(key, index);
      else latest.delete(key);
    }
  }
  return placed;
}

/**
 * @returns {{ steps: Step[], ignoredPairings: number }}
 * Steps are ordered by their first non-permission event. Every event seq lands in
 * exactly one step's `seqs` (ascending). Permissions never become steps.
 */
export function foldSteps(events, pairings) {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const postOfPre = new Map();
  const foldedPosts = new Set();
  let ignoredPairings = 0;
  for (const p of Array.isArray(pairings) ? pairings : []) {
    const a = bySeq.get(p?.pre_seq);
    const b = bySeq.get(p?.post_seq);
    const supported =
      a &&
      b &&
      a.hook_event_name === 'PreToolUse' &&
      b.hook_event_name === 'PostToolUse' &&
      a.seq < b.seq &&
      !postOfPre.has(a.seq) &&
      !foldedPosts.has(b.seq);
    if (!supported) {
      ignoredPairings++;
      continue;
    }
    postOfPre.set(a.seq, b);
    foldedPosts.add(b.seq);
  }

  const steps = [];
  const permissions = [];
  for (const e of events) {
    if (e.kind === 'permission') {
      permissions.push(e);
      continue;
    }
    if (foldedPosts.has(e.seq)) continue;
    const step = { stepNumber: 0, kind: 'other', seqs: [e.seq], pre: null, post: null, event: null, unpaired: null, permissions: [], unmatchedPermissions: [] };
    if (e.hook_event_name === 'PreToolUse') {
      const b = postOfPre.get(e.seq) ?? null;
      step.pre = e;
      step.post = b;
      step.unpaired = b ? null : 'pre';
      if (b) step.seqs.push(b.seq);
      step.kind = kindOf(b && b.kind !== null && b.kind !== undefined ? b : e);
    } else if (e.hook_event_name === 'PostToolUse') {
      step.post = e;
      step.unpaired = 'post';
      step.kind = kindOf(e);
    } else {
      step.event = e;
      step.kind = kindOf(e);
    }
    steps.push(step);
  }

  if (steps.length > 0 && permissions.length > 0) {
    const placed = placePermissions(events, steps);
    for (const p of permissions) {
      const { index, matched } = placed.get(p.seq);
      (matched ? steps[index].permissions : steps[index].unmatchedPermissions).push(p.seq);
      steps[index].seqs.push(p.seq);
    }
  }

  // The recorder numbers the steps (event.step). An export from before that member existed,
  // or one where any event lacks a whole number from 1, is numbered here in the same way.
  const fromRecorder = events.length > 0 && events.every((e) => Number.isInteger(e.step) && e.step >= 1);
  steps.forEach((s, i) => {
    s.stepNumber = fromRecorder ? (s.pre ?? s.post ?? s.event).step : i + 1;
    s.seqs.sort((x, y) => x - y);
  });
  return { steps, ignoredPairings };
}

// Map<seq, index into steps>. A seq in no step has no entry.
export function evidenceIndex(steps) {
  const map = new Map();
  steps.forEach((s, i) => s.seqs.forEach((q) => map.set(q, i)));
  return map;
}

/**
 * Gives a loaded session what every view of it needs: its steps, the pairings that were ignored and
 * the index from event number to step. The page and the guided tour both build sessions through here.
 * It changes `session` and returns it.
 */
export function prepareSession(session) {
  const { steps, ignoredPairings } = foldSteps(session.export.events, session.export.pairings);
  session.steps = steps;
  session.ignoredPairings = ignoredPairings;
  session.evidence = evidenceIndex(steps);
  return session;
}
