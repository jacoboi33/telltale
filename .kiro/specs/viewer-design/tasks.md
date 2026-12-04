# Implementation Plan: Viewer Design

## Overview

The redesign is built in `internal/viewer/` in nine tasks. The pure parts come first and are written test-first with `node --test`: waveform points and path assembly (`ecg.js`), row text and the unavailable rule (`rows.js`), duration in words (`format.js`), and the verdict and story models. The page shell and stylesheet come next, then each DOM module on top of the pure results. The last task updates `docs/viewer-checklist.md` and runs everything.

Run the tests from the repository root:

```
node --test internal/viewer/test/*.test.mjs
go test ./...
```

Property-style tests use the seeded `mulberry32` generator in `internal/viewer/test/rng.mjs`, at least 100 iterations each, with the seed in the assertion message. DOM modules have no automated browser test; they are checked by `docs/viewer-checklist.md` (task 9) and by the static checks in `safety.test.mjs` and `theme.test.mjs`.

Scope rule for every task: work stays inside `internal/viewer/` and `docs/`. Do not create or edit `internal/viewer/embed.go`. Do not change Go code or the export schema. Add no framework, no build step, no npm dependency, no web font, no CDN and no inline `style` attribute or `<style>` element.

Rule for existing tests: every existing test keeps passing, or is updated in the same task with the reason given in that task (the full list is in design.md, "Existing tests that must change, and why"). A task is done when `node --test internal/viewer/test/*.test.mjs` and `go test ./...` pass after its last edit.

Order: tasks 1, 2 and 3 touch different files and can run in either order. Task 4 follows them. Tasks 5 to 8 each edit `app.js` or `styles.css`, so they run one after another. Task 9 is last.

## Tasks

- [x] 1. Row text, chips, unavailable rule and duration in words (pure)
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Write `internal/viewer/test/rows.test.mjs` first. Examples on the `sample/median-fix.export.json` fixture folded with `foldSteps`: the prompt row text is the prompt's first line; the two test runs have prefix `cd ... && ` and text `go test ./...`; the read and the edit show `mathx/median.go` with project dir `/work/toy-go`; start, stop and end rows have empty text; chips are `failed (exit 1)`, `passed`, `applied`, none for prompt, read, start, stop, end. Further examples: a path outside the project dir stays as recorded; a null project dir leaves paths as recorded; `cd "my dir" && make` and `cd a && cd b && x` shorten only the leading `cd`; a guard message `"Edits came after the last test. Run the tests."` gives the first sentence; a command with no exit code and a post event gives the chip `exit unavailable`; an unpaired pre gives `no result recorded`; `is_cached` adds the chip `cached`; `titleFor` gives `Step 5 · Edit · mathx/median.go`; `namedFindings` returns the findings whose `rule_id` appears in a message.
  - **Property 8: Unavailable only where Kiro could have sent a value** (seeded, 100+ iterations): random steps of every kind with random null fields; `unavailableFields` is empty for prompt, start, stop, end and other, and lists exactly the null expected fields for the other kinds; no chip or primary text contains "unavailable" unless the list is not empty.
  - **Property 9: Primary text rules** (seeded, 100+ iterations): prompt text has no newline and is a prefix of the first line; `relativePath(dir + '/' + p, dir) === p`; `prefix + text` rebuilds the command with its leading `cd … &&` replaced.
  - Create `internal/viewer/js/rows.js` (pure, no DOM): `relativePath`, `splitCd`, `firstLine`, `firstSentence`, `primaryText`, `chipsFor`, `isExpected`, `unavailableFields`, `titleFor`, `namedFindings`, `rowViewModel`, using `field` from `steps.js`.
  - Extend `internal/viewer/test/format.test.mjs` first, then add `durationWords` and `formatClock` to `internal/viewer/js/format.js`. Examples: 10.567 s gives `10 seconds`; 125 s `2 minutes 5 seconds`; 3780 s `1 hour 3 minutes`; 3600 s `1 hour`; 90000 s `1 day 1 hour`; 1 s `1 second`; 0.4 s `under a second`; last before first, null and a bad string give `null`; `formatClock` gives `HH:MM:SS` for a valid time and `null` otherwise.
  - **Property 10: Duration in words is exact to its unit** (seeded, 100+ iterations).
  - Do not change `evidence.js` or any DOM module in this task: `rowViewModel` is new and unused until task 8, so the page keeps working.
  - **Validates: Properties 8, 9 and 10**
  - _Requirements: 2.14, 2.18, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 5.16, 5.17, 6.2, 6.6, 6.12, 6.13_

- [x] 2. Waveforms, path assembly and the shape table (pure)
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Write `internal/viewer/test/ecg.test.mjs` first, from the table in design.md ("Waveforms"): one example per shape id checking its exact point list; the 16 Step shapes plus `tail-beat` and `tail-rest` are pairwise different (points and marks); every waveform starts at `[0,0]`, ends at `[84,0]`, has non-decreasing `x` in `[0,84]`, `y` in `[-90,54]` and no gap on its first point; the height ordering, the dip depths, the single gap of `test-unknown`, the down-then-up order of `edit-applied` and the gap points of `edit-cancelled` (Property 5); `assemble` on the 8 sample shapes with a `rest` tail of 3 gives width `924`, first point `(0,100)`, last point `(924,100)`, the `d` string starts with `M0,100`, and one `M` plus the number of gap points; `tailSlotsFor(1240, 8)` is 7 and `tailSlotsFor(300, 8)` is 3; `scrollLeftFor` returns the current value for a visible slot and a centred value (never below 0) for a hidden one.
  - **Property 1: The ECG path never moves left** (seeded, 100+ iterations, random shape lists and tail kinds).
  - **Property 2: One path element, gaps are the only breaks** (seeded, 100+ iterations).
  - **Property 3: Waveforms are pairwise different** and **Property 4: Waveforms are well formed**.
  - **Property 5: Heights follow the story**.
  - **Property 7: The tail always reaches the edge** (seeded, 100+ iterations over widths and step counts).
  - Create `internal/viewer/js/ecg.js` (pure): constants, `WAVES`, `TAIL_SHAPES`, `waveFor`, `tailSlotsFor`, `assemble`, `scrollLeftFor`.
  - Extend `internal/viewer/test/beats.test.mjs` first, then edit `internal/viewer/js/beats.js`: add shapes `command-fail` and `guard` to the table and to `SHAPES`; `beatFor` returns `wave` (from `waveFor`), `tag` and `glyph` in addition to everything it returns today; label `guard` for kind `guard`. Keep `parts` and `BEAT_VIEWBOX` for now so `trace.js` keeps working until task 7. Update, with the reasons in design.md: Property 4 of the heartbeat-viewer spec now expects `command-fail` for a command with a non-zero exit code and includes the `guard` kind. Add **Property 6: Shape is a pure function of kind and outcome** over `wave`, `tag` and `glyph`.
  - Edit `internal/viewer/js/steps.js`: add `'guard'` to `STEP_KINDS`. Add one example to `steps.test.mjs` that kind `guard` with `hook_event_name` `TelltaleGuard` stays `guard`, while `mystery` and `weird` still become `other`.
  - **Validates: Properties 1, 2, 3, 4, 5, 6 and 7**
  - _Requirements: 4.2, 4.3, 4.4, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16, 4.17, 4.18, 4.19, 4.20, 4.21, 4.22, 4.23, 4.24, 4.25, 4.26, 4.33, 10.9_

