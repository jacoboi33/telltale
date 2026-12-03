# Implementation Plan: Heartbeat Viewer

## Overview

The viewer is built as plain HTML, CSS and ES modules under `internal/viewer/`. Pure modules (`validate.js`, `steps.js`, `format.js`, `beats.js`, `diff.js`, `story.js`) are written test-first with `node --test` and no dependencies. Property-style tests use the seeded mulberry32 generator in `internal/viewer/test/rng.mjs`, at least 100 iterations each, and put the seed in the assertion message. DOM modules are checked by the manual checklist in task 11.

Scope rule for every task: work stays inside `internal/viewer/` and `docs/`. Do not create or edit `internal/viewer/embed.go`. Do not change Go code or the export schema. Add no `package.json` except `internal/viewer/js/package.json` (`{ "type": "module" }` only, so Node 20 loads the `.js` modules as ES modules), no npm dependency, no framework and no build step.

Order: task 1 first, then each task after its dependencies (see the dependency graph). Tasks that edit the same file are in different waves. No task is optional.

## Tasks

- [x] 1. Shell, CSP, sample and test generator
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Create `internal/viewer/index.html` with `lang="en"`, a `title`, the CSP `meta` tag from design.md (default-src 'none', script-src/style-src/connect-src/img-src 'self', base-uri 'none', form-action 'none'), an empty skeleton of regions (status live region, alert region, verdict, trace, evidence, detail, picker), a link to `styles.css` and one `<script type="module" src="js/app.js">`. Use relative URLs only. No inline script or style.
  - Create `internal/viewer/js/package.json` (`{ "type": "module" }` only; see design A11), `internal/viewer/js/app.js` (stub that owns the state object from design.md and exports no DOM-wide globals), `internal/viewer/js/state.js`, and a minimal `internal/viewer/styles.css` (task 10 replaces it).
  - Create `internal/viewer/sample/median-fix.export.json` as a byte copy of `testdata/export/median-fix.export.json` and `internal/viewer/sample/index.json` listing it with a label.
  - Create `internal/viewer/test/rng.mjs` (mulberry32 plus `int`, `pick`, `lines` helpers) and `internal/viewer/test/rng.test.mjs` proving the same seed gives the same sequence.
  - _Requirements: 7.3, 7.4, 8.3, 8.12, 10.6, 10.7_

- [x] 2. Schema check, loader and loading/error states
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/validate.test.mjs` first: one example for each of: not valid JSON, missing members (names listed), unsupported version number N, non-numeric `schema_version`, empty `events`, out-of-order or duplicate `seq`, and a valid export. Check that `validate.js` returns result objects and never throws.
  - Create `internal/viewer/js/validate.js` (pure) to make the tests pass.
  - Create `internal/viewer/js/loader.js`: request `/export.json`, else `sample/index.json` (fall back to `sample/median-fix.export.json`), show "Loading session" in a polite live region, read local files with the File API only, and hand text to `validate.js`.
  - Create `internal/viewer/js/errors.js`: render every error with the exact messages from Requirement 9 in a `role="alert"` region as text, keep the previous session on screen for invalid files, and show the "No session loaded" instructions with the file picker and drop area when nothing loads. Label a bundled sample "Sample session".
  - Edit `internal/viewer/js/app.js` to call the loader on start and decide Local_Mode by the result of the `/export.json` request.
  - _Requirements: 7.4, 7.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.9, 9.10, 9.11, 10.1, 10.2, 10.6_

- [x] 3. Steps folding, pairing and evidence-to-step mapping
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/steps.test.mjs` and `internal/viewer/test/format.test.mjs` first. Examples: the `median-fix` fixture folds to exactly 8 steps; paired, unpaired-pre and unpaired-post steps; unknown kind becomes `other`; a pairing naming a missing `seq` is ignored and counted; permission matching by A4 and the nearest-preceding fallback; the evidence `seq` map including a `seq` that is in no step; `field()` fallback from post to pre; UTC-offset date formatting; the 20,000-character truncation at 19999/20000/20001.
  - **Property 1: Step partition** (seeded, 100+ iterations): every input `seq` appears in exactly one step's `seqs`, and no step has kind `permission`.
  - **Property 3: Permission attaches to exactly one step** (seeded, 100+ iterations).
  - Create `internal/viewer/js/steps.js` (fold, permissions, `Map<seq, stepIndex>`, `field`) and `internal/viewer/js/format.js` (both pure) to make the tests pass.
  - **Validates: Properties 1 and 3**
  - _Requirements: 1.9, 1.10, 4.8, 4.9, 4.11, 4.14, 9.7, 9.8, 10.9, 10.10, 1.6_

