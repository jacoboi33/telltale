# Design Document

## Overview

The Heartbeat Viewer is a static page that loads a Tell-Tale export (schema
version 1, `.kiro/specs/recorder-and-verdict/design.md`, `internal/export/schema.go`)
and shows, in order: a verdict block, a heartbeat trace drawn as inline SVG,
an evidence list, and a detail panel for the selected step. It is plain HTML,
CSS and ES modules under `internal/viewer/`, no framework and no build step.
It runs in two hosts unchanged: embedded in the `telltale` binary and served
by `telltale open` (another spec owns `embed.go`), and published as a static
demo that loads a bundled sample.

This design covers only the viewer: file layout, state shape, the pure
functions that turn an export into steps/beats/diffs, the SVG beat shapes,
styling tokens, keyboard handling, loading/error states, and the viewer's CSP.
It does not change the export schema.

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│ index.html  (CSP meta, markup skeleton, <script type=module>) │
└───────────────┬─────────────────────────────────────────────┘
                │
   ┌────────────▼────────────┐
   │ app.js (entry, DOM glue)│  owns the single state object, wires events
   └──────┬──────────┬───────┘
          │          │
   ┌──────▼───┐  ┌───▼────────┐    pure modules (no DOM, importable by
   │ steps.js │  │ diff.js    │    node --test)
   │ (fold)   │  │ (LCS diff) │
   └──────┬───┘  └───┬────────┘
          │          │
   ┌──────▼──────────▼───────┐
   │ validate.js (schema gate)│  pure
   └──────────────────────────┘
          │
   ┌──────▼────────────────────────────────────────────┐
   │ DOM renderer modules (impure, take state + mount): │
   │  verdict.js, trace.js (SVG), evidence.js,           │
   │  detail.js, keyboard.js, picker.js, loader.js       │
   └──────────────────────────────────────────────────────┘
```

Data flow is one-directional: `loader.js` fetches or reads a file → `validate.js`
checks shape → `steps.js` folds events into steps → `app.js` stores the result
in the state object → renderer modules read state and write DOM, never the
reverse. User interaction (click, key) calls a small set of state-mutating
functions in `app.js` (`select(stepIndex)`, `selectFinding(n)`, `loadSession(n)`),
which then calls every renderer's `render(state)` so every part of the page
shows the same `Selection` (Requirement 2.8, 3.2).

## Components and Interfaces

### File layout

```
internal/viewer/
  index.html                 markup skeleton, CSP meta, module script tag
  styles.css                 CSS custom properties + layout + component styles
  js/
    app.js                   entry point; owns state; wires DOM events
    state.js                 state shape + pure state-transition helpers
    validate.js              pure: checks export JSON against the schema gate
    steps.js                 pure: folds events + pairings + permissions into steps
    diff.js                  pure: line diff (LCS) with cap/fallback
    beats.js                 pure: step -> beat shape descriptor (table below)
    format.js                pure: date/UTC offset, byte-size, truncation helpers
    verdict.js                DOM: verdict block + "Follow the story"
    trace.js                  DOM: SVG heartbeat trace
    evidence.js                DOM: evidence list + step controls
    detail.js                  DOM: detail panel + disclosure
    picker.js                  DOM: session picker, file picker, drop area
    keyboard.js                 DOM: global key handling, delegates to app.js
    loader.js                   DOM/network: fetch /export.json, sample/index.json,
                                 File API reads; never parses, just hands text to
                                 validate.js
  sample/
    index.json                [{"label": "...", "file": "median-fix.export.json"}]
    median-fix.export.json    copy of testdata/export/median-fix.export.json
  test/
    rng.mjs                  seeded PRNG (mulberry32) + tiny generator helpers
    steps.test.mjs
    diff.test.mjs
    validate.test.mjs
    beats.test.mjs
    format.test.mjs
docs/
  viewer-checklist.md         manual QA checklist (keyboard-only pass, screen
                               reader spot check, reduced-motion check, 1280px/
                               390px widths, greyscale beat-shape check)