- [x] 3. Verdict, facts and story models (pure)
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Extend `internal/viewer/test/verdict.test.mjs` first. Update the phrase test: `NO_CHANGES` now reads `nothing was changed` (Requirement 2.4; the old text was "No file was changed"). Add examples: `stampWord` is `VERIFIED`, `UNVERIFIED`, `NO CHANGES`, and the received text for an unknown label; `factsModel` on the sample gives `toy-go` (title `/work/toy-go`), `sess_bb0504ed` (title the full id), a start time with a UTC offset, `10 seconds`, `8`, `2 (1 passed, 1 failed)`, `1 (1 applied, 0 cancelled)`; a null `cwd` or `first_seen` gives `null` values; a test run without an exit code adds `, 1 unknown`; `verifiedLine` on the sample gives step numbers 5 and 6 and returns `null` when the last test run failed or no applied edit exists; `isLocalHost` is true for `localhost`, `127.0.0.1`, `[::1]` and false for `example.com`; `unsanitizedPlacement(true, 'example.com')` is `top`, with `localhost` is `footer`, and `unsanitizedPlacement(false, …)` is `none`.
  - **Property 12: Flags only for cited steps** (seeded, 100+ iterations): `flagsFor` flags a step only if it holds evidence of an `error` finding or of the active finding, and flags all of those.
  - Edit `internal/viewer/js/verdict.js`: change `VERDICT_PHRASES.NO_CHANGES`; add `stampWord`, `facts`, `noFindingsLine`, `unsanitized`, `severityClass` to `verdictModel`; add `factsModel`, `verifiedLine`, `flagsFor`, `isLocalHost`, `unsanitizedPlacement`. Keep every existing export and field. Do not change `render` yet.
  - Extend `internal/viewer/test/story.test.mjs` first, then add `storySteps` to `internal/viewer/js/story.js`: on the sample it returns the steps with seq 5, 10 and 13; it returns `null` for an UNVERIFIED session and when no failing test run exists.
  - **Property 11: The story stepper is ordered** (seeded, 100+ iterations).
  - **Validates: Properties 11 and 12**
  - _Requirements: 2.2, 2.4, 2.6, 2.8, 2.9, 2.13, 2.14, 2.15, 2.16, 2.17, 2.18, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 4.29, 4.30, 7.3, 7.4_

- [x] 4. Page shell, tokens and base stylesheet
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Update tests first. `theme.test.mjs`: read the token block from `.kiro/specs/viewer-design/design.md` ("## Colour and type tokens") instead of the heartbeat-viewer design, expect 18 colour tokens, and rename the verdict selectors to `.stamp--verified`, `.stamp--unverified`, `.finding--active`, `.diff-row--add`, `.diff-row--remove`, `.evidence-row--selected` (reason: the token table moved to this spec and the `.verdict-head--*` classes are gone). Keep the other theme tests as they are: no `url(`, `@import` or `@font-face`; one reduced-motion block that removes animation and transition and every `animation:` and `transition:` declaration before it; heading and mono stacks; focus outline of at least 2 px; `@media (max-width: 699px)`; `.unavailable` muted by token; the exact single epigraph. `shell.test.mjs`: add checks for the favicon `link` (`rel="icon"`, `href="favicon.svg"`), the `h1` text `Tell-Tale`, the tagline, the footer sentence, and the elements `#band`, `#dropveil`, `#warning`, `#empty`, `#footer-note`; check that `drop-area` no longer appears; keep the CSP, no-inline-style and sample-copy tests unchanged. Add a test that `favicon.svg` exists, starts with `<svg`, and has no `<script`, `style=` or `href`.
  - Create `internal/viewer/favicon.svg`: 32 × 32 viewBox, rounded square in `#0d0a07`, a baseline in `#ece3d0` with one small beat, a small heart in `#ff5c4d` on it.
  - Rewrite `internal/viewer/index.html` to the outline in design.md: same CSP `meta` (unchanged), `lang="en"`, title, favicon link, drop veil, warning bar, header with `h1.wordmark`, tagline and `#picker`, `main` with the existing live regions, `#empty`, `section#band` (hidden) holding `#verdict` and the static epigraph and its attribution, `section#trace`, `.columns` with `#evidence` and `#detail`, the footer with the fixed sentence and `#footer-note`, and the one module script. Keep every existing id. No inline style or script.
  - Rewrite `internal/viewer/styles.css`: the `:root` token block exactly as in design.md; page background with floorboard seams; `.wrap` (max 1240 px, centred); panels; buttons (transparent, 1 px `--control` border, lit on hover); `:focus-visible` outline 3 px `--focus`; `.visually-hidden`; `.unavailable`; `.mono`, `.mono-inline`; chips; the header, footer, drop veil and warning bar; the two breakpoints (`max-width: 699px` and `min-width: 1000px`); body and code sizes (16 px, 13.5 px); the single `@media (prefers-reduced-motion: reduce)` block at the end. Styles for the band, monitor, evidence and detail come in tasks 6 to 8. The page stays usable (old class names unstyled) between tasks.
  - Edit `internal/viewer/js/app.js` only to show and hide `#band` and to pass nothing new yet. No other behaviour change.
  - _Requirements: 7.1, 7.9, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 9.6, 10.4, 10.11_

- [x] 5. Header tools, page-wide drop, footer and warnings
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Edit `internal/viewer/js/picker.js`: remove `label.drop-area`; build the Open export `button` and the hidden multi-file `input` (accept `.json,application/json`); keep the sample and session selects (same ids, labels and option text) and the `renderNoSession` notice, now mounted into the third `mount` argument when it is given; add the page-wide drag listeners on `document` described in design.md ("`picker.js` page-wide drop"): veil only for drags that carry files, depth counter, `preventDefault` on drop of files, files handed to `handlers.onFiles`, input cleared after use.
  - Edit `internal/viewer/js/verdict.js` `mount` and `render` minimally to fill `#footer-note` (redactions count, the unsanitized notice on localhost, the "N pairing(s) ignored" warning) and `#warning` (unsanitized notice when not on localhost), using `unsanitizedPlacement` and the existing model strings. Remove the sanitized and pairings notes from the verdict block so they appear in no other place.
  - Edit `internal/viewer/js/app.js`: pass `el('empty')` to `picker.mount`; pass `location.hostname` to `verdict.render`.
  - Style the header tools, selects, Open export button, drop veil, warning bar, footer and footer note in `styles.css`.
  - Checklist-visible behaviour (checked in task 9): Open export opens the picker; dropping a file anywhere loads it; dragging text shows no veil; a non-localhost unsanitized export shows the warning bar at the top and a localhost one shows the footer note.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 10.6, 10.7, 10.8_

- [x] 6. Verdict band: stamp, facts, findings and story stepper
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Rewrite the DOM part of `internal/viewer/js/verdict.js` `render` to the outline in design.md: `.stamp` with the existing `iconSvg` and `strong.stamp-word` (`stampWord`), `verdict-phrase`, `verdict-summary`, the unknown-label note, the `dl.facts` grid from `factsModel` (value `unavailable` in `.unavailable` when `null`, `title` attributes, Copy button hidden when `navigator.clipboard` is missing), the stepper from `storySteps` (`ol.story-stepper`, three buttons labelled "1 The failing test", "2 The edit", "3 The passing rerun", `aria-current="step"` on the part whose step is selected), the no-findings line with two `button.step-link` links from `verifiedLine`, and one `li.finding` per finding with "Finding N", `rule_id`, explanation, severity chip, evidence links (plain text "event not in this export" for a seq in no Step) and "Show the evidence" (`handlers.onFinding`); "Clear finding" while a finding is active; the focus restore of the finding button stays. Every string goes in with `textContent`.
  - Edit `internal/viewer/js/app.js`: add the `onStoryStep` handler (`select(index)`) and the Copy handler (clipboard write, announce "Session id copied" in `#announce`); keep `followStory`, `selectFinding` and `selectEvidence`. `state.js` is unchanged.
  - Style the band in `styles.css`: two-column grid (stamp column left, facts right), the stamp (double border, `rotate(-2deg)`, 56 px word, 36 px below 700 px), tones for verified, unverified and no-changes, the slow glow keyframes for UNVERIFIED (declared before the reduced-motion block), facts grid, finding cards, severity chips, stepper, step links, epigraph and attribution (small italic, band bottom), and the narrow rules (one column, facts in two columns of small items).
  - Update `verdict.test.mjs` only if a model field it checks was renamed in task 3 (none expected).
  - _Requirements: 2.1, 2.3, 2.5, 2.7, 2.10, 2.11, 2.12, 2.19, 2.20, 2.21, 2.22, 2.23, 2.24, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 9.1, 9.2, 9.3, 10.3, 10.13_

