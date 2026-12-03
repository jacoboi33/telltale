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

// Does permission `p` belong to this tool step (Assumption A4)?
function owns(step, p, toolEvents) {
  const own = [step.pre, step.post].filter(Boolean);
  if (own.length === 0 || !own.some((e) => sameCall(e, p))) return false;
  if (step.pre && step.post) return step.pre.seq <= p.seq && p.seq <= step.post.seq;
  if (step.pre) {
    if (p.seq <= step.pre.seq) return false;
    return !toolEvents.some((e) => e !== step.pre && e.seq > step.pre.seq && e.seq < p.seq && sameCall(e, p));
  }
  return false;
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

  const first = steps.map((s) => s.seqs[0]);
  const toolEvents = events.filter((e) => e.kind !== 'permission' && isTool(e));
  for (const p of permissions) {
    if (steps.length === 0) break;
    let target = steps.find((s) => owns(s, p, toolEvents));
    if (target) {
      target.permissions.push(p.seq);
    } else {
      let idx = 0;
      first.forEach((f, i) => {
        if (f < p.seq) idx = i;
      });
      target = steps[idx];
      target.unmatchedPermissions.push(p.seq);
    }
    target.seqs.push(p.seq);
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