- [x] 4. Beat mapping and SVG heartbeat trace
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/beats.test.mjs` first: one example per row of the beat table in design.md (the eight shapes in Requirement 2.2 must be pairwise different), the gapped spike for an unavailable exit code, and the accessible name text such as "Step 3, test run, failed, exit code 1".
  - **Property 4: Beat shape is a pure function of step kind and outcome** (seeded, 100+ iterations).
  - Create `internal/viewer/js/beats.js` (pure) and `internal/viewer/js/trace.js`. The trace is built with `createElementNS` and `setAttribute` only, one focusable `button` per Beat, selection shown by `aria-pressed` plus an outline ring, role and accessible name with the step count and Verdict_Label, horizontal scroll inside its container, the selected Beat scrolled into view, the pulsing tail for UNVERIFIED and the flat tail otherwise, and the reduced-motion text.
  - Edit `internal/viewer/js/app.js` to mount and render the trace from state.
  - **Validates: Property 4**
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.14, 7.7, 9.6, 9.7_

- [x] 5. Line diff and detail panel
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/diff.test.mjs` first: examples for unchanged, add-only, remove-only, mixed hunks, the size-cap fallback, and parsing an export `diff` string into rows by `-`, `+` and other prefixes.
  - **Property 2: Diff reconstructs both sides** (seeded, 100+ iterations).
  - Create `internal/viewer/js/diff.js` (pure: `lineDiff` and the prefix parser).
  - Create `internal/viewer/js/detail.js`: fields per step kind, the "from Go's test cache" label, edit path and applied state, diff rows with leading `-`/`+` symbols, "unavailable" for null fields, owned and unmatched permissions with `seq` and `arrived_at`, "no result recorded" and "no start recorded", first and last `arrived_at`, raw `payload` and `tool_input` in a closed `details`, `tool_response` cut at 20,000 characters with a show-rest control and the full length, monospace with scrollable long lines. All values go in with `textContent`.
  - Edit `internal/viewer/js/app.js` to mount and render the detail panel.
  - **Validates: Property 2**
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 7.1, 7.2, 7.5_

- [x] 6. Verdict panel and findings
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Create `internal/viewer/js/verdict.js`: verdict block above trace and list, plain label text with an icon shape for each of the three values, the three phrases "the heart is at rest", "the heart is still beating" and "No file was changed", `verdict.summary`, an unknown-label note that keeps the rest of the page, session id, project, `first_seen` and `last_seen` with UTC offset, the not-sanitized note, the `redactions` count, and the "N pairing(s) ignored" warning. List findings numbered from 1 with `rule_id`, `severity`, `explanation` and one evidence link per `seq`; render an evidence `seq` that is in no step as plain text "event not in this export". Show "No findings" when empty. Set the document `title` to include the Verdict_Label.
  - Edit `internal/viewer/js/app.js` to add `selectFinding(n)` and render the verdict block. Evidence links call `select` for the owning step, and a finding marks its evidence Beats and rows with "finding N".
  - Extend `internal/viewer/test/steps.test.mjs` with the evidence-link lookup cases only if they are not already covered by task 3.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 3.3, 3.4, 7.1, 7.8, 7.9, 8.12, 9.8_

- [x] 7. Evidence list, selection and keyboard
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/nav.test.mjs` first for a pure `nav.js`: first, last, previous, next, next test run and next edit return the right index or `null`, and say when a control is disabled.
  - Create `internal/viewer/js/nav.js` (pure), `internal/viewer/js/evidence.js` (one row per Step with step number, `seq` range, type, command or path, outcome; the six labelled controls; the visible key legend) and `internal/viewer/js/keyboard.js` (single listener, key map from design.md, ignores text inputs, the raw disclosure and modifier keys).
  - Edit `internal/viewer/js/app.js` so the selection scrolls its row into view and is announced through a polite live region with step number, type and outcome. Every control works by keyboard with a visible focus.
  - _Requirements: 3.1, 3.2, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13_

- [x] 8. Story next-links
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/story.test.mjs` first: on the `median-fix` fixture, the start target, then "Next: the edit", then "Next: the rerun" select steps with `seq` 5, 10 and 13; no failing test gives no failing-test form; a later applied edit is required for "Next: the edit"; the UNVERIFIED form starts at the first evidence step of the first finding.
  - Create `internal/viewer/js/story.js` (pure).
  - Edit `internal/viewer/js/verdict.js` to add the "Follow the story" control and `internal/viewer/js/detail.js` to add the "Next: the edit" and "Next: the rerun" links. Edit `internal/viewer/js/app.js` only if wiring is missing.
  - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_