- [x] 7. Heart monitor
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Rewrite `internal/viewer/js/trace.js` as the heart monitor, built with `createElement`, `createElementNS` and `setAttribute` only: panel head with "● REC" and `formatClock(first_seen)`; `.monitor-scroll` and `.strip`; `svg.ecg` with `defs` (the tone gradient with two `stop`s per slot, the fade mask for a rest tail), `g.ecg-marks` (guard hearts and rings, other dots), `path.ecg-line#ecg-path` from `assemble(...).d`, and `path.ecg-beat` from `tailD` for UNVERIFIED; one `button.slot` per Step (`aria-pressed`, `aria-label` from `beatFor(step).accessibleName` plus `, finding N` per flag from `flagsFor`, `.slot-flags`, `.tick` with number, `tag` and `glyph`); `.tail-cell` children with the "still beating" or "at rest" label; `.trace-note` with `tailFor().text` under the panel. Build once per `{session, tailSlots, verdictLabel}` and update `aria-pressed`, flags and labels in place; add `ecg--draw` only on the first build for a session and remove it on `animationend`; use `scrollLeftFor` when the selection changes; a `ResizeObserver` on `.monitor-scroll` recomputes `tailSlotsFor` and rebuilds without the draw animation; add `strip--long` above 150 slots. The group role and accessible name still come from `traceLabel`.
  - Edit `internal/viewer/js/beats.js` to remove `parts` and `BEAT_VIEWBOX`. Update `beats.test.mjs` in the same task: remove the `parts` assertions that task 2 left in place, with the reason that the icon drawings no longer exist.
  - Edit `internal/viewer/js/app.js` only if the trace needs new state (it should not).
  - Style the monitor in `styles.css`: glass with grid gradients, bezel, 240 px panel, `.monitor-scroll`, fixed 84 px `.slot` and `.tail-cell`, tick labels, flags, hover and focus-visible light, selected background with corner brackets, tone classes for the gradient stops, line stroke glow, guard heart and ripple rings, other dots, tail label colours, and the keyframes (`ecg-reveal`, `heartbeat`, ripple) declared before the reduced-motion block. The narrow rules keep the height and scroll sideways.
  - _Requirements: 4.1, 4.2, 4.5, 4.6, 4.7, 4.20, 4.21, 4.23, 4.24, 4.25, 4.27, 4.28, 4.29, 4.30, 4.31, 4.32, 4.33, 4.34, 4.35, 9.4, 10.5, 10.10, 10.12_