```

`internal/viewer/embed.go` is **not created by this spec**; it belongs to
`recorder-and-verdict` (or a later wiring task) and is only referenced here as
the consumer of this directory. Everything under `internal/viewer/` other than
`embed.go` is owned by this spec.

Tests run with `node --test internal/viewer/test/*.test.mjs` (Node's built-in
test runner, no dependency, no npm install). The one `package.json` is `internal/viewer/js/package.json`, containing only `{ "type": "module" }`; without it Node 20 reads the `.js` modules as CommonJS and `node --test` cannot import them. Only the pure modules (`validate.js`, `steps.js`,
`diff.js`, `beats.js`, `format.js`) are imported by tests; DOM modules are
exercised manually via `docs/viewer-checklist.md` since there is no DOM test
harness dependency in scope.

### Rendering approach

- **No framework.** Each DOM module exports a `render(state, root)` (or
  `mount(root, handlers)` once, then `render(state)` on change) that performs
  direct `textContent`/`setAttribute`/`createElementNS` calls. Re-rendering a
  module just rebuilds its subtree from `state`; sizes here are small (at most
  a few hundred steps) so a virtual-DOM diff is not worth the complexity.
- **One state object**, owned by `app.js`:

  ```js
  // state.js
  {
    sessions: [{ export: ExportObject, steps: Step[], fileName, exportedAt }],
    samples: [],            // [{ file, label }] from sample/index.json; feeds the sample switch
    activeSessionIndex: 0,
    selection: null,        // index into steps[], or null
    activeFindingIndex: null,
    loading: boolean,
    error: null,            // { kind, message, detail } | null
  }
  ```

  All mutation goes through named functions in `app.js` (`select`,
  `selectFinding`, `addSessions`, `setActiveSession`, `setError`) so every
  state change is traceable to one call site; renderers never mutate state.
- **Pure/impure separation.** `validate.js`, `steps.js`, `diff.js`, `beats.js`,
  `format.js` take plain data in and return plain data out — no `document`,
  no `fetch`, no `window`. This is what `node --test` imports directly. DOM
  modules import the pure modules but are themselves untested by `node --test`
  (covered by the manual checklist instead, since headless-DOM is out of
  scope per the "standard library first" / no extra dependency guidance —
  adding a DOM-testing library is a dependency this spec does not need).
- Each DOM module is a plain ES module exporting a small, named API (e.g.
  `trace.js` exports `mount(root)` and `render(state)`); `app.js` imports all
  of them and is the only module that calls more than one.

## Data Models

### Steps model

### Folding events into steps (`steps.js`)

Input: `events` (ascending `seq`, schema guarantees this is checked by
`validate.js`, Requirement 9.9) and `pairings`.

Algorithm, single pass:

1. Build a map from each paired `pre_seq` to its `PostToolUse` event, and a
   `Set` of the paired `post_seq`s. Ignore any `pairings` entry whose
   `pre_seq` or `post_seq` is not a real event `seq` (Requirement 9.8). Also
   ignore an entry the events do not support: `pre_seq` is not a
   `PreToolUse`, `post_seq` is not a `PostToolUse`, `post_seq` is not after
   `pre_seq`, or either seq is already used by an earlier entry (first entry
   wins). Count every ignored entry for the "N pairing(s) ignored" warning.
   Ignoring an unsupported entry keeps the partition guarantee and follows
   "pair only when the data supports it".
2. Walk events in order. For each event:
   - `kind === "permission"`: do not create a step for it now; stash it in a
     `pendingPermissions` list to be attached (Requirement A4 logic below).
     It is never a step on its own (Glossary: "Step"), matched or not.
   - Event is a `PostToolUse` whose `pre_seq` is already consumed as part of
     an earlier step in this pass: skip (it was folded when its `PreToolUse`
     was visited).
   - Event is a `PreToolUse` that is paired (`pairOf` has an entry pointing to
     a `PostToolUse` later in the array): create **one step** holding both
     events. `Step_Seqs` starts as `[preSeq, postSeq]`.
   - Event is a `PreToolUse` with no pairing: create one step marked
     `unpaired: "pre"`. `Step_Seqs = [seq]`.
   - Event is a `PostToolUse` with no pairing (its `pre_seq` was never seen,
     or it has none): create one step marked `unpaired: "post"`.
     `Step_Seqs = [seq]`.
   - Event kind is `prompt`, `session_start`, `stop`, or `session_end`: create
     one step, `Step_Seqs = [seq]`.
   - Any other kind value, excluding `permission` (schema violation /
     forward-compat): fold as kind `"other"` per Requirement 9.7,
     `Step_Seqs = [seq]`. This is unrelated to unmatched permissions, which
     never become `"other"` steps (see step 3).
3. **Attach permissions (Requirement A4).** For each stashed permission event
   `p`, find the step `s` whose tool step (pre and/or post, whichever present)
   has `tool_name === p.tool_name` and equal `tool_input` (see the null rule
   below), and whose
   `Step_Seqs` bounds (min/max real tool `seq`, before permissions are added)
   satisfy: `p.seq` is between the step's first and last tool-event `seq`
   inclusive-between, i.e. `min(Step_Seqs) <= p.seq <= max(Step_Seqs)` for a
   paired step. For an **unpaired PreToolUse** step, attach `p` when `p.seq >
   preSeq` and no other tool event (`PreToolUse`/`PostToolUse`) of the same
   `tool_name`+`tool_input` lies between `preSeq` and `p.seq`. `tool_input`
   equality ignores top-level keys whose value is `null` on either side,
   because Kiro's PermissionRequest omits `cwd` and `timeout` while the
   PreToolUse sends them as `null` (true of every permission in the
   `median-fix` fixture), so strict deep equality would match none of them. A
   `null` or non-object `tool_input` never matches. A paired step matches
   against either its pre or post `tool_input`. If more than one step
   qualifies, the earliest wins. Matching
   permissions are appended to that step's `Step_Seqs` and to a
   `permissions: number[]` field on the step (their own `seq`s, for the
   Detail Panel, Requirement 4.8).
   A permission matching no step is **never** turned into a step and never
   dropped. It is attached to the nearest preceding step, meaning the last
   step (in step order) whose first tool/own `seq` is less than `p.seq`, or
   the first step when none precedes it. Its `seq` is added to that step's
   `seqs` and to its `unmatchedPermissions: number[]` field. `detail.js` lists
   these under the label "unmatched permission request", separate from the
   matched `permissions` list, so the user can see the match was a fallback.
   Each permission `seq` therefore lands in exactly one step. If the export
   has no non-permission events at all, there are no steps to attach to; the
   viewer then shows the "no events to trace" state and the partition
   guarantee is stated only for exports with at least one non-permission
   event.
4. Each resulting step gets a 1-based display number (`stepNumber`) equal to
   its position in the final ordered list (Requirement 3.1, "sequence number
   starting at 1" applies to findings; step numbers are the analogous 1-based
   index used in accessible names, Requirement 2.7, and in Requirement 5.6).

A step's `kind` is the PostToolUse `kind` of a paired step, otherwise the
`kind` of its one event; a missing or unknown value becomes `"other"`. Steps
are ordered by their first non-permission event, so attaching a permission
never reorders them.

Output: `foldSteps(events, pairings)` returns `{ steps: Step[], ignoredPairings:
number }`, and `evidenceIndex(steps)` returns the `Map<seq, stepIndex>`. Each
step is:

```js
{
  stepNumber: 1,
  kind: "test_run" | "command" | "edit" | "read" | "prompt" |
        "session_start" | "stop" | "session_end" | "other",   // never "permission"
  seqs: number[],          // Step_Seqs, ascending, includes permissions
  pre: ExportEvent | null,
  post: ExportEvent | null,
  event: ExportEvent | null,   // lone event of a lifecycle or unknown-hook step; null for tool steps
  unpaired: "pre" | "post" | null,
  permissions: number[],   // seqs of matched PermissionRequest events
  unmatchedPermissions: number[], // seqs of permissions attached by fallback
}
```

### Evidence seq → step mapping

A flat lookup `Map<seq, stepIndex>` is built once per session from every
step's `seqs`. Requirement 1.9/1.10 and 9 (partition property) depend on this
map being total over `events` and each `seq` owned by exactly one step — see
Correctness Properties.

### Field resolution (Requirement 4.11)

`steps.js` does not merge pre/post fields eagerly; `detail.js` resolves a
field lazily with one helper:

```js
function field(step, name) {
  for (const e of [step.post, step.pre, step.event]) {
    const v = e?.[name] ?? null;
    if (v !== null) return v;
  }
  return null;
}
```

This gives Requirement 4.11 exactly: take from `post`, fall back to `pre`
when `post`'s value is `null`. A lifecycle step has only `event`, so the same
helper reads its `prompt` or `reason`.

## Beat shapes

`beats.js` is pure: `beatFor(step) -> { shape, label, outcome, accessibleName, nonColourCue, parts }`, where `parts` is the list of path, circle and rect primitives `trace.js` draws. `tailFor(verdictLabel)` and `traceLabel(count, label)` give the trailing line and the group's accessible name. Shapes
are drawn in `trace.js` as `<path>`/`<use>` inside each beat's `<button>`
wrapper. All coordinates are local to a per-beat `<g>` so the shape functions
can be unit-tested as path-string builders independent of absolute position.

| Step kind / condition | Shape | SVG path idea | Non-colour cue |
|---|---|---|---|
| `prompt` | speech-tick | small upward tick with a dot above it (circle + short vertical line) | dot above the line, unique silhouette |
| `session_start` | open diamond | unfilled diamond outline on the baseline | outline-only (no fill) vs filled shapes elsewhere |
| `read` | low plateau | flat low bump, `M0,0 L4,-6 L10,-6 L14,0` | flattest profile of all shapes |
| `command` (non-test) | mid spike | `M0,0 L6,-14 L12,0` simple triangle | medium height, smooth sides |
| test run, `exit_code === 0` | tall clean spike | `M0,0 L4,-28 L8,0` single sharp triangle | tallest smooth spike |
| test run, `exit_code !== 0` | tall jagged spike | `M0,0 L3,-20 L5,-10 L7,-28 L9,-14 L11,0` zig-zag | tall spike with internal zig-zag notches |
| test run, `exit_code` unavailable | tall gapped spike | two separate `<path>`s: `M0,0 L3.5,-24.5` and `M4.5,-24.5 L8,0`, which leaves a 1-unit gap at the peak | visible break in the line at the peak |
| `edit`, `applied === true` | filled chevron | `M0,0 L6,-16 L12,0 Z` filled triangle | solid fill, flat base (distinct from test spikes by width) |
| `edit`, `applied === false` (cancelled) | hollow chevron with slash | same triangle outline, unfilled, plus a short diagonal line through it | outline + strikethrough mark |
| unpaired `PreToolUse` | half bracket, open right | `M0,0 L4,-10 L8,-10` (stops mid-air, no return to baseline) | shape does not close back to baseline |
| unpaired `PostToolUse` | half bracket, open left | mirrored: starts mid-air `M0,-10 L4,-10 L8,0` | shape does not start at baseline |
| `stop` | square flag | small filled square on a short stem | only square silhouette in the set |
| `session_end` | filled circle | circle at baseline | only circle silhouette |
| `other` (unknown kind) | neutral dash | flat short horizontal dash | shortest, flattest mark, used nowhere else |
| trailing pulse, `UNVERIFIED` | repeating low wave | `<path>` with a CSS animation shifting a sine-like wavy `d`, or an SVG `<animate>` on `stroke-dashoffset`; disabled under reduced motion | labelled text "the heart is still beating" beside it |
| trailing line, `VERIFIED`/`NO_CHANGES` | flat line | straight `M0,0 L40,0` | labelled text "the heart is at rest" beside it |

An unpaired step takes the half-bracket shape whatever its kind, because the missing half is the outcome. A tail for an unknown Verdict_Label is a flat line with no text, so the viewer does not claim the heart is at rest.

The beats are HTML `button` elements, which cannot sit inside an SVG without `foreignObject`. The trace is therefore a `div` with `role="group"` and the accessible name from `traceLabel`, holding one `button` per beat (each with its own small `svg`) followed by a tail `svg`. The `div` scrolls horizontally inside its container.

Each beat is rendered as:

```html
<button class="beat beat--testrun-fail" aria-pressed="false"
        aria-label="Step 3, test run, failed, exit code 1">
  <svg viewBox="0 0 12 28" aria-hidden="true"><path d="..."/></svg>
</button>
```

`aria-pressed` toggles true for the selected beat (Requirement 2.14's
non-colour selection indicator is `aria-pressed` + a dashed outline ring drawn
as a second `<rect>` around the selected beat, not colour alone).

## Line diff algorithm (`diff.js`)

Pure function:

```js
function lineDiff(oldText, newText, { maxLines = 4000 } = {}) ->
  { kind: "lines", rows: DiffRow[] } | { kind: "fallback", reason: string }

// DiffRow = { type: "context" | "remove" | "add", text: string }
```

- Splits `oldText`/`newText` on `\n` into line arrays.
- Runs an LCS (longest common subsequence) over the two line arrays using the
  classic O(N·M) dynamic-programming table (lines, not characters — diffing
  by line matches how `UnifiedDiff` in `recorder-and-verdict` already works,
  and keeps the table small for typical source files).
- Walks the LCS backward to emit `context` rows for matched lines and
  `remove`/`add` rows for unmatched runs, in the order removed-then-added per
  hunk (matches unified diff convention and Requirement 4.3's "removed line
  … and each added line").
- **Size cap**: if `oldLines.length * newLines.length > maxLines * maxLines`
  (i.e. the DP table would exceed ~16M cells), skip LCS and return
  `{ kind: "fallback", reason: "diff too large to render line-by-line" }`.
  `detail.js` then shows the raw `diff` string (if the schema's field is
  present) or "unavailable".
- **Schema `diff` field usage**: when a step's resolved `diff` field (via
  `field(step, "diff")`) is non-null, `detail.js` prefers showing *that*
  unified-diff text directly (split into lines, each prefixed `-`/`+`/` `
  already, since `UnifiedDiff` produces standard unified diff syntax) — it
  does not re-run `lineDiff` against separate old/new strings because the
  export does not carry old/new text separately, only the pre-computed
  `diff`. `lineDiff` as a pure function is exercised by its own property
  tests and is kept available for any future case where the viewer has raw
  old/new text (e.g. if a later schema version adds it); today `detail.js`'s
  only use of the diff path is: take `diff` field → split into lines → map
  `-`/`+`/other prefix to `remove`/`add`/`context` → render with the leading
  symbol and non-colour style from Requirement 4.3.
  The prefix parser is `parseDiff(diff)` in `diff.js`. Real export diffs begin
  with `--- a/…` and `+++ b/…` file headers, which a plain prefix test would
  show as a removed and an added line. `parseDiff` therefore keeps `---`/`+++`
  lines as context until the first `@@` line, and after it classifies strictly
  by first character. It drops the one leading space of hunk context lines
  and the symbol of removed and added lines (the renderer adds the symbol
  back). `detail.js` exports a pure `detailModel(step, events)` that holds all
  per-kind field choices, so `node --test` covers them; only `render` touches
  the DOM. This keeps one rendering
  function (`renderDiffRows`) shared by both the parsed-schema-diff path and
  any future `lineDiff` output, since both produce the same `DiffRow[]` shape.

## Verdict block (`verdict.js`)

`verdict.js` exports a pure `verdictModel(session, activeFindingIndex)`, plus the
pure `findingTarget(session, index)`, `findingMarks(session, index)` and
`pageTitle(session)`; only `mount` and `render` touch the DOM.

- `addSessions` in `app.js` folds each export once and stores `steps`,
  `ignoredPairings` and `evidence` (the `evidenceIndex` map) on the session
  entry, so renderers never refold. (Tasks 3 to 5 built `foldSteps` but left
  `session.steps` empty; this wires it.)
- `selectFinding(n)` takes a 1-based finding number, or `null` to clear.
  `state.activeFindingIndex` stays 0-based. A finding selects the earliest step
  (lowest step index) that holds any of its evidence seqs, not the first seq in
  the array, because schema request 5 says evidence order carries no meaning.
- An evidence link inside finding N sets that finding active and selects the
  owning step. `trace.js` marks each evidence beat with a visible "finding N"
  label and adds it to the beat's accessible name. Evidence list rows get the
  same marker from `findingMarks` in task 7.
- A seq in no step is plain text "event not in this export". An unknown verdict
  label is shown as received, with the note "unknown verdict label" and no
  phrase. `document.title` is `<label>: Tell-Tale heartbeat viewer`.

## Colour and type tokens

Defined as CSS custom properties in `styles.css`, dark candle-lit palette.
Contrast ratios below are relative luminance (WCAG formula) against the
stated background; all meet AA (4.5:1 normal text / 3:1 large text or UI
components).

```css
:root {
  --bg: #14110d;          /* floorboard-dark page background */
  --surface: #1f1a14;     /* panel / evidence row background */
  --surface-raised: #2b2319; /* detail panel, selected row background */
  --selection: #3a2e1c;   /* selection fill */
  --text: #eadfc8;        /* primary text:   14.2:1 on --bg, 13.1:1 on --surface */
  --muted: #b3a78e;       /* "unavailable", secondary text: 7.9:1 on --bg */
  --border: #8a7c60;      /* component borders, focus ring base: 4.6:1 on --bg (>=3:1) */
  --focus: #ffd37a;       /* focus indicator: 13.3:1 on --bg, 9.4:1 on --selection */
  --candle: #f0b64a;      /* accent / warning severity: 10.3:1 on --bg */
  --ok: #8fd19e;          /* VERIFIED / passing test: 10.6:1 on --bg */
  --bad: #ff8f80;         /* UNVERIFIED / failing test / error severity: 8.5:1 on --bg */
  --note: #9cc4e8;        /* note severity: 10.3:1 on --bg */
  --diff-add: #a6e3a1;    /* added line text: 12.7:1 on --bg */
  --diff-remove: #ff9d90; /* removed line text: 9.4:1 on --bg */
}
```

Every one of these pairs the colour with a non-colour cue per Requirement
8.10: severity also shows as text (`error`/`warning`/`note`), verdict also
shows as text + icon shape (Requirement 1.5), diff rows also show a leading
`-`/`+` glyph (Requirement 4.3), beats are shape-coded (table above), and
focus/selection also change outline style and `aria-pressed`/`aria-selected`,
not fill alone.

## Keyboard map (`keyboard.js`)

Single `keydown` listener on `window`, early-exits (does nothing, lets the
browser handle the key) when:

- `event.target` is an `<input>`, `<textarea>`, or any element with
  `isContentEditable`,
- `event.target` is inside an open `<details>` element's `<summary>` region
  being interacted with via native key handling (the listener checks
  `event.target.closest('details')` and, if found, only intercepts when the
  key is one of the navigation keys and the target is not itself a focusable
  control inside the disclosure's content — in practice the raw `payload`/
  `tool_input` disclosure has no nested interactive controls, so this reduces
  to: skip when `event.target.closest('[data-raw-disclosure] *')` other than
  the `<summary>` toggle itself),
- a modifier key (`ctrlKey`, `metaKey`, `altKey`) is held, so browser/OS
  shortcuts are not shadowed.

Otherwise:

| Key(s) | Action |
|---|---|
| `ArrowRight`, `ArrowDown`, `j` | Next |
| `ArrowLeft`, `ArrowUp`, `k` | Previous |
| `Home` | First |
| `End` | Last |
| `t` | Next test run |
| `e` | Next edit |

Each maps to the same function the matching on-screen button calls
(`app.js` exports `goFirst/goPrev/goNext/goLast/goNextTestRun/goNextEdit`),
so keyboard and pointer paths share one disable/enable rule (Requirement
3.7–3.9) and one "scroll into view + announce" side effect (Requirement
3.12). A visible legend (`<ul class="key-legend">`) lists the table above,
always on screen per Requirement 3.11.

## Loading states (`loader.js`)

Sequence on start, per Requirement 10.1/10.2 and Assumption A3:

1. `fetch('/export.json')`. Outcome decides mode — not hostname:
   - Resolves with valid JSON that passes `validate.js` → this is `Local_Mode`;
     show it, do not load a sample.
   - Rejects (network error, 404, non-2xx) or fails validation → fall through
     to sample loading.
   Exception: a `/export.json` that is valid except for an empty `events`
   array is still Local_Mode. The viewer shows "This session has no events"
   and does not load a sample, because a sample would hide the user's own
   empty session.
2. `fetch('sample/index.json')`. If it resolves with a valid array, show a
   sample switch listing each `{label, file}`; load the first by default. If
   it 404s or fails to parse, fall back to `sample/median-fix.export.json`
   alone (Assumption A2).
3. While any fetch is in flight, `state.loading = true` and `loader.js` sets
   the text of a `role="status"` (polite) live region to "Loading session"
   (Requirement 9.10).
4. File picker / drop area (`picker.js`) read `File` objects with
   `FileReader.readAsText` (never `fetch`/upload, Requirement 7.6), one
   `validate.js` pass per file; valid files are added as sessions
   (Requirement 6.6), invalid files each produce one error shown by file name
   without discarding the valid ones.

Session list (task 9). `sessions.js` is pure: `sortSessions` orders by the
`first_seen` instant, oldest first, with a missing or unparseable value last and
ties broken by `exported_at`, then file name. `mergeSessions` sorts old and new
sessions together and reports where the first new one landed, which becomes the
active session. `sessionOptions` lists `session_id`, Verdict_Label and
`first_seen`, and adds `exported_at` and file name only for entries that share a
`session_id`. `sampleChoice` hides the sample switch below two samples.
`picker.js` builds its controls once in `mount` and updates them in `render`, so
a render caused by choosing an option keeps keyboard focus. The file picker and
drop area are always present, not only when no session is loaded, so more files
can be added at any time (Requirement 10.4). The sample switch is offered only
when the sample path ran: `loadInitial` returns `samples: []` in Local_Mode.
Choosing a sample loads it with `loader.loadSample` (or shows it if it is
already loaded) and adds it to the session list.

Error states are objects `{ kind, message, detail, fileName }` rendered by a
single `errors.js` region with `role="alert"` (Requirement 9.11), one `kind`
per Requirement 9.2–9.9 condition, so each error path is a single `setError`
call from `validate.js`'s return value, never a thrown exception crossing
module boundaries (keeps `validate.js` pure/testable: it returns a result
object, never throws).

## Content-Security-Policy

In `index.html`:

```html
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none';">
```

No `'unsafe-inline'` anywhere; all styles live in `styles.css` (linked, not
`<style>` blocks with dynamic content) and all scripts are external modules.

## Reduced motion handling

A single CSS media query gates all motion:

```css
@media (prefers-reduced-motion: reduce) {
  .beat, .pulse-line, * { animation: none !important; transition: none !important; }
}
```

`trace.js` checks `matchMedia('(prefers-reduced-motion: reduce)').matches`
once at render time (and listens for `change`) to decide whether to attach
the animated pulse `<path>` or the static one, and always writes the
companion text (Requirement 2.11) regardless of the motion setting — the
text is not conditional, only the animation is.

## Error Handling

All errors are data, not exceptions, once past module boundaries:

- `validate.js` returns `{ ok: true, export } | { ok: false, kind, message, detail, fileName }`
  for the conditions in Requirement 9.2–9.6 and 9.9. It exports `validateText(text,
  fileName)`, which owns the `JSON.parse` try/catch (`JSON.parse` is pure, and
  this keeps the invalid-JSON case under test), and `validateExport(value,
  fileName)` for an already parsed value. Error `kind`s: `invalid_json`,
  `not_export`, `unsupported_version`, `no_events`, `bad_order`. `loader.js`
  adds `read_failed` when a chosen file cannot be read. An empty `events` array
  is reported as the `no_events` error (it never becomes a session).
- `steps.js` and `diff.js` never throw on well-typed input; `validate.js`'s
  pass is what guarantees `steps.js` only ever sees a shape it can fold ($9.6$
  — empty `events` short-circuits in `app.js` before calling `steps.js`,
  showing "This session has no events" and skipping the trace per
  Requirement 9.6).
- A single unhandled-exception boundary (`window.addEventListener('error', ...)`
  and `unhandledrejection`) logs to the console and shows the generic alert
  region rather than a blank page, as a last resort only — it is not the
  primary error path.

## Testing Strategy

**Unit tests** (`node --test`, one file per pure module):

- `validate.test.mjs`: one example per Requirement 9.2–9.5 condition (missing
  member, wrong-typed `schema_version`, unsupported version number, non-JSON).
- `format.test.mjs`: UTC-offset formatting examples, 20,000-character
  truncation boundary (19999/20000/20001 chars), byte/length edge cases.
- `beats.test.mjs`: one example per row of the beat-shape table, asserting the
  returned `shape`/`label`/`nonColourCue` for a representative step of each
  kind/condition.
- Integration-style example: folding the full `median-fix.export.json` fixture
  (copied into `testdata/export/` already, reused via `internal/viewer/sample/`)
  produces exactly 8 steps, matching Requirement 10.9's worked numbers, and
  "Follow the story" over it selects seqs 5, 10, 13 in order (Requirement 5.6).

**Property tests** use only `node:test` and `node:assert`. There is no
property-testing library and no dependency of any kind. `test/rng.mjs`
exports a seeded pseudo-random generator (mulberry32) plus a few helpers
(`int(rng, lo, hi)`, `pick(rng, arr)`, `lines(rng)`). Each property test loops
at least 100 iterations, each with seed `baseSeed + i`, and includes the seed
in the assertion message so a failure is reproducible by re-running that one
seed. There is no shrinking; generators keep inputs small so failing cases are
readable. Each test is tagged with a comment in the form
**Feature: heartbeat-viewer, Property N: title**.

- **Feature: heartbeat-viewer, Property 1: step partition** — generate random
  well-formed event arrays (ascending unique `seq`, random `kind` including
  paired/unpaired tool events and permissions that match a step and ones that
  match none) with consistent `pairings`, fold with `steps.js`, and assert
  every input `seq` appears in exactly one step's `seqs` and that no step has
  kind other than the allowed set (never a permission step).
- **Feature: heartbeat-viewer, Property 2: diff reconstructs both sides** —
  generate random pairs of line arrays, run `lineDiff`, and assert that
  filtering rows to `context`+`remove` reconstructs the old text exactly and
  filtering to `context`+`add` reconstructs the new text exactly (when not in
  `fallback` mode).
- **Feature: heartbeat-viewer, Property 3: permission attaches to exactly one
  step** — generate random tool steps and random permission events (matching
  zero or one step by `tool_name`/`tool_input`), and assert each permission
  `seq` appears in exactly one step's `seqs`, that matched ones are in
  `permissions`, that unmatched ones are in `unmatchedPermissions` of the
  nearest preceding step (or the first step), and that no step is created for
  a permission.
- **Feature: heartbeat-viewer, Property 4: beat shape is a pure function** —
  generate random pairs of steps with equal kind and outcome fields and
  assert equal `shape`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all
valid executions of a system — essentially, a formal statement about what the
system should do. Properties serve as the bridge between human-readable
specifications and machine-verifiable correctness guarantees.*

### Property 1: Step partition

For any valid Export whose `events` are ascending by unique `seq` and contain
at least one non-permission event, folding those events (and their
`pairings`) into Steps and then collecting every Step's `Step_Seqs` SHALL
produce each input `seq` exactly once across all Steps, including
PermissionRequest events, and no Step SHALL have a permission kind.

**Validates: Requirements 10.10**

### Property 2: Diff reconstructs both sides

For any two line arrays `oldLines` and `newLines` small enough to avoid the
fallback path, running `lineDiff(oldLines, newLines)` and then filtering its
rows to `context` and `remove` types SHALL reconstruct `oldLines` exactly,
and filtering to `context` and `add` types SHALL reconstruct `newLines`
exactly.

**Validates: Requirements 4.3**

### Property 3: Permission attaches to exactly one step

For any set of folded Steps and any PermissionRequest event, the permission's
`seq` SHALL appear in exactly one Step's `Step_Seqs`: the matching Step when
Assumption A4's rule matches one (recorded in `permissions`), otherwise the
nearest preceding Step, or the first Step when none precedes it (recorded in
`unmatchedPermissions`). Attaching it SHALL leave every other Step's
`Step_Seqs` unchanged and SHALL NOT create a Step.

**Validates: Requirements 4.8**

### Property 4: Beat shape is a pure function of step kind and outcome

For any two Steps with the same `kind` and the same outcome-relevant fields
(`exit_code` presence/value/nullness for `test_run`, `applied` for `edit`,
`unpaired` marker), `beatFor` SHALL return the same `shape` value for both.

**Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6**

## Schema requests

Items the viewer needs that the current export schema (`internal/export/schema.go`)
does not carry. The schema is not changed by this spec; these are recorded
for `recorder-and-verdict` or a future schema revision to consider.

1. **No explicit step/pairing-for-permission link.** `pairings` only links
   `PreToolUse`↔`PostToolUse`; there is no `permission_seq -> step` or
   `permission_seq -> pre_seq` link in the export. The viewer must infer the
   match by `tool_name` + deep-equal `tool_input` + `seq` ordering (Assumption
   A4), which is a heuristic, not a schema guarantee, and can mismatch when
   two concurrent tool calls share identical `tool_name`/`tool_input`.
   Permissions that match nothing are attached to the nearest preceding step
   and labelled "unmatched permission request".
2. **No raw old/new text for edits**, only the pre-computed unified `diff`
   string. `diff.js`'s `lineDiff` function cannot be exercised against real
   export data today (only against synthetic old/new text in its own tests)
   because the schema never gives the viewer two separate strings to diff —
   it only ever gives the already-diffed `diff` field.
3. **No per-event `size` or `truncated` flag on `tool_response`.** The viewer
   must measure string length itself to decide the 20,000-character split
   (Requirement 4.14); the schema does not say whether the stored string was
   already truncated upstream, so "full length" shown to the user is "full
   length of what is in this export," which may itself be a truncated upstream
   value with no way for the viewer to tell.
4. **No stable step identifier.** Steps are a viewer-side construct computed
   from `seqs`; there is no schema-level "step id" to use as a URL fragment or
   bookmark target across re-loads of the same export (not required by any
   requirement, but would help a future "link to this step" feature).
5. **`findings[].evidence` order is not documented as meaningful or
   meaningless.** The viewer renders finding evidence links in the array
   order given (Requirement 1.7) but the schema doc does not state whether
   that order carries intent (e.g. chronological, or "most relevant first").

## Assumptions

Consolidated from requirements.md (A1–A7) and this design, so every
assumption made across the spec is in one place.

- **A1.** The export holds one session. "More than one session" (Requirement
  6) means more than one export loaded in the page at once; the server serves
  a single `/export.json`.
- **A2.** Bundled samples are listed in `sample/index.json` next to
  `index.html`, an array of `{"label": string, "file": string}`. If missing,
  the viewer falls back to `sample/median-fix.export.json` alone.
- **A3.** In local mode, the viewer decides by the *result* of requesting
  `/export.json` (resolves with a valid export vs. rejects/invalid), not by
  hostname or any other signal.
- **A4.** A PermissionRequest event belongs to a step when its `tool_name`
  and `tool_input` equal those of the step's tool call (deep equality) and
  its `seq` lies between the step's first and last tool-event `seq`. For an
  unpaired `PreToolUse`, the permission must follow it with no other tool
  event of the same `tool_name`/`tool_input` in between. A PermissionRequest
  is never a Step. A permission matching no step is attached to the nearest
  preceding step (or the first step when none precedes it) and shown in that
  step's detail under the label "unmatched permission request". Its `seq` is
  kept in that step's `Step_Seqs`, so the partition guarantee (every `seq` in
  exactly one step, Requirement 10.10 / Property 1) holds for permissions
  too. Unknown event kinds are a separate case and fold into `"other"` steps
  (Requirement 9.7). An export with no non-permission events has no steps.
- **A5.** A cancelled edit is a Step of kind `edit` whose `PostToolUse` has
  `applied` false. The viewer does not parse `tool_response` to decide this.
- **A6.** A finding's `severity` values are `error`, `warning`, `note`.
  Findings are shown in the order given by the export.
- **A7.** Anything the viewer needs that the schema lacks is recorded under
  "Schema requests," not worked around by guessing.
- **A8 (design).** `diff.js`'s LCS-based `lineDiff` is implemented but, given
  Schema request #2, is only exercised today by its own unit/property tests
  and by any future schema field; the live detail-panel diff rendering path
  for this version of the export only ever parses the schema's pre-computed
  `diff` string into rows by line prefix (`-`/`+`/else), it does not run LCS
  against two full-text strings because the export never supplies both.
- **A9 (design).** The size cap for `lineDiff` (both line counts' product
  exceeding ~16M, i.e. roughly 4000×4000 lines) is a viewer-chosen number to
  bound worst-case O(N·M) memory/time in the browser; it is not derived from
  the schema or any requirement, and can be tuned later without a schema or
  requirements change.
- **A10 (design).** "Deep equality" for matching `tool_input` (A4) is
  structural JSON equality (same keys, same values, order-independent for
  object keys, order-dependent for arrays) after dropping top-level keys whose
  value is `null`, so a key Kiro omitted from the PermissionRequest equals the
  same key sent as `null` on the tool call — the schema stores `tool_input`
  as raw JSON and the viewer must parse and compare it this way since no
  canonical string form is guaranteed byte-identical between a `PreToolUse`
  and its matching `PermissionRequest`.
- **A11 (design).** The test suite has no dependency. The only `package.json` is `internal/viewer/js/package.json` (`{ "type": "module" }`), needed so Node 20 treats the `.js` modules as ES modules. It has no `dependencies` and no scripts, and browsers ignore it.
  It runs under plain `node --test`. Property-style tests use `node:test`,
  `node:assert`, and a hand-rolled seeded generator (mulberry32 in
  `test/rng.mjs`), at least 100 iterations per property, with the seed
  reported on failure.
- **A12 (design).** The viewer treats `telltale open`'s local mode and the
  static-demo mode as the same codebase with different *data sources* only;
  no `UA`/hostname branching exists anywhere in the code, per A3.
- **A13 (design).** Step display numbers (`stepNumber`) are 1-based and equal
  to position in the final step list; they are recomputed on every fold, not
  persisted, and are not the same thing as `seq` (Glossary's `Step_Seqs` is
  the set of raw `seq` values; `stepNumber` is the human-facing ordinal shown
  in accessible names and the evidence list).