- [x] 9. Session picker, file picker and drag-and-drop
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Write `internal/viewer/test/sessions.test.mjs` first for a pure `sessions.js`: order by `first_seen` oldest first, same `session_id` told apart by `exported_at` and file name, valid files kept when others fail with one error per bad file.
  - Create `internal/viewer/js/sessions.js` (pure) and `internal/viewer/js/picker.js`: session picker (hidden for one session, listing `session_id`, Verdict_Label and `first_seen` otherwise, keyboard operable with an accessible name), the multi-file `.json` picker, the drop area, and the Sample switch built from `sample/index.json`. Choosing a session or sample resets the selection. Files are read with the File API and are never uploaded.
  - Edit `internal/viewer/js/app.js` for `addSessions` and `setActiveSession`.
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 7.6, 9.2, 10.3, 10.4, 10.5_

- [x] 10. Theme tokens, layout and reduced motion
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Replace `internal/viewer/styles.css` with the full stylesheet: the colour tokens from design.md, floorboard and paper surfaces from gradients and borders only, a typewriter-style heading stack and monospace evidence stack, no web fonts, images or external CSS, the single epigraph "It is the beating of his hideous heart!" in `index.html` text, 2 px or thicker focus outlines, shape and text cues beside every colour, muted "unavailable" style at 4.5:1, a single column under 700 px, no horizontal page scroll at 1280 px and 390 px, and one `prefers-reduced-motion: reduce` block that removes all animation and transition.
  - Edit `internal/viewer/index.html` only to add the epigraph element and any class hooks the earlier tasks left out. Add no inline style.
  - Add a small check to `internal/viewer/test/theme.test.mjs` that reads `styles.css` as text and asserts that every token in the design table is defined, no `url(` and no `@import` appear, and the reduced-motion block exists.
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 2.11_

- [x] 11. Manual browser checklist and static safety check
  - Stays inside `internal/viewer/` and `docs/`. No `embed.go`, no Go changes, no schema changes.
  - Create `docs/viewer-checklist.md` with checkable steps for: layout at 1280 px and 390 px (no page scroll, no clipped text, trace scrolls inside its box); the keyboard map and visible legend; reduced motion on and off; the no-colour check (greyscale or forced-colour view, the eight Beat shapes still tell apart, verdict and diff lines still readable); CSP and no-network check (DevTools network tab shows only `/export.json`, `sample/index.json` and files under `sample/`, no CSP violation, no inline script or style); loading and error states (no session, invalid JSON, not an export, wrong version, empty events, out-of-order events, unsanitized export note); the three-click story on the sample (seq 5, 10, 13); the session picker with several files; Firefox, Chrome and Safari without console errors; and a `file:` open note.
  - Create `internal/viewer/test/safety.test.mjs` that reads every file under `internal/viewer/js/` and `index.html` as text and fails on `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(`, `new Function`, string-argument `setTimeout`/`setInterval`, `fetch(` with an absolute `http` URL, `unsafe-inline`, and any `style=` attribute or `<style` block.
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 8.8, 8.10, 10.7, 10.8, 10.9_

## Notes

- Each task writes its pure module's test first or together with it. A task is done when `node --test internal/viewer/test/*.test.mjs` passes after its last edit.
- Property tests are part of their module's task, not separate tasks, so none are marked optional.
- Dependency order: 1 → 2 and 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11. Tasks 2 and 3 are independent of each other. The remaining tasks run one after another because each edits `app.js`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7"] },
    { "id": 6, "tasks": ["8"] },
    { "id": 7, "tasks": ["9"] },
    { "id": 8, "tasks": ["10"] },
    { "id": 9, "tasks": ["11"] }
  ]
}
```