- [x] 8. Evidence list and detail panel
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Update tests first. In `nav.test.mjs` remove the two `rowModel` tests and keep the `announcement` test (reason: rows are now built by `rowViewModel`, tested in `rows.test.mjs` in task 1; they no longer show `seqRange` or a raw subject). In `detail.test.mjs` add: the `guard` kind shows `message`; diff rows carry `meta` (true for a `@@` line and for `---`/`+++` before the first hunk, false for real context lines and for a `---` line inside a hunk); the other `detailModel` examples stay as they are.
  - Edit `internal/viewer/js/detail.js`: add `FIELDS.guard` and `meta` on diff rows; rewrite `render` per design.md ("Detail panel models"): title from `titleFor` with chips, the main block per kind (diff block with gutter and tints, terminal block with the existing "Show the rest" control, quotation, heart's-voice quotation with the named findings as buttons, read output, reason), the prominent "Next: the edit" and "Next: the rerun" buttons, the single closed `details.raw[data-raw-disclosure]` "Record details", and the placeholder "Select a step to see what it did." The Unavailable_Word appears only through `isExpected`.
  - Edit `internal/viewer/js/evidence.js`: remove `rowModel`; build rows from `rowViewModel(step, session.export.session.cwd)`; the toolbar buttons with a small SVG icon and text and the key or keys from `KEY_LEGEND` in `title`; the one key hint line "Keys: arrows or j/k to step, t next test, e next edit"; keep `announcement`, the focus restore of a toolbar button, the finding mark text from `findingMarks` and scroll-into-view of the selected row. `keyboard.js` and `nav.js` are not edited.
  - Style the evidence panel and detail panel in `styles.css`: toolbar, rows with the selected left bar and lit background, chips by tone, the two columns (42% / 58%) at 1000 px and up, the sticky detail with its own max height, `pre.diff` with red and green tinted rows and a muted header, `.terminal`, quotations, the heart's-voice quotation, the `details` styling, the narrow rules (one column, detail in normal flow), and a last check pass over the whole stylesheet at 1400, 1280 and 390 px.
  - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 5.16, 5.17, 5.18, 5.19, 5.20, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.13, 6.14, 9.5, 9.6, 10.1, 10.2, 10.12, 10.13_

- [x] 9. Checklist update and final verification
  - Stay inside `internal/viewer/` and `docs/`; do not create or edit `embed.go`.
  - Edit `docs/viewer-checklist.md` to match the new page, keeping every topic that `safety.test.mjs` looks for (1280 px, 390 px, Keyboard, legend, reduced motion, greyscale, Content-Security-Policy, `sample/index.json`, No session loaded, not valid JSON, not a Tell-Tale export, Unsupported export version, no events, out of order, not sanitized, seq 5, seq 10, seq 13, session picker, Firefox, Chrome, Safari, `file:`). Update, do not delete, these items: section 1 gets 1400 px, the 1240 px content width, the one-line header, the verdict band visible without scrolling, the monitor keeps its height and scrolls inside its panel at 390 px, detail sticky at 1400 px; section 2 refers to the toolbar, Slots and rows, and "the key hint line (the former key legend) lists every key" with Home and End in the First and Last button titles; section 3 covers the stamp glow, the drawing animation, the beating tail and the guard ripples; section 4 covers the shapes of the monitor (prompt, read, command, command with non-zero exit, passing, failing and unknown-exit test run, applied and cancelled edit, stop, guard, other) in greyscale; section 5 adds `favicon.svg` to the allowed requests; section 6 changes the drop-area wording to the Open export button and the page-wide drop veil, and the unsanitized check to the footer note on localhost and the top bar elsewhere; section 7 keeps seq 5, 10, 13 and adds the stepper; add checks for: no "unavailable" on prompt, start, stop and end rows; a command without an exit code shows "exit unavailable"; the long-session scroll and selected-slot scroll; a hand-edited export with a `guard` event (kind `guard`, `hook_event_name` `TelltaleGuard`, a `message`) shows the heart glyph, its row and its quotation; the copy button; Open export; the drop veil. Keep the run record table.
  - Run `node --test internal/viewer/test/*.test.mjs` and `go test ./...` from the repository root; both must pass. Run `gofmt -l .` and expect no output.
  - Serve with `python3 -m http.server -d internal/viewer 8000` and walk the checklist once at 1400 px, 1280 px and 390 px; fill one row of the run record.
  - _Requirements: 8.4, 8.5, 9.6, 10.1, 10.2, 10.3, 10.4, 10.6, 10.10, 10.11, 10.13, 10.14, 10.15_

## Amendment tasks, 2026-12-02

Tasks 10 to 17 follow Requirements 11 to 17 and the design section "Amendments, 2026-12-02". The same scope rule holds for each: work stays inside `internal/viewer/` and `docs/`; do not create or edit `internal/viewer/embed.go`; no inline `style`, no `<style>`, no inline script, no `element.style` call; every string goes in with `textContent` or an attribute value. Each task writes its tests first and is done when `node --test internal/viewer/` and `go test ./...` pass after its last edit. Each task is one commit with a message that starts "kiro: viewer-design task N:".

- [x] 10. Outcome and change model, and the new waveforms (pure)
  - Create `internal/viewer/test/fixtures.mjs` (`withOutcomes`, `loadSample`) and the hand-written exports under `internal/viewer/test/fixtures/`: `change-by-command.export.json` (a failing test, then `sed ... && go test ./...` that passes and changes `mathx/median.go`), `masked-failure.export.json` (exit code 0, outcome failed; a plain command change of two files; a test run with outcome null), `tracking-limited.export.json` (findings `TEST_ORDER_UNKNOWN` and `CHANGE_TRACKING_LIMITED`, a command change with `changed_files` null) and `sanitized.export.json` (`cwd` `$PROJECT`, a guard event). Move the existing tests that read the sample to `withOutcomes` (reason in design.md).
  - Write `outcome.test.mjs` first: one example for each row of the `outcome.js` table, including a missing member, an unknown outcome string, a command change read from the post event only, and an unpaired pre.
  - Extend `ecg.test.mjs` first: exact points and tones of the five `change-*` shapes; they are pairwise different from all other shapes; **Property 16**.
  - Extend `beats.test.mjs` first: shape by outcome (`passed`, `failed`, `null`, masked failure), the combined shapes, `changed`, accessible names with `result unavailable` and `changed N files`.
  - Create `internal/viewer/js/outcome.js`. Add `tones` support and the five shapes to `ecg.js`. Edit `beats.js` (`shapeOf`, `glyphOf`, `outcomeText`, `changed`).
  - **Validates: Properties 13 (shape, glyph, name) and 16**
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.6, 11.8, 12.6, 12.7_

- [x] 11. Rows, facts, verdict line, story and navigation on outcomes and changes (pure)
  - Extend tests first: `rows.test.mjs` (chips for passed, failed, masked, null outcome, `changed 1 file`, `changed N files`, `changed files unavailable`, `unavailableFields` with `test_outcome`, the guard title; Property 8 updated), `verdict.test.mjs` (`changes` fact, outcome counts, `verifiedLine` with `same`), `story.test.mjs` (the three plans, the one-part plan, `nextEditLink`, `nextRerunLink`, Property 11 updated), `nav.test.mjs` (**Property 14**: `e` stops on Command_Changes).
  - Edit `rows.js`, `verdict.js`, `story.js` and `nav.js` to use `outcome.js`. `verdict.js` render shows the combined "also ran the tests" line.
  - **Validates: Properties 13 and 14**
  - _Requirements: 11.1, 11.3, 11.4, 11.7, 11.9, 12.1, 12.2, 12.3, 12.4, 12.8, 12.9_

- [x] 12. Step numbers for people
  - Extend `verdict.test.mjs` first: evidence entries carry `stepNumber` and `label`; a finding that cites seqs 5 and 6 of one Step shows one link; a seq in no Step is `event not in this export`; **Property 18**.
  - Edit `verdict.js` (model and `evidenceNode`) to show "Evidence: step N". Search every DOM module for `seq`, `title` and `aria-label` and confirm that only Record_Details shows a seq; add a static test in `safety.test.mjs` that fails when a DOM module other than `detail.js` builds visible text with `seq`.
  - _Requirements: 13.1, 13.2, 13.3, 13.4_

- [x] 13. Samples, project placeholder, session switch and width
  - Extend tests first: `loader.test.mjs` (a missing sample file is skipped with one warning and not listed; an invalid one too; the first readable one loads; descriptions are carried), `errors.test.mjs` (`sourceNote`), `shell.test.mjs` (three entries in order with the exact labels and descriptions; keys `description`, `file`, `label`; first file is `median-fix.export.json`), `verdict.test.mjs` (`$PROJECT` gives `hidden: true`; `$PROJECT/sub` gives `sub`), `sessions.test.mjs` (the session switch shows for two sessions and not for one, via a pure `showSessionSwitch`), `theme.test.mjs` (`max-width: 1320px`), `safety.test.mjs` (`1320 px`).
  - Edit `loader.js`, `errors.js`, `app.js`, `picker.js`, `sessions.js`, `verdict.js`, `styles.css` (`.wrap`, `.hidden-value`) and `sample/index.json`. Do not create the other sample files.
  - _Requirements: 16.1, 16.2, 16.3, 17.1, 17.2, 17.3, 17.4, 17.5_

- [x] 14. Heart monitor strip: layout, scrollbars and labels
  - Extend `ecg.test.mjs` first: `layoutFor` examples and **Property 15**; `assemble` with a slot width of 132 and a beat width; `tailSlotsFor` and `scrollLeftFor` updated (design.md).
  - Extend `theme.test.mjs` first: `.tick-kind` is 11 px with letter-spacing, `.tick-num` is 13 px, `scrollbar-width: thin`, `scrollbar-color` from tokens, `::-webkit-scrollbar` rules, `color-scheme: dark`, `.slot` has `max-width: 132px`, no fixed height on `.monitor-scroll`.
  - Edit `ecg.js` (`layoutFor`, stretch, `TAIL_MIN_SLOTS` 4), `trace.js` (single `.tail`, pencil span, measured width, SVG-only rebuild on resize) and `styles.css` (strip flex rules, label row, scrollbars on every scrolling box).
  - Check in Chrome at 1400, 1280 and 390 px with a short and a long session: no scrollbar for a short one, a dark thin scrollbar under the labels for a long one.
  - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 12.7_

- [x] 15. Detail panel
  - Extend `detail.test.mjs` first: `parseOutput` examples and **Property 17**; `detailModel` gives `output`, `maskedFailure`, `changedFiles`, `toolResponse`; the guard title (also in `rows.test.mjs`).
  - Edit `detail.js` (guard title and note, output unwrapping, masked-failure line, "Files changed by this command", raw `tool_response`, no "Next: the rerun" on a test-run change) and `rows.js` (`titleFor` for guard), and style the new blocks.
  - _Requirements: 11.5, 12.4, 12.5, 12.10, 15.1, 15.2, 15.3, 15.4_

- [x] 16. Initial selection
  - Extend `story.test.mjs` first: `initialSelection` for UNVERIFIED (error finding, then first finding, then 0), VERIFIED (story, then last change, then 0), NO_CHANGES, an unknown label and no Steps.
  - Edit `story.js` and `app.js` (`setActiveSession`). The placeholder shows only when there are no Steps.
  - _Requirements: 15.5, 15.6_

- [x] 17. Checklist and final verification
  - Edit `docs/viewer-checklist.md` for Requirements 11 to 17 and keep every topic `safety.test.mjs` looks for.
  - Run `node --test internal/viewer/`, `gofmt -l .`, `go vet ./...` and `go test ./...`. Walk the checklist once in Chrome with the fixtures at 1400, 1280 and 390 px.
  - _Requirements: 14.6, 16.3, 17.3_

- [x] 18. Samples are exactly the three files `sample/index.json` lists
  - Tests first: `loader.test.mjs` (no hard-coded sample name: a missing or unparseable index gives no sample and `none: true`; the first readable listed file loads), `shell.test.mjs` (the first entry is `proven.export.json`; the byte-copy test is removed), new `samples.test.mjs` (`sample/` holds only `index.json` and the listed files; each listed file validates, has `sanitized: true` and no `/Users/` or `/home/`; `proven` is VERIFIED, `untested` is UNVERIFIED with `NO_TEST_RUN`, `caught` is VERIFIED with a guard event before a passing test run; one test fails with "sample needs re-export with telltale <version>" while a sample has no `step` or `guard` member).
  - Remove `sample/median-fix.export.json` and `FALLBACK_SAMPLE` from `loader.js`. `testdata/export/median-fix.export.json` stays as the recorder's golden file; `projectsessions.test.mjs` reads the legacy fixture.
  - The samples are re-exported by the recorder from the original recordings and are never edited by hand. The "step and guard members" test fails until that is done.
  - **Done when:** `node --test internal/viewer/` passes except the re-export test, which is named in the final report.

- [x] 19. Viewer: step numbers come from `event.step`
  - Tests first: when every event of an export has an integer `step`, `foldSteps` numbers its Steps with it; one event without an integer `step` (or a number below 1) makes the viewer number the whole export itself, as it does for older exports; a test that the two agree on the recorder's golden file and on all three samples (a sample without `step` is skipped there, and `samples.test.mjs` reports it). Evidence links keep resolving a seq to its Step, so they show the recorder's number without reading `evidence_steps`; the test checks that `evidence_steps` equals what the viewer derives.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 20. Viewer: the story of a caught session
  - Tests first: with `verdict.guard` not null the verdict band tells the caught story; the stepper is "1 The change -> 2 Tell-Tale speaks -> 3 The tests run" (two parts when `answered_by_step` is null); "Next: ..." follows it; the guard is selected on load; the badge "caught at the door" shows under the stamp only when the guard is answered; a test over the caught sample (skipped while the sample has no `guard` member).
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 21. Session switcher only for more than one session
  - Tests first (`sessions.test.mjs`): `switchSample` replaces the loaded sample and keeps opened files; after switching samples three times one session is loaded and `showSessionSwitch` is false; with an opened file and a sample it is true.
  - Edit `sessions.js` and `app.js` (`chooseSample` replaces instead of adding).
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 22. Start guard for the page
  - Tests first: a classic `js/boot.js` loaded with `defer` and no module; after 4 seconds it writes "The viewer did not start. Reload the page." into the main area unless `<html data-telltale-started>` is set; `app.js` sets it at start; "Loading the session..." shows until the first render; CSP unchanged.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 23. Static mode: the loader skips `/export.json` and `/sessions.json`
  - Tests first: with `<meta name="telltale-mode" content="static">` present the loader makes neither request and goes to the samples; without it nothing changes.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 24. Footer wording for the redaction count
  - Tests first: sanitized gives "Sanitized export: N redactions." (singular for 1); unsanitized on localhost gives "Unsanitized export from this machine."; the warning for unsanitized and not localhost is unchanged.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 25. The page does not move on its own (V1)
  - Tests first: pure `scrollIntoStrip` and selection helpers: selecting a step by any means returns a strip scroll offset and a list scroll offset and never asks the window to scroll; the stylesheet gives the evidence list and the detail panel `max-height: min(72vh, 760px)` with `overflow: auto` and the thin dark scrollbar, and at most 55vh for the list on narrow screens; no `scrollIntoView` and no `window.scroll*` call in `js/*.js`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 26. Evidence rows are one or two lines (V2)
  - Tests first: the row model uses `event.label` for a command or test row (the old shortening without it), the first line of a prompt for a prompt row; text clamped to two lines by the stylesheet; rows 34 to 52 px by the stylesheet's own numbers.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 27. Detail panel for long commands and outputs (V3)
  - Tests first: title "Step 108 · Test run · <label>" in 18 px on at most two lines; the command in a `white-space: pre` block of at most 220 px with a "Show all" toggle when cut; the output block at most 420 px, opened at its end for a test run; a prompt in full in a quotation block with the same limit.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 28. Verdict band that stays short (V4)
  - Tests first: errors as cards; warnings and notes behind "3 warnings, 1 note · Show"; at most five evidence links and "+N more"; finding text and summary clamped with a "more" toggle; the band at most about 60% of the window on load for any session (stylesheet limits).
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 29. Overview bar for long sessions (V5)
  - Tests first: pure `overviewModel` (tick per step, colour class, bracket from the strip's scroll position, hidden when the strip fits, position to scroll offset), keyboard model for the slider (arrow keys move ten steps).
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 30. Facts line for a long session (V6)
  - Tests first: "guard: spoke N times" when the guard spoke; a duration over a minute reads "15 min 9 s".
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 31. Link parsing and sample choice
  - Tests first (`link.test.mjs`, `loader.test.mjs`): `parseLink` for each parameter, a bad step (`#step=0`, `#step=x`, `#step=1.5`), no query; `sampleIndex` for `proven`, `untested`, `caught`, an unknown name (first), `null` and an empty list; `stepIndex`; `viewLink` keeps other parameters; `loadInitial` with `{ sample: 'caught' }` opens that sample, with an unknown name opens the first, and requests no file other than the listed ones.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 32. The step in the address
  - Tests first: `app.js` calls `history.replaceState` and neither `pushState` nor assigns `location.hash` (static scan in `link.test.mjs`); the `stepIndex` cases of task 31 cover the selection.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 33. Motion off
  - Tests first: `prefersLessMotion` is true for the attribute alone, for the media query alone and false for neither; `styles.css` has the `:root[data-motion="off"]` rule with `animation: none !important` and `transition: none !important`; `trace.js` calls `prefersLessMotion`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 34. Boot check without false alarms (V7)
  - Tests first: `boot.test.mjs` with a fake page: the timer is 15000 ms; the `error` event of the module script `#app-module` reloads once and remembers it in sessionStorage, shows the note at once when the reload was already used or sessionStorage throws; one note at most; `clearStartNote` removes every `.start-failed`; `app.js` calls it in `start()`.
  - Then write `boot.js`, `clearStartNote` in `errors.js`, the `id` in `index.html`, and update `docs/viewer-checklist.md`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 35. The "No findings" line without stray spaces (V8)
  - Tests first: with a small fake DOM, the text content of the line for the `proven` and `caught` samples and the `change-by-command` fixture has no "( ", no space before ")" or "."; the `untested` sample has a finding and so no line; `.step-link` has `padding: 0`.
  - Then export `noFindingsNode` and set the padding.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 36. Validate the shapes the renderer relies on; render failures end in the error box (V1)
  - Tests first: damaged exports are refused with a message that names the member: `verdict` null, a string or an array; a `verdict.verdict` that is missing or not VERIFIED, UNVERIFIED or NO_CHANGES; `summary` not a string; `findings` an object, null or missing; a finding that is null or lacks `rule_id`, `explanation`, `severity` or an `evidence` array; a `session` that is not an object or has a `session_id` that is not text; events that are null, strings or arrays, or have no string `kind`; a truncated file is invalid JSON and names the file; every bundled sample and fixture still passes. `guarded` hands a throw (or a rejection) to a handler and never rethrows, also when the handler throws; `renderFailure` shapes the error; `app.js` guards the first render and every session switch.
  - Then add `shapeProblem` to `validate.js`, and `guarded` and `renderFailure` to `errors.js`, and use them in `app.js`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 37. The latest choice wins when two loads finish out of order (V2)
  - Tests first: two deferred loads resolved newest-first and oldest-first show only the later choice; a stale failure is dropped; a single load and the next one are both shown; a load that throws leaves the counter usable; `app.js` has one counter shared by the sample switch and the project session switch.
  - Then add `createLatest` in `js/latest.js` and run both switches through it.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 38. Refuse a file over 50 MB before reading it (V3)
  - Tests first: a file of 50 MB plus one byte gives a `too_large` error naming the file and the size and is never read; a file of exactly 50 MB, or one that reports no size, is read; a large file does not stop the others.
  - Then check `file.size` in `loadFiles`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 39. Fold permissions into steps in one ordered pass (V4)
  - Tests first: 600 random sessions fold to the same steps as the earlier version (kept as `test/steps.reference.mjs`); a session of 5,000 events with matched, hung and unmatched permissions folds in under 300 ms (the earlier version took about a second).
  - Then replace the per-permission scan of every step with `placePermissions`, one walk over the events.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 40. `parseDiff` marks each row's kind; `detail.js` uses it (V5)
  - Tests first: `parseDiff` gives each row `kind` 'header' (a `---` or `+++` line before the first hunk), 'hunk' (an `@@` line) or 'line'; a `---` line inside a hunk is a 'line'; `detail.js` no longer tests for `@@` or `--- `.
  - Then use `kind` in `diffRows`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 41. One `dom.js` for the element helper and the chip builder (V6)
  - Tests first: `h` sets class and text only when given and never markup; `chipsNode` builds the span of chips (tone class, `unavailable`) and gives null for none; `function h` and the chip class template exist only in `dom.js`; `app.js` has no `const target` that hides the import from `nav.js`.
  - Then move `h` out of `detail.js`, `evidence.js` and `verdict.js`, use `chipsNode` in `detail.js` and `evidence.js`, and rename the local in `selectFinding` to `evidenceStep`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 42. Tests for the key map and legend, the empty announcement, the unchanged address and a failed session load (V7)
  - Tests first (`test/gaps.test.mjs`): every key of the map gives its action and no other key does (including `constructor`); each legend line names keys that give the action it names, and every key is listed once; nothing selected is announced as an empty string for `null` and `undefined`; `linkUpdate` gives null when the address already shows the view (other parameters kept) and the new address otherwise; a project session whose request fails, answers 404 or 500, or whose body cannot be read gives the `session_failed` error with the lines the box shows; a damaged export (empty, a web page, truncated, a null verdict) is refused with its kind; the failure branch of the project session switch touches only the error box.
  - Then export the key map as `KEY_MAP` and add `linkUpdate` to `link.js`, used by `syncLink`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 43. A failed test run opens at its first failure line (V8)
  - Tests first (`test/failureline.test.mjs`): `firstFailureLine` finds `--- FAIL`, `FAIL` (alone, with a tab or a space), `not ok`, `panic:` and ` failed` (not `0 failed`), the first one wins, and words inside a line are not markers; `splitAtLine` and `focusWindow` cut the text so that before, line and after join back, and a long text gives a window of 20,000 characters with the line inside it, also at the start and the end; the detail model of a run ruled failed (also a masked failure) carries `failure` with the 1-based line and the view, and does not open at the end; a passing run, a failed run with no marker, a run with no outcome and a command that is not a test run are as before; the panel scrolls `[data-open-at-failure]` to the `mark.failure-line`, the stylesheet gives it a light red background, and the text goes in as text nodes.
  - Then add `firstFailureLine`, `splitAtLine`, `focusWindow`, `outputModel` and `showFailure`.
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 44. Viewer test coverage, measured (V9)
  - Run `node --test --experimental-test-coverage internal/viewer/` and write the summary into this design.md. No code change.
  - **Done when:** the numbers are in the amendment and `node --test internal/viewer/` passes.

## Amendment tasks, 2026-12-03, guided tour

Tasks 45 to 49 follow Requirement 19 and the design section "Amendments (2026-12-03, guided tour)". The same scope rule holds: work stays inside `internal/viewer/`, `docs/` and `README.md`; the content security policy does not change; no inline `style`, no style attribute, text with `textContent`. Each task writes its tests first and is done when `node --test internal/viewer/` and `go test ./...` pass after its last edit. Each task is one commit with a message that starts "kiro: viewer-design task N:".

- [x] 45. The step list and the state machine (pure)
  - Tests first (`test/tour.test.mjs`): the builder on the three bundled samples (all nine steps for `caught` and `untested`; fewer for `untested` and `proven` in the caught place); no step number written in the builder (a recording with other step numbers gives other numbers); each step left out when the event it needs is missing (no guard message, a failing answer, an UNVERIFIED verdict, a test run before the stop, no diff changes the text); the texts are short ASCII, at most two sentences, free of marketing words; `tourSamples` and `canTour`; `shouldInvite`; the answer read and written with a fake storage, with a storage that throws, with a getter that throws and with none; the state machine (start, next, back, restart, end, skip in both directions, the counter after a skip, the last step, no change to the value passed in).
  - Then write `js/tour.js`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 46. `?tour=1` in the address, and the keys stay out of the card
  - Tests first (`test/tourlink.test.mjs`): `parseLink` reads `tour` for `?tour=1` alone, with a sample, a step and other parameters, and gives false for `0`, empty, no value, `true`, `11` and upper case; `withoutTour` removes only `tour=1`, keeps the order of the rest and gives `''` when nothing is left; `linkUpdate` keeps `tour=1` until it is removed; `actionFor` gives `null` for every key of the map when the target is inside `[data-tour-card]` and an action when it is not. The two whole-result assertions of `link.test.mjs` gain `tour: false`.
  - Then add `tour` and `withoutTour` to `js/link.js` and the card check to `actionFor`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 47. The sequencing, with the page handed in
  - Tests first (`test/tourflow.test.mjs`, fake page and deferred promises): the first step loads the sample fresh and selects nothing; the story selects the step numbers the recording has; the last step says Finish; finishing remembers, cleans the address, hides the card, returns focus and reloads the sample once, and a finished tour ignores Next and Back; each step is announced once; Back and Restart; "Take the tour" while a tour runs starts from the first step; a missing sample, a failed plan, a sample that cannot be shown when its step comes, an event that cannot be selected and an action that throws each skip the step and the counter counts the rest, also going back; two starts in a row, in either order of finishing, paint one card and begin one tour; a start with a slow sample paints once; two quick Next presses land on the second step; ending while a step or the plan is still loading leaves no card and remembers nothing; End tour and quiet ends; ending twice; a tour after an ended tour; starting during the reload after Finish.
  - Then write `js/tourflow.js` on `createLatest`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 48. The card, the outline and the wiring
  - Tests first (`test/tourpage.test.mjs`): the card is one static dialog with `aria-modal="false"`, `aria-labelledby` and `data-tour-card`, hidden, with a title that has `tabindex="-1"`, a counter, a text, the command list and the four buttons as `button type="button"`; the invitation carries its sentence and two buttons; no inline style and an unchanged policy and script list; the stylesheet docks the card at the bottom, full width and square under 700 px, with no veil and no pointer-event trick, hidden by `[hidden]` rules, the invitation at the bottom only, 44 px buttons, an outline with a scroll margin and a pulse before the reduced-motion block, and room at the foot of the page; the picker builds the button after "Open export" and hides it by `canTour`; `tourview.js` sets text only, focuses the title with `preventScroll`, ends on Escape with focus back on the button, scrolls smoothly only when motion is allowed and puts the outline back in `refresh`; `app.js` wires the four hand-made choices through `byHand`, starts only from the button, the invitation and `?tour=1`, and selects through `select`. `scroll.test.mjs` names the tour's two scrolls and its one focus without `preventScroll`.
  - Then add the markup, the styles, `js/tourview.js`, the picker button and the wiring in `app.js`, and look at it in a browser.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 49. README, checklist and what ships
  - Tests first: the README line under "Try it without installing"; checklist section 11 with its topics; `telltale site` writes the three tour modules and a page with both cards; `telltale open` serves the three modules and both tour samples.
  - Then write the README line and the checklist section, and run `gofmt -l .`, `go vet ./...`, `go test ./...`, `make test-viewer` and `bash scripts/smoke.sh`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 50. The Session menu counts steps
  - Tests first (`test/projectsessions.test.mjs`): an option reads `<started> · <VERDICT> · N steps` from the `steps` member (`1 step` for one) even when `event_count` is larger; with `steps` missing, null, a string, a fraction or NaN the label is `<started> · <VERDICT>` and does not contain the event count.
  - Then read `steps` instead of `event_count` in `projectSessionChoice`.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

## Amendments (2026-12-03, first run)

- [x] 51. The file is a "session file", not an "export" (V1)
  - Tests first: `test/words.test.mjs` scans `index.html` and every `js/*.js` (comments left out) and fails on "Open export", "an export", "this export", "Sanitized export", "Unsanitized export", "export version", "Export again", "export files" and "then export it"; the header button, its accessible name (`Session files` on the hidden input), the drop veil, the empty state and the error boxes carry the new words (`validate.test.mjs`, `errors.test.mjs`, `picker.test.mjs`, `verdict.test.mjs`, `safety.test.mjs`).
  - Then change the strings, and the lines of `docs/viewer-checklist.md` that name them. `telltale export`, `/export.json`, `*.export.json` and the JSON members are unchanged.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 52. The last tour step says what to do, in order (V2)
  - Tests first: the step has four numbered lines (`telltale init`, `kiro-cli chat`, `telltale verdict`, `telltale open`) with the notes "(in your project folder)" and "(ask Kiro for a change)", the sentences about recording from init and about `telltale open`, and the smaller line about `telltale export` and Open a session file. At 500 px wide and 700 px high the card is at most 60% of the height.
  - Then change `tour.js`, `tourflow.js`, `tourview.js`, `index.html` and `styles.css`, and look at it in a browser.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

- [x] 53. Checklist and demo script (V3)
  - Tests first: the checklist section on the tour names the four lines and the smaller line.
  - Then update `docs/viewer-checklist.md`; `docs/demo-script.md` is read for the old button name and changed only if it has one.
  - **Done when:** `go test ./...` passes.

- [x] 54. A guard that was followed by a failing test run is not "caught at the door" (real project, P1)
  - Tests first: with `verdict.guard` `{answered_by_step: null, tested_by_step: 7, test_result: "failed"}` and an UNVERIFIED verdict, `verdictModel(...).caught` is false and nothing in the model says "caught"; the stepper has three parts ("3 The tests run"); an answered guard on an UNVERIFIED verdict is not caught either; a `tested_by_step` that names no step is ignored.
  - Then add `answered` to `guardPlan`, take the third part from `tested_by_step` when `answered_by_step` is null, and let `caught` need `answered` and a VERIFIED verdict. The checklist says it.
  - **Done when:** `node --test internal/viewer/` and `go test ./...` pass.

## Amendments (2026-12-03, live and next step)

Tasks 55 to 59 follow the design section "Amendments (2026-12-03, live and next step)". The same scope rule holds: work stays inside `internal/viewer/`, `docs/` and `README.md`; the content security policy does not change; no inline `style`, no style attribute, text with `textContent`; Tell-Tale never runs a command and the page asks only the server it came from. Each task writes its tests first and is done when `node --test internal/viewer/` (`make test-viewer`) and `go test ./...` pass after its last edit. Each task is one commit with a message that starts "kiro: viewer-design task N:".

- [x] 55. "To get this verified" in the verdict band (live, V1)
  - Tests first: the prompt table for every error rule id `internal/rules` has (read from `findings.go`), and the first prompt for any other; the first error finding decides, not a warning before it; the failed-test prompt takes the label of the cited step, one line of at most 72 characters, and drops the brackets without one; no box for VERIFIED or NO_CHANGES; the model puts the box on the first error card, or after the findings when there is none; the node shows the sentence, the prompt as text (markup stays text), "Copy prompt" only with a clipboard, and the note; `app.js` copies through one clipboard call and announces "Prompt copied" or "Could not copy the prompt".
  - Then add `js/next.js`, `nextStepNode` and the model members in `verdict.js`, `copyText` in `app.js`, `state.live` and the CSS.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 56. The empty page of `telltale open`: "Nothing recorded yet" (live, V2)
  - Tests first: with `/export.json` 404 and an empty `/state.json` the loader returns `waiting: true`, local mode and no samples, and does not request a sample; a 404, a network error, a host's own HTML or JSON of another shape at `/state.json` still gives the first sample; a static copy asks for neither; a readable export does not ask for the state; `parseState` accepts the shape and refuses the rest; the page says "Nothing recorded yet. Start Kiro in this folder (kiro-cli chat) and ask for a change. This page shows the session as it happens." as text; "No session loaded" is unchanged.
  - Then add `parseState`, `loadState` and the `waiting` result to `loader.js`, `WAITING` and `renderWaiting` to `errors.js`, `state.waiting`, and the picker's choice.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 57. What a page that follows a session decides: decisions, scheduler and one check (live, V3)
  - Tests first: `delayAfter` for 0 to 1000 failures (2, 2, 4, 8, 16, 30 and never more, never less); `shouldPoll` for the static demo in every shape, a bundled sample, an opened file, a plain host, `telltale open` with a recorded session and while waiting; `decide` for no change, more events, a newer session when following and when not, both together, the first session while waiting, an empty state, a session past the newest five, a smaller count; `selectionAfter` for the last step, another step, steps renumbered, no selection, a vanished step; the verdict sentence once and only on a change; the two marks; the menu entry patched; the poller with fake timers (first check after 2 s, never two in flight, backoff 2/4/8/16/30 and recovery, hidden tab makes no request and resumes at once, a late result after `stop`, start twice); `checkOnce` over a fake server for every outcome, every failure, a hand-made choice winning at either request, only the server's own paths; the counter's `stamp` and `isStale`.
  - Then add `js/live.js`, `js/poller.js`, `js/follow.js` and the two functions of `js/latest.js`.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 58. The page follows the session it shows (live, V4)
  - Tests first: `livepage.test.mjs` (no polling on the static demo, an opened file, a sample or a page with no server; polling on a project session and while waiting; stopping when a file is opened; nothing back when nothing changed; a reload from the export's own event count; the first event while waiting; a failed check is `lost` with a backoff; a choice by hand wins; a hidden tab asks nothing); `isSameShown`; the monitor mark and a strip that keeps its scroll; the waiting mark; wiring checks in `livewiring.test.mjs` (sync before the draw, one request counter, visibility, put-back of the window, announcements, no error box); `scroll.test.mjs` names the one new scroll.
  - Then add `js/livepage.js`, `isSameShown`, `state.liveStatus`, and wire `app.js`, `trace.js`, `evidence.js`, `detail.js`, `verdict.js`, `picker.js` and `errors.js`; look at it in headless Chrome against a real `telltale open`.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 59. Checklist: the live page and the next-step box (live, V5)
  - Tests first: `livewiring.test.mjs` reads `docs/viewer-checklist.md` for a section 12 that names the box, Copy prompt, the live mark, the waiting page, the verdict announcement, the hidden tab, scroll, the static copy and the short-window fold, and for the old claim about an empty project gone.
  - Then write section 12 and fix the last line of section 11.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

## Amendments (2026-12-03, cold run)

Tasks 60 and 61 follow the design section "Amendments (2026-12-03, cold run)". Same scope rule and same "done" as the amendment before: work stays inside `internal/viewer/`, `docs/` and `README.md`; each task writes its tests first and is one commit with a message that starts "kiro: viewer-design task N:".

- [x] 60. No evidence and detail panels before a session (cold run, C1)
  - Tests first: `panels.test.mjs` (hidden with no session, while waiting, with an index that points at nothing; shown with a session; `syncPanels` sets and clears `hidden` on `#columns` and tolerates a page without it; `index.html` has `#columns`, `styles.css` has `.columns[hidden] { display: none; }`, `renderAll` calls `syncPanels`).
  - Then add `js/panels.js`, the id, the CSS rule and the call in `app.js`.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 61. Copy buttons show that the copy worked (cold run, C2)
  - Tests first: `copy.test.mjs` (a copy that worked reads "Copied" for 2000 ms and then the button's own words, and nothing is selected; a copy that failed reads "Copy failed: select the text", selects the text on the page and says "Could not copy ..." in the live region; the session id button has both outcomes; two quick clicks keep the original label; a missing button does not throw; the wiring in `app.js` and `verdict.js`); `next.test.mjs` checks that a click hands over the button and the prompt node.
  - Then add `js/copy.js` (`createCopier`), pass `{ button, target }` from both buttons in `verdict.js` and call the copier from `app.js`.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

## Amendments (2026-12-03, second review)

Tasks 62 to 67 follow the second Squadron review of the live page (`20261204T023522Z-main.md` in the Swarm audit folder, items F-1 to F-9). Same scope rule: work stays inside `internal/viewer/`, `docs/` and `README.md`; each task writes its tests first and is one commit with a message that starts "kiro: viewer-design task N:". F-10 (the cost of rebuilding whole exports on each poll) cites files outside the diff and is not part of these tasks.

- [x] 62. One explicit cancel, and one way to prepare a session (F-9)
  - Tests first: `latest.test.mjs` (`cancel` drops a load that is in flight and the next choice still shows; `cancel` with nothing in flight changes nothing; a stamp taken before a cancel is stale and one taken after is not); `steps.test.mjs` (`prepareSession` gives a session its steps, ignored pairings and evidence index and returns the same object); `tour.test.mjs` (`tourSessionOf` hands the tour the file, the export and the steps `prepareSession` makes, and is null for a missing entry or session).
  - Then add `cancel` to `js/latest.js` and use it in `js/tourflow.js` instead of starting dummy loads, add `prepareSession` to `js/steps.js` and `tourSessionOf` to `js/tour.js`, and use both in `app.js` in place of its own `prepare` and the second `foldSteps` set-up.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 63. What a check found is applied by a pure module (F-2, F-3, F-5, F-8)
  - Tests first: `liveapply.test.mjs` (a reload with the same first rule id keeps the opened finding and with a different one, or with no findings list, clears it; it puts the new session in the place of the one on screen with `replaces`, keeps the other sessions, follows the last step, brings the menu entry up to date or takes the given list, says the verdict only when it changed, prepares once, and does not change the state it was given; a reload with no session on screen changes nothing; a switch drops server sessions, keeps files, follows to the newest step, ends the waiting, prepares once; the first session of a waiting page; a menu outcome changes only the list; an unknown kind changes nothing; the selection a result ends on is the one counted as announced); `live.test.mjs` (`sameFinding`: same rule at the index is the same finding, two missing lists, a missing rule id and no opened finding are not).
  - Then add `js/liveapply.js` (`applyOutcome(state, outcome)` returns `{ state, said, announced, dropped }`) and `sameFinding` in `js/live.js`, and let `app.js` apply the result, draw, say the sentence and put the window back. The source-text tests in `livewiring.test.mjs` that sliced `applyOutcome` out of `app.js` are deleted; the behaviour they named is tested above.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 64. A check that finishes late does not overwrite a session the person chose or opened (F-4, must fix)
  - Tests first: `livechoice.test.mjs` (with the real live page, request counter, choices and `applyOutcome` and a fake network held open: a check starts, a session of the list is chosen, the answer arrives, and the shown session did not change; the same with a file opened, also a file of the same session; a file that failed to open leaves the page alone; with the counter left out `applyOutcome` still drops the result; with nothing chosen the same check does reload); `follow.test.mjs` (every outcome carries the `shownId` the check began with, null while waiting); `liveapply.test.mjs` (a reload for a session that is no longer on screen, over a file of the same id or over a sample, a switch for another session or for a waiting page that has a file now: all dropped and nothing changed; a menu outcome is still applied).
  - Then carry `shownId` in the outcomes of `js/follow.js`, make `applyOutcome` drop a reload or switch whose `shownId` is not the server session on screen, and add `js/choices.js` so `chooseSession` and `openFiles` cancel the check in flight (`latest.cancel()`) where they change the page.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 65. A recorded step label is not part of the prompt the person pastes into Kiro (F-6)
  - Tests first: `next.test.mjs` (the prompt table: `LAST_TEST_FAILED` is "The last test run failed. Find out why, fix it, and run the tests again until they pass." whatever the label; a label with a second line and 100 characters never reaches the prompt; `stepLabel` is the cited step's label as one line of at most 72 characters, null with no label, a blank one or no evidence, and null for every other rule; the box shows "Failed run: <label>" in `.next-cited` after the prompt and outside `.next-prompt`, as text, with no line when there is none; Copy hands over the prompt only, and a failed copy selects the prompt only; `.next-cited` is in the stylesheet).
  - Then drop the label from the prompt in `js/next.js`, add `stepLabel`, draw it in `nextStepNode` and style it, and change the design table and the line of `docs/viewer-checklist.md` section 12.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 66. Copy feedback keeps no button alive and never brings old words back (F-7)
  - Tests first: `copy.test.mjs` (a button redrawn with other words while "Copied" showed keeps them when the timer fires; the label to return to is read at the click, so a button redrawn between two clicks returns to its new words; a failure followed by a redraw keeps the new words; after one copy and its timer the copier holds no strong reference to the button, checked by collecting a `WeakRef`).
  - Then use `WeakMap`s in `createCopier` and restore the label only while the button still reads "Copied".
  - **Done when:** `make test-viewer` and `go test ./...` pass.

- [x] 67. Coverage of the new viewer modules, measured (F-1)
  - Measured on 2026-12-03 with Node v20.11.1, from the workspace root, after tasks 62 to 66: `node --test --experimental-test-coverage internal/viewer/test/` (the directory form runs on Node 20; on Node 22 and later use `make test-viewer`, see the release spec). All files: 94.31% lines, 96.93% branches.

    | module | lines | branches |
    |---|---:|---:|
    | `js/live.js` | 100.00 | 98.48 |
    | `js/liveapply.js` | 100.00 | 100.00 |
    | `js/choices.js` | 100.00 | 100.00 |
    | `js/follow.js` | 100.00 | 93.55 |
    | `js/livepage.js` | 100.00 | 96.55 |
    | `js/poller.js` | 100.00 | 97.22 |
    | `js/latest.js` | 100.00 | 100.00 |
    | `js/next.js` | 100.00 | 91.89 |
    | `js/copy.js` | 100.00 | 100.00 |
    | `js/panels.js` | 100.00 | 100.00 |
    | `js/tour.js` | 99.59 | 95.80 |
    | `js/tourflow.js` | 96.15 | 94.92 |

  - Every new module with logic is at 90% or more on both counts, so no test was added for coverage. Not measured as a gate: `app.js` and `tourview.js`, which no test loads (they are DOM wiring, checked by the scans in `tourpage.test.mjs` and `livewiring.test.mjs` and by `docs/viewer-checklist.md`), and the drawing modules `verdict.js` (67.71% lines), `detail.js` (37.12%), `evidence.js` (30.47%), `picker.js` (36.84%) and `trace.js` (82.10%), whose uncovered lines are DOM building that existed before the live work; the functions this review touched in them (`nextStepNode`, the copy buttons, the live mark) are covered through fake documents.
  - **Done when:** `make test-viewer` and `go test ./...` pass.

## Notes

- Pure tasks (1, 2, 3) write their tests first. DOM tasks (5 to 8) are checked by the manual checklist in task 9 and by the static scans in `safety.test.mjs` (which scan every `js/*.js` file and `index.html`) and `theme.test.mjs`.
- Property tests belong to their module's task. None is optional.
- Avoid writing `style=` anywhere in `js/*.js`, including comments and variable names such as `const style =`: `safety.test.mjs` matches `\bstyle\s*=`.
- Dependency order: 1, 2 and 3 can run in any order, then 4 → 5 → 6 → 7 → 8 → 9. Amendments: 10, then 11, then 12 and 13, then 14 and 15 (different files), then 16, then 17. They are run one after another in that numeric order.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2", "3"] },
    { "id": 1, "tasks": ["4"] },
    { "id": 2, "tasks": ["5"] },
    { "id": 3, "tasks": ["6"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10"] },
    { "id": 8, "tasks": ["11", "13"] },
    { "id": 9, "tasks": ["12"] },
    { "id": 10, "tasks": ["14", "15"] },
    { "id": 11, "tasks": ["16"] },
    { "id": 12, "tasks": ["17"] },
    { "id": 13, "tasks": ["18", "21", "22", "24"], "description": "Third round (live recordings): independent of each other" },
    { "id": 14, "tasks": ["19", "23"], "description": "19 needs recorder-and-verdict task 36, 23 needs task 38" },
    { "id": 15, "tasks": ["20"], "description": "Needs 19 and recorder-and-verdict task 37" },
    { "id": 16, "tasks": ["25", "26", "27", "28", "29", "30"], "description": "Fourth round (a long real session): 26 needs recorder-and-verdict task 40, 28 needs task 42" },
    { "id": 17, "tasks": ["31"], "description": "Release round (links into the viewer)" },
    { "id": 18, "tasks": ["32", "33"], "description": "32 needs 31; 33 needs 31" },
    { "id": 19, "tasks": ["34"], "description": "Fix round: boot check" },
    { "id": 20, "tasks": ["35"], "description": "Fix round: no-findings spacing" },
    { "id": 21, "tasks": ["36", "37", "38", "39", "40", "41", "42", "43", "44"], "description": "Review round: independent of each other; 44 measures after the rest" },
    { "id": 22, "tasks": ["45", "46"], "description": "Guided tour: the pure model and the link and key rules" },
    { "id": 23, "tasks": ["47"], "description": "Needs 45" },
    { "id": 24, "tasks": ["48"], "description": "Needs 46 and 47" },
    { "id": 25, "tasks": ["49"], "description": "Needs 48" },
    { "id": 26, "tasks": ["50"], "description": "Session list counts: needs recorder-and-verdict task 58" },
    { "id": 27, "tasks": ["51"], "description": "First run: the file is a session file" },
    { "id": 28, "tasks": ["52"], "description": "Needs 51 (it names the button)" },
    { "id": 29, "tasks": ["53"], "description": "Needs 51 and 52" },
    { "id": 30, "tasks": ["54"], "description": "Real project: needs recorder-and-verdict task 63 (the guard members)" },
    { "id": 31, "tasks": ["55"], "description": "Live and next step: the box (independent)" },
    { "id": 32, "tasks": ["56"], "description": "Needs recorder-and-verdict tasks 65 and 66" },
    { "id": 33, "tasks": ["57"], "description": "Needs 56 (loadState, parseState)" },
    { "id": 34, "tasks": ["58"], "description": "Needs 55 and 57" },
    { "id": 35, "tasks": ["59"], "description": "Needs 55 and 58" },
    { "id": 36, "tasks": ["60"], "description": "Cold run: the empty page shows no panels (independent)" },
    { "id": 37, "tasks": ["61"], "description": "Cold run: Copy buttons (independent of 60)" },
    { "id": 38, "tasks": ["62"], "description": "Second review: cancel and prepareSession (F-9)" },
    { "id": 39, "tasks": ["63", "65", "66"], "description": "63 needs 62 (prepareSession); 65 and 66 are independent" },
    { "id": 40, "tasks": ["64"], "description": "Needs 62 (cancel) and 63 (liveapply)" },
    { "id": 41, "tasks": ["67"], "description": "Measures after 62 to 66" }
  ]
}
```
