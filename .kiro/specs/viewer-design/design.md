# Design Document

## Overview

Viewer Design changes the look and layout of the Heartbeat Viewer (`internal/viewer/`) and leaves its behaviour alone. It reads the same export (schema version 1, `internal/export/schema.go`), folds it into the same Steps (`steps.js`), and keeps the same state object (`state.js`), selection rules, keyboard map and loading states. What changes is the markup in `index.html`, the whole of `styles.css`, the DOM modules (`verdict.js`, `trace.js`, `evidence.js`, `detail.js`, `picker.js`), the pure shape table in `beats.js`, and a few small additive functions. Two pure modules are new: `ecg.js` (waveforms and path assembly) and `rows.js` (row text, chips and the unavailable rule). One static file is new: `favicon.svg`.

The page, top to bottom at 1400 px: header bar; verdict band (stamp, summary, findings, facts, epigraph); heart monitor; evidence list (left, 42%) and detail panel (right, 58%, sticky); footer.

Everything stays inside `internal/viewer/` and `docs/`. `internal/viewer/embed.go` is not created or edited.

### What was read

This design is grounded in these files at commit `580943f` on branch `viewer`: `docs/brief.md` ("Name and look"), `.kiro/steering/*.md`, `.kiro/specs/heartbeat-viewer/*`, `internal/viewer/index.html`, `styles.css`, `js/*.js`, `test/*.mjs`, `sample/*`, `docs/viewer-checklist.md` and `internal/export/schema.go`. All 210 existing node tests and `go test ./...` pass at that commit. Every module, function and field name below exists in those files, except the ones marked **new**.

## Architecture

```
index.html (CSP meta, skeleton, one <script type="module" src="js/app.js">, favicon link)
    │
    app.js ── owns the one state object; render() calls the renderers in order
    │
    ├── pure (node --test)                 ├── DOM (manual checklist)
    │   steps.js     fold, field            │   picker.js    header tools, page drop
    │   beats.js     shape table            │   verdict.js   stamp, facts, findings, stepper
    │   ecg.js  NEW  waveforms, path        │   trace.js     heart monitor
    │   rows.js NEW  row text, chips        │   evidence.js  toolbar, rows
    │   verdict.js   models (pure half)     │   detail.js    detail panel
    │   story.js     story targets          │   errors.js    alert, empty state (unchanged)
    │   format.js    dates, durations       │   keyboard.js  one keydown listener (unchanged)
    │   nav.js, diff.js, sessions.js, validate.js, loader.js, state.js (unchanged)
```

The split the heartbeat-viewer spec made stays: every rule that can be tested without a DOM lives in a pure function that takes data and returns data. The DOM modules only turn those results into elements with `createElement`, `createElementNS`, `setAttribute` and `textContent`.

### DOM outline

```
body
├─ #dropveil.drop-veil[hidden][aria-hidden]       "Drop an export to open it"
├─ #warning.warning-bar[hidden]                   unsanitized export, not on localhost
├─ header.site-header > .wrap.header-row
│   ├─ h1.wordmark                                "Tell-Tale"
│   ├─ p.tagline
│   └─ #picker.header-tools                       built by picker.js
│       ├─ .picker-field (Sample select)          hidden unless >1 sample
│       ├─ .picker-field (Session select)         hidden unless >1 session
│       └─ button.open-export + input[type=file][hidden]
├─ main.wrap
│   ├─ #status[role=status], #announce[.visually-hidden], #alert[role=alert], #source
│   ├─ #empty                                     "No session loaded" text (errors.js)
│   ├─ section#band.band[hidden][aria-label=Verdict]
│   │   ├─ #verdict.band-grid                     built by verdict.js
│   │   │   ├─ .band-main
│   │   │   │   ├─ .stamp.stamp--{verified|unverified|no_changes|unknown}
│   │   │   │   │    ├─ svg.verdict-icon          (existing iconSvg)
│   │   │   │   │    └─ strong.stamp-word
│   │   │   │   ├─ p.verdict-phrase
│   │   │   │   ├─ p.verdict-summary
│   │   │   │   ├─ p.note (unknown label only)
│   │   │   │   ├─ ol.story-stepper > li > button.stepper-part[aria-current]
│   │   │   │   ├─ p.no-findings (links: button.step-link)
│   │   │   │   └─ ol.findings > li.finding.finding--{error|warning|note}[.finding--active]
│   │   │   │        ├─ .finding-head: strong "Finding 1", span.finding-rule, span.chip.chip--severity
│   │   │   │        ├─ p.finding-explanation
│   │   │   │        ├─ p.finding-evidence: button.evidence-link "seq 5" … | span.evidence-missing
│   │   │   │        └─ button.finding-open "Show the evidence" (+ "Clear finding" while active)
│   │   │   └─ dl.facts: div.fact > dt, dd (7 facts); the session dd holds button.copy-id
│   │   └─ .epigraph-block: p.epigraph, p.epigraph-by
│   ├─ section#trace.monitor[aria-label]          built by trace.js
│   │   ├─ .monitor-head: span.rec "● REC 04:15:08", span.monitor-count
│   │   ├─ .monitor-scroll                        overflow-x:auto, the only horizontal scroller
│   │   │   └─ .strip
│   │   │       ├─ svg.ecg[viewBox][width][height][aria-hidden]
│   │   │       │    ├─ defs: linearGradient#ecg-tone (stop.tone-*), mask#ecg-fade [rest tail only]
│   │   │       │    ├─ g.ecg-marks: guard hearts and rings, "other" dots
│   │   │       │    ├─ path.ecg-line#ecg-path   THE one path
│   │   │       │    └─ path.ecg-beat            [unverified tail only, decorative overlay]
│   │   │       └─ .slots[role=group][aria-label]
│   │   │            ├─ button.slot ×N [aria-pressed][aria-label]
│   │   │            │    ├─ span.slot-flags > span.flag ("F1")
│   │   │            │    └─ span.tick > span.tick-num, span.tick-kind, span.tick-glyph
│   │   │            └─ span.tail-cell ×T         first one carries span.tail-label
│   │   └─ p.trace-note                           reduced-motion text, outside the 240 px panel
│   ├─ .columns
│   │   ├─ section#evidence.panel
│   │   │    ├─ .step-controls[role=group] > button.step-control ×6 [data-action][title]
│   │   │    ├─ p.key-hint
│   │   │    └─ ol.evidence-list > li.evidence-row[.evidence-row--selected]
│   │   │         └─ button.evidence-open[aria-pressed]
│   │   │              span.row-number, span.row-tag, span.row-text (span.muted-prefix + span.mono-inline),
│   │   │              span.chips > span.chip …, span.finding-mark
│   │   └─ section#detail.panel.detail
│   │        ├─ h2.detail-title  + .chips
│   │        ├─ .detail-main: pre.diff | .terminal | blockquote.quote | blockquote.quote--heart
│   │        ├─ .detail-next: button.story-next …
│   │        └─ details.raw[data-raw-disclosure] > summary "Record details" …
├─ footer.site-footer.wrap
│   ├─ p                                          fixed sentence
│   └─ p#footer-note.footer-note                  sanitized notice, redactions, pairings warning
└─ script[type=module][src=js/app.js]
```

`#band`, `#warning` and `#dropveil` are toggled with the `hidden` attribute by `app.js` and `picker.js`. A `hidden` attribute is not a `style` attribute, so the CSP is not involved. The epigraph is static text in `index.html`, so the existing theme test that checks `index.html` for exactly one `class="epigraph"` with the exact text keeps working.

## Content-Security-Policy and dynamic geometry

`index.html` keeps its policy exactly (the shell test compares the directives):

```
default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none';
```

Conclusion on `style-src 'self'`:

- It blocks every inline `style` attribute (written in markup or set with `setAttribute('style', …)`) and every `<style>` element.
- Current browsers do not apply `style-src` to CSSOM changes made from script, such as `element.style.setProperty(…)`. So `setProperty` would be allowed by the policy.
- This design does **not** use it. `safety.test.mjs` also scans every `js/*.js` file for `style=`, and relying on a browser exemption is a weaker position than not needing it.

So all geometry and variation come from three sources only:

1. SVG presentation attributes set with `setAttribute`: `viewBox`, `width`, `height`, `d`, `x`, `y`, `cx`, `cy`, `r`, `offset`, `x1`, `x2`, `gradientUnits`, `maskUnits`, `stroke`, `fill`, `stroke-width`, `href`, `mask`, `class`. These are not the `style` attribute and are not governed by `style-src`.
2. CSS classes defined in `styles.css`: tones (`tone-base`, `tone-ok`, `tone-bad`, `tone-edit`, `tone-muted`), states (`slot[aria-pressed=true]`, `.evidence-row--selected`, `.finding--active`), kinds (`.stamp--verified`).
3. Child count. The width of the slot row and of the tail is a number of fixed-width children (each `.slot` and `.tail-cell` is 84 px by a class), not a computed inline width.

References such as `stroke="url(#ecg-tone)"` and `mask="url(#ecg-fade)"` are same-document fragment references. They fetch nothing, so `default-src 'none'` and `img-src 'self'` do not apply. They are written as attributes by `trace.js`; `styles.css` contains no `url(` (the theme test keeps that rule).

## Colour and type tokens

Defined as CSS custom properties in `:root` of `styles.css`. `theme.test.mjs` reads the block below from this file, so the spec and the stylesheet cannot drift. Contrast is the WCAG relative-luminance ratio, computed for each pair listed in the tables.

```css
:root {
  --bg: #0d0a07;
  --panel: #17110b;
  --panel-raised: #1e1610;
  --selection: #2a1f12;
  --glass: #060504;
  --border: #2c2117;
  --control: #8a7d66;
  --text: #ece3d0;
  --muted: #a39a88;
  --amber: #f0b24a;
  --green: #9fd8b4;
  --red: #ff5c4d;
  --focus: #ffd37a;
  --note: #9cc4e8;
  --diff-add: #a6e3a1;
  --diff-remove: #ff9d90;
  --diff-add-bg: #10261a;
  --diff-remove-bg: #2b1311;
  --font-heading: "American Typewriter", "Courier Prime", "Courier New", ui-monospace, serif;
  --font-body: Georgia, "Iowan Old Style", "Times New Roman", serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --s1: 8px;
  --s2: 16px;
  --s3: 24px;
  --s4: 32px;
  --s5: 48px;
}
```

18 colour tokens, 3 font stacks, 5 spacing steps (the 8 px scale). Body text is 16 px, evidence and code 13.5 px, wordmark 28 px, stamp word 56 px (36 px below 700 px), summary 20 px.

| Token | Use | Ratio against |
| --- | --- | --- |
| `--text` #ece3d0 | body text, row text | 15.48 on `--bg`, 14.68 on `--panel`, 13.98 on `--panel-raised`, 12.63 on `--selection`, 15.97 on `--glass` |
| `--muted` #a39a88 | labels, `unavailable`, muted prefix, hints | 7.08 on `--bg`, 6.72 on `--panel`, 6.40 on `--panel-raised`, 5.78 on `--selection`, 7.31 on `--glass`, 5.73 on `--diff-add-bg`, 6.26 on `--diff-remove-bg` |
| `--amber` #f0b24a | edit tone, warning severity, REC accents | 10.50 on `--bg`, 9.96 on `--panel`, 9.49 on `--panel-raised`, 10.83 on `--glass` |
| `--green` #9fd8b4 | VERIFIED, passing test, ok chip | 12.18 on `--bg`, 11.55 on `--panel`, 11.00 on `--panel-raised`, 12.56 on `--glass` |
| `--red` #ff5c4d | UNVERIFIED, failing test, error severity, flags | 6.48 on `--bg`, 6.14 on `--panel`, 5.85 on `--panel-raised`, 5.29 on `--selection`, 6.68 on `--glass` |
| `--note` #9cc4e8 | NO CHANGES, note severity, links | 10.23 on `--panel` |
| `--focus` #ffd37a | focus outline | 13.96 on `--bg`, 11.40 on `--selection`, 14.40 on `--glass` |
| `--control` #8a7d66 | button, select and chip borders | 4.64 on `--panel`, 4.89 on `--bg`, 5.05 on `--glass` (needs 3:1) |
| `--diff-add` #a6e3a1 | added line text | 10.75 on `--diff-add-bg` |
| `--diff-remove` #ff9d90 | removed line text | 8.70 on `--diff-remove-bg` |
| `--border` #2c2117 | panel edges only | 1.19 on `--panel`. Decorative; no control relies on it |

Lit states use translucent fills over the glass. They were checked as blended colours: selected slot (amber at 12% over `--glass`, #221a0c) gives `--text` 13.48, `--muted` 6.17, `--green` 10.61, `--red` 5.64; hovered slot (bone at 6%, #141210) gives `--muted` 6.71. The blood-red glow of the UNVERIFIED stamp is a `box-shadow`; no text sits on it (the word is `--red` on `--panel`, 6.14, and 56 px counts as large text anyway). Every ECG colour (`--text`, `--green`, `--red`, `--amber`, `--muted`) is at least 7.08:1 on `--glass`, above the 3:1 needed for graphics.

Non-colour cues kept from the heartbeat-viewer design: verdict by word and icon shape; severity by chip text; step kind by waveform shape and Kind_Tag; selection by bracket corners, bar and `aria-pressed`; finding marker by flag text "F1" and the words "finding N"; diff lines by `+`/`-` gutter.

Surfaces (CSS only, no `url(`): the page is `--bg` with a `repeating-linear-gradient` of 1 px seams every 120 px at `rgba(0,0,0,0.45)` and a faint amber radial wash at the top. Panels are `--panel` with `1px solid --border` and a 4 px radius. The monitor glass is `--glass` with two grid gradients (`linear-gradient` lines every 24 px at `rgba(236,227,208,0.05)`), an inset `box-shadow` for the bezel and a 12 px radius.

## Layout

| Region | Wide (≥ 1000 px) | Middle (700–999 px) | Narrow (< 700 px) |
| --- | --- | --- | --- |
| `.wrap` | max 1240 px, centred, 24 px side padding | same | 12 px side padding |
| Header | one line: wordmark, tagline, tools | one line, tagline may wrap | wordmark, tagline, tools stacked |
| `#verdict` grid | `minmax(0,1fr)` + facts 360–420 px | same | one column; facts 2 columns of small items |
| Stamp word | 56 px | 56 px | 36 px |
| `.columns` | `minmax(0,42fr) minmax(0,58fr)`, gap 24 px | one column | one column |
| `#detail` | `position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow: auto` | normal flow | normal flow |
| Monitor | 240 px tall, strip scrolls inside | same | same height, scrolls sideways inside |

Existing breakpoints keep their values: the single column rule is `@media (max-width: 699px)` (the theme test looks for it) and the middle rule is `@media (min-width: 1000px)` for the columns. `body` keeps `overflow-x: hidden` and every panel keeps `overflow-wrap: anywhere` and `min-width: 0` on grid children, so the page itself never scrolls sideways. Only `.monitor-scroll`, `pre.diff` and `.terminal` scroll horizontally.

The monitor panel is 8 px padding + 24 px head row + 160 px plot + 40 px tick row + 8 px padding = 240 px.

## Waveforms

### Coordinates

One Slot is 84 px wide. A waveform is a list of points `[x, y]` or `[x, y, 1]` in **slot-local pixels**: `x` runs 0 to 84 left to right, `y = 0` is the baseline, positive `y` is **down** in the SVG, negative is up. The third element `1` marks a gap: the segment that ends at that point is not drawn (the path uses `M` instead of `L`). Every waveform starts at `[0, 0]`, ends at `[84, 0]`, has `x` non-decreasing, and stays inside `y ∈ [-90, 54]`. In the SVG the baseline is `BASELINE_Y = 100` of a plot `PLOT_HEIGHT = 160` tall, so the highest point is y = 10 and the lowest y = 154.

```
SLOT_WIDTH = 84    PLOT_HEIGHT = 160    BASELINE_Y = 100    TAIL_MIN_SLOTS = 3
```

### Table

`tone` selects the gradient colour of the Slot (below). `cue` is the non-colour description returned as `nonColourCue`. Shapes are told apart by points alone.

| shape id | points | tone | cue |
| --- | --- | --- | --- |
| `prompt` | [0,0] [14,0] [21,-5.4] [28,-9.9] [35,-12.9] [42,-14] [49,-12.9] [56,-9.9] [63,-5.4] [70,0] [84,0] | base | low rounded bump |
| `session-start` | [0,0] [28,0] [28,-24] [28,0] [84,0] | base | short vertical tick, left of centre |
| `session-end` | [0,0] [56,0] [56,-24] [56,0] [84,0] | base | short vertical tick, right of centre |
| `read` | [0,0] [34,0] [42,-9] [50,0] [84,0] | base | small low blip |
| `command` | [0,0] [14,0] [19,-34] [45,-34] [50,0] [84,0] | base | medium flat-topped pulse |
| `command-fail` | [0,0] [14,0] [19,-34] [45,-34] [50,0] [56,20] [66,20] [72,0] [84,0] | bad | flat-topped pulse with a dip below the baseline |
| `test-pass` | [0,0] [24,0] [29,8] [38,-88] [47,14] [52,0] [84,0] | ok | tall clean spike between two small dips |
| `test-fail` | [0,0] [12,0] [16,8] [22,-80] [27,-24] [32,-70] [38,52] [43,-14] [48,30] [54,0] [84,0] | bad | tall jagged double spike plunging far below the baseline |
| `test-unknown` | [0,0] [24,0] [29,8] [38,-84] [46,-84,1] [55,14] [60,0] [84,0] | base | tall spike with a gap at its tip |
| `edit-applied` | [0,0] [24,0] [30,30] [38,-46] [44,0] [84,0] | edit | sharp biphasic stroke, down first then up |
| `edit-cancelled` | [0,0] [24,0] [26,10] [27,15,1] [30,30] [31.9,12] [32.7,4,1] [34.6,-14] [35.5,-22,1] [38,-46] [40.6,-26] [41.7,-18,1] [43.5,-4] [44,0,1] [84,0] | muted | the edit stroke as a dashed line |
| `stop` | [0,0] [24,0] [28,-16] [50,-16] [50,-34] [50,0] [84,0] | base | short raised plateau ending in a bar |
| `guard` | [0,0] [24,0] [33,-26] [42,-12] [51,-26] [60,0] [84,0] | bad | heart glyph with two ripple rings on the line |
| `unpaired-pre` | [0,0] [20,0] [28,-14] [50,-14] [56,0,1] [84,0] | base | rises and stops in mid-air |
| `unpaired-post` | [0,0] [34,-14,1] [56,-14] [64,0] [84,0] | base | starts in mid-air |
| `other` | [0,0] [84,0] | base | tiny dot on the baseline |
| `tail-beat` | [0,0] [8,0] [12,-6] [16,0] [26,0] [30,8] [35,-58] [40,12] [44,0] [54,0] [60,-10] [66,-14] [72,-10] [78,0] [84,0] | bad | one heartbeat per slot (tail, UNVERIFIED) |
| `tail-rest` | [0,0] [84,0] | base | flat line (tail, VERIFIED, NO_CHANGES, unknown) |

`tail-beat` and `tail-rest` are tail shapes, not Step shapes. `SHAPES` in `beats.js` lists the 16 Step shapes (the 14 it has today plus `command-fail` and `guard`); `ecg.js` also exports `TAIL_SHAPES = ['tail-beat', 'tail-rest']`.

Marks (drawn as separate decorative elements in `g.ecg-marks`, never part of the line):

| shape id | mark |
| --- | --- |
| `guard` | heart glyph `M0,8 C-14,-2 -9,-13 0,-6 C9,-13 14,-2 0,8 Z` translated to slot-local (42,-44), class `guard-heart`; circles at (42,-44) with r 16 and r 26, classes `guard-ring guard-ring--1` and `guard-ring--2` |
| `other` | circle at (42,0), r 3, class `other-dot` |

Everything else is the line alone. The heart's lowest point is y = -36 and the outer ring's top is y = -70, inside the 90 px headroom.

The dashed shape is built with gap points instead of `stroke-dasharray`, so it is dashed in the data (testable) and also when the stroke is gradient-coloured and glowing. The `test-unknown` gap is 8 px wide along x between the two tips; with a butt line cap and a 2.5 px stroke, 8 px of empty space is visible.

Shape by Step (this is `shapeOf` in `beats.js`, with two additions in bold):

| Step | shape |
| --- | --- |
| `unpaired` is `pre` or `post` | `unpaired-pre`, `unpaired-post` |
| `test_run`, exit code null / 0 / not 0 | `test-unknown` / `test-pass` / `test-fail` |
| `edit`, `applied` true / otherwise | `edit-applied` / `edit-cancelled` |
| `command`, exit code not 0 | **`command-fail`** |
| `command`, exit code 0 or null | `command` |
| `prompt`, `read`, `stop`, `other` | same id |
| `session_start`, `session_end` | `session-start`, `session-end` |
| `guard` | **`guard`** |
| any other kind | `other` |

`accessibleName` and `outcome` text do not change (`beatFor` tests keep their expected strings). `guard` has label `guard` and no outcome, so its name is "Step 9, guard".

### Kind tags and glyphs

| Step kind | Kind_Tag | Tick glyph |
| --- | --- | --- |
| `prompt` | PROMPT | none |
| `session_start` | START | none |
| `session_end` | END | none |
| `read` | READ | none |
| `command` | CMD | none |
| `test_run` | TEST | `✓` exit 0, `✗` exit not 0, `?` exit code unavailable |
| `edit` | EDIT | none |
| `stop` | STOP | none |
| `guard` | GUARD | none |
| other | OTHER | none |

`beatFor(step)` gains `tag` and `glyph` (empty string when none). The Tick_Label is a text node pair inside the Slot button. The button's `aria-label` is the accessible name, so the tick text is not read twice.

## Assembling the one path

`ecg.js` (pure) exports:

```js
export const SLOT_WIDTH, PLOT_HEIGHT, BASELINE_Y, TAIL_MIN_SLOTS;
export const WAVES;                         // the table above, keyed by shape id
export function waveFor(shape)              // WAVES[shape], or WAVES.other for an unknown id
export function tailSlotsFor(viewportWidth, stepCount) // max(3, ceil(viewportWidth / 84) - stepCount)
export function assemble(shapes, tailKind, tailSlots)
export function scrollLeftFor(slotIndex, viewportWidth, scrollLeft) // new scrollLeft that shows the slot
```

`assemble(shapes, tailKind, tailSlots)` where `shapes` is the list of Step shape ids in order and `tailKind` is `'beat'` or `'rest'`:

1. Build the slot list: one entry per Step shape, then `tailSlots` entries of `tail-beat` (kind `beat`) or `tail-rest` (kind `rest`).
2. Walk the slots. Slot `i` has origin `x0 = i * 84`. For each point `[px, py, gap]` of its waveform, the absolute point is `(x0 + px, BASELINE_Y + py)`.
3. The first point of every slot after the first is `(x0, BASELINE_Y)`, which is the last point of the slot before. It is dropped, so no point is repeated. The first slot's first point opens the path.
4. Emit `M x,y` for the first point, then for each later point `L x,y`, or `M x,y` when the point has `gap = 1`. Numbers are written with at most one decimal and no trailing zero.
5. Return:

```js
{
  d,                      // the single path string
  width,                  // (shapes.length + tailSlots) * 84
  height: PLOT_HEIGHT,
  points,                 // [{ x, y, gap }] as emitted, for tests
  gapCount,               // number of points with gap = 1
  slots,                  // [{ shape, x0, x1, tone }] one per slot including tail slots
  tail: { kind, x0, x1 }, // x0 = shapes.length * 84, x1 = width
  toneStops,              // [{ offset, tone }]: two per slot, offset = x / width
  tailD,                  // path string of the tail alone (decorative overlay), '' for rest
}
```

Consequences, used as test properties: the first point is `(0, 100)`; the last point is `(width, 100)`; `x` never decreases from point to point; the number of `M` commands in `d` is `1 + gapCount`; at every slot boundary `x = 84·i` the line is at `y = 100`.

`trace.js` writes `d` into `path.ecg-line` with `setAttribute('d', d)`. One path element draws the whole session. A Step with a gap (cancelled edit, unknown exit code, unpaired) adds `M` jumps inside that same element, still one element and still left to right.

### Colour by Slot

The line gets its per-Slot colour from one horizontal `linearGradient#ecg-tone` with `gradientUnits="userSpaceOnUse"`, `x1="0"`, `x2="<width>"`, `y1 = y2 = 0`. For each slot it has two `stop` elements at the slot's left and right edge with the same `class`, `tone-<tone>`. So colour changes are hard edges at slot boundaries and the path stays one element. The gradient is userSpaceOnUse because a horizontal flat segment has an empty bounding box and an objectBoundingBox gradient would not paint it. `styles.css` sets `stop-color` per tone class:

| class | `stop-color` |
| --- | --- |
| `tone-base` | `var(--text)` |
| `tone-ok` | `var(--green)` |
| `tone-bad` | `var(--red)` |
| `tone-edit` | `var(--amber)` |
| `tone-muted` | `var(--muted)` |

`path.ecg-line` has `stroke="url(#ecg-tone)"`, `fill="none"`, `stroke-width="2.5"`, `stroke-linejoin="round"`, `stroke-linecap="butt"` as attributes. The glow is CSS: `filter: drop-shadow(0 0 3px rgba(236, 227, 208, 0.45))`. Above 150 Slots, `trace.js` adds the class `strip--long`, which sets `filter: none` on the line so very long sessions stay cheap to paint.

## The tail

`tailSlotsFor(viewportWidth, stepCount)` = `max(3, ceil(viewportWidth / 84) - stepCount)`, where `viewportWidth` is `.monitor-scroll`'s `clientWidth` (falling back to `window.innerWidth` when it is 0). So the line always reaches the right edge: either the steps already fill the panel and the tail is the 3 slots minimum, or the tail fills the rest. A `ResizeObserver` on `.monitor-scroll` recomputes it when it changes by a whole slot, and rebuilds the strip without the drawing animation.

| Verdict_Label | `tailKind` | Line | Label | Animation |
| --- | --- | --- | --- | --- |
| `UNVERIFIED` | `beat` | one `tail-beat` per tail slot, tone bad | "still beating" | `.ecg-beat` overlay flares in a lub-dub rhythm |
| `VERIFIED`, `NO_CHANGES` | `rest` | flat, then faded | "at rest" | none (the fade is static) |
| anything else | `rest` | flat, then faded | none | none |

**Beating (UNVERIFIED).** A decorative overlay `path.ecg-beat` (`aria-hidden`) is drawn from `tailD` on top of the line. `tailD` is only the tail part of the same points, so the geometry cannot disagree with the line. CSS gives it a wider, brighter red stroke and this animation, before the reduced-motion block:

```css
.ecg-beat { animation: heartbeat 1.4s ease-in-out infinite; opacity: 0.35; }
@keyframes heartbeat {
  0%, 60%, 100% { opacity: 0.15; }
  15%           { opacity: 1; }
  30%           { opacity: 0.25; }
  45%           { opacity: 0.85; }
}
```

The two peaks at 15% and 45% are the "lub-dub". Under reduced motion the animation is removed by the single reduced-motion block, and the overlay stays at its static `opacity: 0.35`, so the tail is drawn and brighter than the line, and still labelled.

**At rest (VERIFIED, NO_CHANGES).** The line is the flat `tail-rest` run. A `mask#ecg-fade` fades it out: `maskUnits="userSpaceOnUse"` with `x=0 y=0 width=<width> height=160`, holding a white `rect` over the steps part and a `rect` over the tail part filled with `linearGradient#ecg-fade` (white at `offset 0`, black at `offset 1`, `userSpaceOnUse`, from `tail.x0` to `tail.x1`). The path gets `mask="url(#ecg-mask)"`. The fade is static, so it needs no reduced-motion handling. UNVERIFIED sessions get no mask.

**Labels.** `.tail-cell:first-child` holds `span.tail-label` with the text. It is `white-space: nowrap`, 12 px mono, `--muted` (for rest) or `--red` (for beating). `.trace-note` under the panel keeps the full sentence from `tailFor()` ("The heart is still beating: the session ended with unproven changes." / "The heart is at rest.").

**Drawing on load.** The first time `trace.render` builds a strip for a session object, the `svg.ecg` gets the class `ecg--draw`, and CSS reveals it left to right:

```css
.ecg--draw { animation: ecg-reveal 1.2s ease-out both; }
@keyframes ecg-reveal {
  from { clip-path: inset(-12px 100% -12px -12px); }
  to   { clip-path: inset(-12px -12px -12px -12px); }
}
```

An `animationend` listener removes the class. A clip reveal is used instead of a `stroke-dashoffset` draw because the path has several sub-paths (`M` jumps for gaps), and dash patterns restart in every sub-path, which would not draw left to right. With reduced motion the animation is removed, no `clip-path` is ever applied, and the whole line shows at once. Later renders (selection, active finding, resize) update the existing elements and never add `ecg--draw` again.

## Selection, finding flags and focus

**Build once, update in place.** `trace.render(state)` keeps a key `{session, tailSlots, verdictLabel}`. When the key changes it builds the strip (svg, slots, tail cells). When the key is the same it only updates each slot: `aria-pressed` (the attribute is the style hook for the selected state), the flags and the `aria-label`. Because the DOM is not rebuilt on selection, keyboard focus on a Slot is never lost, and the existing "restore focus" code in `trace.js` goes away.

**Selected Slot.** `.slot[aria-pressed="true"]` has a lit background (`rgba(240,178,74,0.12)` over the glass) and four corner brackets drawn with eight `linear-gradient` backgrounds (two 12 px × 2 px bars per corner). Brackets are the non-colour cue. `trace.js` sets the scroll position of `.monitor-scroll` with `scrollLeftFor(index, clientWidth, scrollLeft)` when `state.selection` changed: it returns the current `scrollLeft` when the Slot is fully visible, otherwise the value that centres the Slot (clamped to ≥ 0). This replaces `scrollIntoView`, so the page is never scrolled sideways or up and down by the monitor.

**Hover and focus.** `.slot:hover` and `.slot:focus-visible` get a lighter background (`rgba(236,227,208,0.06)`). The focus ring is `outline: 3px solid var(--focus); outline-offset: -3px` (inside the Slot, so the scroll container does not clip it).

**Flags.** `verdict.js` gains a pure `flagsFor(session, activeFindingIndex)` returning `Map<stepIndex, [{ number, active }]>`:

- every finding with `severity === 'error'` flags each Step that holds one of its `evidence` seqs (`session.evidence.get(seq)`), with `active: false`;
- the active finding (`activeFindingIndex`) flags its evidence Steps whatever its severity, with `active: true`. If the same finding is both, one flag with `active: true`.

A flag is `span.flag` with the text `F<number>` (for example `F1`), red text on a dark tint above the Slot, and `flag--active` adds a filled background and a solid border. The accessible name of a Slot is `beatFor(step).accessibleName` plus `, finding N` for each flag, in finding order. With no flags the name is exactly the existing one. `findingMarks` (existing, unchanged) still produces the "finding N" text that `evidence.js` shows on rows.

**Evidence rows.** `.evidence-row--selected` has a 3 px left bar in `--amber` and the `--selection` background. `.evidence-open:focus-visible` has the same 3 px focus outline.

## The unavailable rule

`rows.js` owns one table of the fields Kiro (or Tell-Tale) could have sent for each kind:

| Kind | Fields that count as "could have been sent" |
| --- | --- |
| `command`, `test_run` | `command`; `exit_code` (only when the Step has a `post` event) |
| `edit`, `read` | `path` |
| `guard` | `message` |
| `prompt`, `session_start`, `stop`, `session_end`, `other` | none |

`isExpected(step, name)` is true when the kind's list holds `name`, and, for `exit_code`, when `step.post` is set. `unavailableFields(step)` returns the expected names whose `field(step, name)` is `null`. The word "unavailable" is shown if and only if a name is in that list: in the Primary_Text slot (command, path or message missing), in the chip (`exit unavailable`), and in the Detail_Panel main block. Nowhere else. In particular a prompt row with no prompt text, and every start, stop and end row, never shows it. An unpaired PreToolUse shows the chip "no result recorded" and no `exit_code` word, because Kiro never had an exit code to send yet.

`detailModel` keeps returning `null` values for missing fields (its tests stay valid). The DOM code asks `isExpected` before drawing the word, and omits a null field the kind never carries.

## Row text and chips

`rows.js` (pure, new):

```js
export function relativePath(path, projectDir)     // string | null
export function splitCd(command)                   // { prefix: 'cd ... && ' | '', text }
export function firstLine(text)
export function firstSentence(text)
export function primaryText(step, projectDir)      // { prefix, text, unavailable }
export function chipsFor(step)                     // [{ text, tone, unavailable }]
export function isExpected(step, name)
export function unavailableFields(step)
export function titleFor(step, projectDir)         // "Step 5 · Edit · mathx/median.go"
export function namedFindings(findings, message)   // indexes of findings whose rule_id appears in message
export function rowViewModel(step, projectDir)     // number, tag, kindLabel, primary, chips
```

Primary_Text rules, by kind (`field(step, name)` is the existing function in `steps.js`):

| Kind | `text` | `prefix` | `unavailable` |
| --- | --- | --- | --- |
| `prompt` | `firstLine(prompt)`, '' when null | '' | false |
| `command`, `test_run` | `splitCd(command).text` | `'cd ... && '` when the command starts with `cd <dir> &&` | `command` is null |
| `edit`, `read` | `relativePath(path, projectDir)` | '' | `path` is null |
| `guard` | `firstSentence(message)` | '' | `message` is null |
| `session_start`, `stop`, `session_end` | '' | '' | false |
| `other` | `command ?? path ?? ''`, same shortening | | false |

- `splitCd` matches `^cd\s+("[^"]*"|'[^']*'|[^\s&;|]+)\s*&&\s*`. Only a leading `cd … &&` is shortened; `cd` elsewhere in the command is left alone.
- `relativePath` trims trailing `/` or `\` from the directory; it returns `.` when the path equals the directory, the remainder when the path starts with `<dir>/` or `<dir>\`, and the path unchanged otherwise (also when the directory is null, empty or `/` after trimming).
- `firstLine` is the text up to the first `\n`, trimmed.
- `firstSentence` takes the first line and cuts after the first `.`, `!` or `?` that is followed by whitespace or the end of the line; if there is none, the whole line.

Outcome chips (`chipsFor`), in order, tones in brackets:

| Step | chips |
| --- | --- |
| `test_run`, exit 0 | `passed` (ok) |
| `test_run`, exit not 0 | `failed (exit N)` (bad) |
| `test_run`, exit null, has `post` | `exit unavailable` (muted, `unavailable: true`) |
| `test_run` with `is_cached` true | extra chip `cached` (neutral) |
| `command`, exit N | `exit N` (ok when N is 0, bad otherwise) |
| `command`, exit null, has `post` | `exit unavailable` (muted, `unavailable: true`) |
| `edit`, applied true / otherwise | `applied` (edit) / `cancelled` (muted) |
| unpaired `pre` / `post` | `no result recorded` / `no start recorded` (muted) |
| everything else | none |

The row's `Kind_Tag` is the tag from the table above. The rows no longer show the `seq` range; it moves to Record details.

## Verdict band models

`verdict.js` keeps `verdictModel`, `findingTarget`, `findingMarks`, `pageTitle`, `VERDICT_PHRASES`. Changes:

- `VERDICT_PHRASES.NO_CHANGES` becomes `nothing was changed` (was `No file was changed`).
- `verdictModel` keeps every field it has today and adds: `stampWord` (`VERIFIED`, `UNVERIFIED`, `NO CHANGES`, or the received label for an unknown one), `facts` (below), `noFindingsLine` (below), `unsanitized` (`exp.sanitized === false`), and `findings[i].severityClass` (`error`, `warning`, `note`, or `unknown`). The old `project`, `firstSeen`, `lastSeen` fields stay (tests use them).
- New pure exports: `factsModel(session)`, `verifiedLine(session)`, `flagsFor(session, activeFindingIndex)`, `isLocalHost(hostname)`, `unsanitizedPlacement(unsanitized, hostname)`.

`factsModel(session)` returns seven entries `{ key, label, value, title, copy }`, `value` `null` when unavailable (the DOM then draws the Unavailable_Word):

| key | label | value | title |
| --- | --- | --- | --- |
| `project` | project | last non-empty segment of `session.cwd` split on `/` and `\` | full `cwd` |
| `session` | session | first 13 characters of `session.session_id` | full id (also what Copy copies) |
| `started` | started | `formatTimestamp(first_seen)` | none |
| `duration` | duration | `durationWords(first_seen, last_seen)` | none |
| `steps` | steps | `String(steps.length)` | none |
| `tests` | test runs | `N` or `N (P passed, F failed)`, plus `, U unknown` when U > 0 | none |
| `edits` | edits | `N (A applied, C cancelled)` | none |

`durationWords(firstIso, lastIso)` (new, in `format.js`): `null` when either is missing or unparseable, or when last is before first. Otherwise take whole seconds (floor of milliseconds). Pick the largest of day, hour, minute, second that is non-zero; print it and the next smaller unit when that is non-zero. Singular for 1. Under one second: `under a second`. Examples: 10.567 s → `10 seconds`; 125 s → `2 minutes 5 seconds`; 3780 s → `1 hour 3 minutes`; 3600 s → `1 hour`; 90000 s → `1 day 1 hour`.

`formatClock(iso)` (new, in `format.js`): the `HH:MM:SS` part of `formatTimestamp(iso)`, or `null`. It feeds the REC label.

`verifiedLine(session)`: when the last Step of kind `edit` with `applied === true` exists at index `e`, and the last Step of kind `test_run` has index greater than `e` and exit code 0, returns `{ edit: {index, number}, test: {index, number} }` (numbers are `stepNumber`). Otherwise `null`. For the sample: edit is step 5, test run is step 6, so the line reads "No findings. The last change (step 5) was followed by a passing test run (step 6)." The DOM shows the line only when `verdict.findings` is empty and the label is `VERIFIED` and `verifiedLine` is not null; any other empty-findings case shows "No findings." (`noFindings`, unchanged).

`story.js` keeps `storyStart`, `nextEditLink`, `nextRerunLink` unchanged and gains `storySteps(session)`: when `storyStart(session)` has `form: 'failing'` it returns `[failing, edit, rerun]`, three strictly increasing step indexes, where `edit` is `nextEditLink(steps, failing)` and `rerun` is the first passing test run after `edit`. Otherwise `null`. On the sample these are the Steps with seq 5, 10 and 13. The UNVERIFIED "finding" form has no stepper: the first Finding_Card's "Show the evidence" button does what the old "Follow the story" did (`selectFinding(1)`).

The Detail_Panel's "Next: the edit" and "Next: the rerun" buttons still come from `nextEditLink` and `nextRerunLink`, so their targets do not change.

## Detail panel models

`detail.js` keeps `detailModel(step, events)` and `UNAVAILABLE`. Changes:

- `FIELDS.guard = ['message']` is added.
- Each diff row gets `meta: boolean`, true for a `context` row that is a hunk header (`@@`) or, before the first hunk, a `---` or `+++` file header line. `parseDiff` is unchanged. The DOM draws meta rows muted, without a gutter symbol.
- `render` is rewritten around the "main thing" of each kind:

| Kind | Main block | Chips |
| --- | --- | --- |
| `edit` | `pre.diff` (rows `div.diff-row--add|remove|context|meta`; gutter `span.diff-symbol` with `+`, `-` or space, aria-hidden; the existing visually-hidden "added: / removed: " text stays) | `applied` or `cancelled` |
| `command`, `test_run` | `.terminal`: a first line `$ <command>` then the `tool_response` (truncated at 20,000 characters with the existing "Show the rest" control) | exit chip, `cached` |
| `prompt` | `blockquote.quote` | none |
| `guard` | `blockquote.quote.quote--heart` holding the `message`, then a list of the findings from `namedFindings(findings, message)`, each as a button that calls the same handler as "Show the evidence" | none |
| `read` | path line, then `.terminal` with the response | none |
| `session_end` | `reason` as a paragraph | none |
| others | nothing | none |

Below the main block: the existing "Next: the edit" and "Next: the rerun" buttons (`button.story-next`, now a filled prominent button). Then one `details.raw[data-raw-disclosure]` named "Record details", closed, holding: Step_Seqs, first and last event with `arrived_at`, owned permissions, unmatched permissions, pairing notes (`no result recorded`, `no start recorded`), and the raw `payload` and `tool_input` per event. The `data-raw-disclosure` attribute stays because `keyboard.js` ignores keys inside it.

The title line is `titleFor(step, projectDir)`: `Step N · Kind · subject`, where Kind is the word form (`Edit`, `Test run`, `Command`, `Prompt`, `Read`, `Guard`, `Session start`, `Stop`, `Session end`, `Other`) and subject is the Primary_Text with its prefix (omitted, with its separator, when empty). Example: `Step 5 · Edit · mathx/median.go`.

## Components and Interfaces

### File and module changes

| Path | Change | What stays the same |
| --- | --- | --- |
| `index.html` | New skeleton (outline above), favicon link, header, band, footer, drop veil, static epigraph | CSP `meta` byte for byte; `lang="en"`; one module script; relative URLs only; ids `status`, `alert`, `verdict`, `trace`, `evidence`, `detail`, `picker` |
| `styles.css` | Rewritten with the token block, layout, monitor, stamp, diff, terminal | One `prefers-reduced-motion` block; no `url(`, `@import`, `@font-face`; 2 px+ focus outline; `.unavailable` muted by token; breakpoint `max-width: 699px`; class names `.mono`, `.mono-inline`, `.visually-hidden`, `.unavailable`, `.finding--active`, `.diff-row--add`, `.diff-row--remove`, `.evidence-row--selected` |
| `favicon.svg` | **New**: 32 × 32 viewBox, `--bg` rounded square, bone baseline, red heart. No script, no external reference | n/a |
| `js/ecg.js` | **New** (pure): waveform table, `assemble`, `tailSlotsFor`, `scrollLeftFor` | n/a |
| `js/rows.js` | **New** (pure): row text, chips, unavailable rule, titles, named findings | n/a |
| `js/beats.js` | Adds `command-fail` and `guard` to the table; `beatFor` returns `wave` (from `ecg.js`), `tag`, `glyph`; `parts` and `BEAT_VIEWBOX` removed in task 7 | Shape ids, `label`, `outcome`, `accessibleName`, `nonColourCue`, `tailFor`, `traceLabel`, `SHAPES` |
| `js/trace.js` | Rewritten as the heart monitor | `mount(el, { onSelect })`, `render(state)`, group role and accessible name from `traceLabel`, `aria-pressed`, reduced-motion text under the panel |
| `js/verdict.js` | New models; `render` rewritten: stamp, facts, finding cards, stepper, no-findings line | `findingTarget`, `findingMarks`, `pageTitle`, `verdictModel` fields, `iconSvg`, focus restore of the finding button |
| `js/evidence.js` | Toolbar with icons and key titles (read from `KEY_LEGEND` in `keyboard.js`), one key hint line, new rows built from `rowViewModel` | `announcement`, `mount(el, { onAction, onSelect })`, `render(state)`, scroll the selected row into view |
| `js/detail.js` | `render` rewritten; `meta` on diff rows; `guard` field | `detailModel` fields and values, `UNAVAILABLE`, 20,000-character cut |
| `js/picker.js` | Header tools, Open a session file button, page-wide drop | selects with labels, option text from `sessions.js`, File API only |
| `js/app.js` | New regions, band visibility, stepper and copy handlers, hostname passed to the footer | single state object, `addSessions`, `setActiveSession`, `select`, `selectFinding`, `navigate`, `go*`, error handling, announcements |
| `js/steps.js` | `'guard'` added to `STEP_KINDS` (one line) | everything else, including unknown kind → `other` |
| `js/story.js` | `storySteps` added | `storyStart`, `nextEditLink`, `nextRerunLink` |
| `js/format.js` | `durationWords`, `formatClock` added | existing functions |
| `js/errors.js`, `keyboard.js`, `nav.js`, `diff.js`, `sessions.js`, `validate.js`, `loader.js`, `state.js`, `package.json` | none | all |

### `app.js` wiring

- `render()` shows or hides `#band` (`hidden`) and the epigraph with it, depending on whether a session exists, and calls `verdict.render(state, { hostname: location.hostname })` before `trace.render(state)`.
- The verdict handlers gain `onStoryStep(index)`, which calls `select(index)`, and `onCopy`, which writes `session.session_id` with `navigator.clipboard.writeText` and puts "Session id copied" in `#announce`. There is no `followStory`: the VERIFIED story is the stepper (`onStoryStep`) and the UNVERIFIED form is the first Finding_Card's "Show the evidence" button (`selectFinding`). `story.js` also exports `stepperModel(session, selection)`, the pure model behind the stepper buttons (label, step index, `current`).
- `picker.mount(el('picker'), handlers, el('empty'))` passes the empty-state container, so the "No session loaded" text sits in `main` and not in the header.
- The footer note and the top warning are filled by `verdict.render`.

### `picker.js` page-wide drop

`mount` builds the Open a session file `button` (`type="button"`, text "Open a session file") and a hidden `input[type=file][multiple][accept=".json,application/json"]` that the button clicks. The existing `change` handler calls `handlers.onFiles(files)` and clears the input. It also adds listeners on `document`:

- `dragenter` and `dragover`: when `event.dataTransfer?.types` includes `Files`, call `preventDefault()`, add one to a depth counter on `dragenter`, and show `#dropveil` (remove its `hidden`).
- `dragleave`: subtract one; at zero hide the veil.
- `drop`: when the drag carried files, `preventDefault()` (so the browser never navigates to the dropped file), reset the counter, hide the veil, call `handlers.onFiles(Array.from(event.dataTransfer.files))`.
- `dragend` and `Escape` are not needed: a drag cancelled by Escape fires `dragleave` on the document.

A drag with no files (text, links) is ignored and never shows the veil. The old `label.drop-area` is removed, so `.drop-area` leaves the stylesheet.

## Data Models

The state object (`state.js` `createState()`) is unchanged: `sessions`, `samples`, `activeSessionIndex`, `selection`, `activeFindingIndex`, `loading`, `error`. The session object that `loader.js` and `addSessions` build is unchanged: `export`, `steps`, `ignoredPairings`, `evidence` (`Map<seq, stepIndex>`), `fileName`, `exportedAt`, `isSample`, `label`.

New or extended plain-data shapes, all produced by pure functions:

| Shape | Producer | Fields |
| --- | --- | --- |
| Waveform | `waveFor(shape)` | `{ points: [[x, y, gap?]…], tone, marks: [], cue }` |
| Assembly | `assemble(shapes, tailKind, tailSlots)` | `{ d, width, height, points, gapCount, slots, tail, toneStops, tailD }` |
| Beat | `beatFor(step)` | existing `shape`, `label`, `outcome`, `accessibleName`, `nonColourCue`, plus `wave`, `tag`, `glyph` |
| Row view | `rowViewModel(step, projectDir)` | `{ number, tag, kindLabel, primary: { prefix, text, unavailable }, chips: [{ text, tone, unavailable }] }` |
| Fact | `factsModel(session)` | `{ key, label, value \| null, title \| null, copy \| null }` ×7 |
| Flag | `flagsFor(session, activeFindingIndex)` | `Map<stepIndex, [{ number, active }]>` |
| Story steps | `storySteps(session)` | `[failingIndex, editIndex, rerunIndex]` or `null` |
| Detail model | `detailModel(step, events)` | existing fields, diff rows gain `meta` |

The export schema is read, never written. `guard` events are read as ordinary events whose `kind` is `guard` and whose `message` member is a string or absent (see "Schema requests").

## Error Handling

| Situation | What the viewer does |
| --- | --- |
| Export has no `guard` events, or the schema has no `message` | Nothing changes from today; the `guard` shape and detail block are simply never used |
| A `guard` event with a null or missing `message` | Row shows the Unavailable_Word (the field is expected for `guard`); detail shows it in the muted style |
| Unknown event `kind` | `steps.js` still folds it into `other`; the line shows the dot on the baseline |
| Unknown shape id passed to `waveFor` | Returns the `other` waveform; `assemble` never throws on well-typed input |
| Unknown verdict label | Stamp shows the received text with the unknown-label note; tail is a flat line with no label; the rest of the page renders |
| `session.cwd`, `session_id`, `first_seen` or `last_seen` is null or unparseable | Facts depending on it show the Unavailable_Word; REC label shows "REC" without a time; relative paths stay as recorded |
| `last_seen` before `first_seen` | Duration shows the Unavailable_Word; nothing is guessed |
| `navigator.clipboard` missing or the write rejects | Copy button is not drawn, or the live region says "Could not copy the session id"; no exception reaches the page |
| `ResizeObserver` missing | The tail length is computed once per build from the current width |
| A drag without files | No veil; the browser's own handling is untouched |
| A dropped file that is not a valid export | Same error message and file name as before, in the alert region; a previously loaded session stays on screen |
| `findings[i].evidence` names a seq in no Step | Plain text "event not in this export"; `findingTarget` returns `null`, so "Show the evidence" marks the finding and leaves the selection alone |
| Very long session (more than 150 Slots) | Glow filter dropped (`strip--long`); the strip still scrolls inside the panel |
| Reduced motion | The one reduced-motion block removes every animation and transition; the finished line, the tail and the text labels are all still shown |

## Testing Strategy

Tests run with the existing setup: from the repository root, `node --test internal/viewer/test/*.test.mjs` (Node 20.11; `internal/viewer/js/package.json` already declares `{ "type": "module" }`) and `go test ./...`. Property-style tests use the seeded `mulberry32` in `test/rng.mjs`, at least 100 iterations, seed in the assertion message, tagged **Feature: viewer-design, Property N: title**. At the start, 210 node tests pass.

New test files: `ecg.test.mjs`, `rows.test.mjs`. Extended: `format.test.mjs`, `story.test.mjs`, `verdict.test.mjs`, `beats.test.mjs`, `steps.test.mjs`, `detail.test.mjs`, `nav.test.mjs`, `theme.test.mjs`, `shell.test.mjs`.

**Existing tests that must change, and why** (each is updated in the task that changes the code behind it):

| Test | Change | Reason |
| --- | --- | --- |
| `beats.test.mjs`: "beat table row", "eight shapes pairwise different … in drawing", "all shape drawings pairwise different", "unavailable exit code draws a gapped spike", "only the edit-cancelled shape … filled/unfilled" | Compare `wave.points` and gap flags instead of `parts`; the gapped-spike test checks exactly one gap point at `y ≤ -80`; the filled/unfilled test is replaced by "edit-cancelled has gap points, edit-applied has none" | Icon parts (paths, circles, rects, fill) are replaced by waveform points |
| `beats.test.mjs`: Property 4 | Expected shape for `command` with a non-zero exit code is `command-fail`; `guard` added to the generator; `seen.size >= 12` stays | Command failure now has its own waveform |
| `verdict.test.mjs`: "UNVERIFIED and NO_CHANGES phrases" | Expected phrase `nothing was changed` | Requirement 2.4 |
| `nav.test.mjs`: the two `rowModel` tests | Replaced by `rows.test.mjs` tests of `rowViewModel`; `rowModel` is removed with the old row layout. The `announcement` test stays | Rows no longer show `seqRange` or a raw subject; they show Primary_Text and chips |
| `theme.test.mjs` | Tokens read from this file's `## Colour and type tokens` block (18 colour tokens); verdict selectors become `.stamp--verified`, `.stamp--unverified`, `.finding--active`, `.diff-row--add`, `.diff-row--remove`, `.evidence-row--selected` | The token table moved to this spec; the old `.verdict-head--*` classes are gone |
| `shell.test.mjs` | Adds: favicon `link`, `h1` text, tagline text, the footer sentence, no `drop-area`, `#band`, `#dropveil`, `#warning`, `#empty` present | New skeleton |
| `steps.test.mjs` | One example: kind `guard` stays `guard`; `mystery` and `weird` still become `other` | `guard` is a known kind now |
| `docs/viewer-checklist.md` section text | Updated in task 9, including the `safety.test.mjs` checklist-topics test (the topics it looks for stay present) | New layout wording |

Every other existing test stays as it is.

**Examples (pure)**: the sample (`median-fix`) gives: facts `toy-go`, `sess_bb0504ed`, duration `10 seconds`, steps `8`, test runs `2 (1 passed, 1 failed)`, edits `1 (1 applied, 0 cancelled)`; rows for the 8 steps (prompt text; `START` empty; `cd ... && ` prefix for the two test runs; `mathx/median.go` for the read and the edit; `failed (exit 1)`, `passed`, `applied`; STOP and END empty); the verified line "step 5 … step 6"; stepper indexes at seq 5, 10, 13.

**Static checks**: `safety.test.mjs` (already scans every `js/*.js` and `index.html`) covers the new modules automatically; `favicon.svg` gets a test that it has no `<script`, no `style=` and no `href`.

## Correctness Properties

*A property is a characteristic that holds across all valid executions: a formal statement that bridges the requirements and machine-checked tests.*

### Property 1: The ECG path never moves left

For any list of Step shape ids (drawn from `SHAPES`), any tail kind and any tail length ≥ 3, `assemble` SHALL return points whose `x` never decreases, whose first point is `(0, 100)` and whose last point is `(width, 100)`, where `width = (shapes.length + tailSlots) * 84`.

**Validates: Requirements 4.3, 4.4, 4.26**

### Property 2: One path element, gaps are the only breaks

For the same inputs, the `d` string returned by `assemble` SHALL contain exactly `1 + gapCount` `M` commands, and `gapCount` SHALL equal the sum of the gap points of the slots' waveforms.

**Validates: Requirements 4.2, 4.3**

### Property 3: Waveforms are pairwise different

The 16 Step shapes of `SHAPES` SHALL have pairwise different `{ points, marks }`, and `tail-beat` and `tail-rest` SHALL differ from each other and from every Step shape (`tail-rest` and `other` draw the same flat line and differ by the dot mark of `other`).

**Validates: Requirements 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16, 4.17, 4.18, 4.19, 4.20, 4.21, 4.22**

### Property 4: Waveforms are well formed

Every waveform SHALL start at `[0,0]`, end at `[84,0]`, have `x` non-decreasing within `[0, 84]`, have `y` within `[-90, 54]`, and have no gap flag on its first point.

**Validates: Requirements 4.3, 4.4**

### Property 5: Heights follow the story

The highest rise (most negative `y`) SHALL be ordered `read < prompt < command < every test shape`; `test-fail` SHALL reach `y ≥ 48` below the baseline; `test-pass` SHALL stay within `y ≤ 14` below the baseline; `test-unknown` SHALL have exactly one gap point at `y ≤ -80`; `edit-applied` SHALL go down (`y > 0`) before it goes up (`y < 0`); `edit-cancelled` SHALL have at least one gap point and `edit-applied` none; `command-fail` SHALL be `command` plus a dip below the baseline.

**Validates: Requirements 4.12, 4.13, 4.14, 4.15, 4.16, 4.17, 4.18**

### Property 6: Shape is a pure function of kind and outcome

For any two Steps with equal `kind`, `unpaired`, exit code and `applied` value, `beatFor` SHALL return equal `shape`, `wave`, `tag` and `glyph`, whatever their `seqs`, numbers or text.

**Validates: Requirements 4.8, 4.33**

### Property 7: The tail always reaches the edge

For any viewport width and Step count, `tailSlotsFor` SHALL return at least 3, and `(stepCount + tailSlots) * 84` SHALL be at least the viewport width.

**Validates: Requirements 4.26**

### Property 8: Unavailable only where Kiro could have sent a value

For any Step, `unavailableFields(step)` SHALL be empty when the kind is `prompt`, `session_start`, `stop`, `session_end` or `other`; and for `command`, `test_run`, `edit`, `read` and `guard` it SHALL list exactly the expected fields (table above) whose value is `null`. No chip and no Primary_Text SHALL contain the word "unavailable" unless `unavailableFields` is not empty.

**Validates: Requirements 5.16, 5.17, 6.12, 6.13**

### Property 9: Primary text rules

For any prompt text, the Primary_Text SHALL contain no newline and SHALL be a prefix of the text's first line. For any directory `d` and relative path `p` made of path segments, `relativePath(d + '/' + p, d)` SHALL equal `p`. For any command, `prefix + text` SHALL equal the command with its leading `cd <dir> &&` replaced, and a command without a leading `cd … &&` SHALL have an empty prefix and equal text.

**Validates: Requirements 5.5, 5.6, 5.7, 5.8**

### Property 10: Duration in words is exact to its unit

For any whole number of seconds from 1 to 10⁷, `durationWords` SHALL match `<n> <unit>[ <m> <smaller unit>]` with singular for 1, the first unit the largest non-zero one, and the printed number(s) SHALL equal the true quotient and remainder of the elapsed seconds. For a negative span or an unparseable time it SHALL return `null`.

**Validates: Requirements 2.14, 2.18**

### Property 11: The story stepper is ordered

When `storySteps(session)` is not `null`, it SHALL return three strictly increasing indexes whose Steps are a failing test run, an applied edit and a passing test run.

**Validates: Requirements 3.10, 3.11**

### Property 12: Flags only for cited steps

For any session and active finding, every Step that `flagsFor` flags SHALL hold at least one evidence seq of a finding with severity `error`, or of the active finding; and no Step outside those sets SHALL be flagged.

**Validates: Requirements 4.29, 4.30**

## Schema requests

Items the viewer needs that `internal/export/schema.go` does not carry. The schema is not changed by this spec.

1. **Guard events.** `EventKind` has no `guard` value and `ExportEvent` has no `message` member. The viewer reads `kind: "guard"`, `hook_event_name: "TelltaleGuard"` and `message` when an export carries them, and shows an export without them as it does today. The recorder is about to start exporting them. Until then guard rendering is verified by tests with hand-built events and by the checklist with a hand-edited export.
2. **Findings named by a guard.** A guard event does not carry the indexes of the findings it named. The viewer lists the verdict findings whose `rule_id` text appears in `message` (Assumption A7).

## Assumptions

- **A1.** The unavailable rule is a fixed table by Step kind (see "The unavailable rule"). `exit_code` counts only when the Step has a `post` event, because a Step with only a PreToolUse has no result yet and is described by the chip "no result recorded".
- **A2.** The Stamp shows `NO CHANGES` (space) for the machine value `NO_CHANGES`, as the design brief asked, while `docs/brief.md` says machine values stay plain. The machine value stays in `document.title`, the session picker and `verdictModel.label`. If this is wrong, change `stampWord` in one place.
- **A3.** "Header bar" is not sticky. "Sticky under the header on wide screens" is read as: the detail panel stays in view 16 px below the top of the viewport while the page scrolls, at widths ≥ 1000 px.
- **A4.** Slots are exactly 84 px, not "at least 84 px". Fixed width makes the geometry a pure function. A user cannot widen them.
- **A5.** `session-start` and `session-end` are both a short vertical tick as asked, told apart by position (left of centre, right of centre) so that all shapes are pairwise different.
- **A6.** The line is one `path` element. Gap shapes (cancelled edit, unknown exit code, unpaired) add `M` jumps inside it. Per-Slot colour comes from a hard-stop gradient, not extra paths. The UNVERIFIED heartbeat flare is a separate decorative overlay path built from the same tail points, because partial animation of one path is not possible with CSS alone.
- **A7.** "The findings it named" in a guard message means verdict findings whose `rule_id` is a substring of the message. Nothing else links a guard event to findings today.
- **A8.** The CSP conclusion stands on the policy text and current browser behaviour for CSSOM writes, but nothing here depends on the CSSOM exemption, because no `element.style` call is used.
- **A9.** `firstSentence` cuts at the first `.`, `!` or `?` followed by whitespace or the end of the line. An abbreviation such as "e.g. " cuts early; the detail panel still shows the whole message.
- **A10.** Paths are compared as text with `/` or `\` separators. No case folding, no `..` resolution.
- **A11.** The facts "test runs" and "edits" count Steps (a paired Pre and Post is one), not events. A test run with an unavailable exit code adds `, U unknown`.
- **A12.** The "Open a session file" button, the sample switch and the session switch replace the old drop box. The "No session loaded" text moves into `main` (`#empty`) and says the same as before; the checklist wording about the "drop area" is updated.
- **A13.** The page-wide drop listens on `document` and prevents the default action only for drags that carry files. Dropping a file on a non-file target no longer makes the browser open the file.
- **A14.** Above 150 Slots the line loses its drop-shadow glow (`strip--long`) to keep paint cost down. Very long sessions (thousands of Steps) make a very wide SVG; no virtualisation is attempted.
- **A15.** Unsanitized exports on `localhost`, `127.0.0.1` or `[::1]` show the notice in the footer; on any other host the warning bar at the top. Using the host name only changes where a warning is shown, not how data loads (the heartbeat-viewer rule that data loading never branches on host name still holds).
- **A16.** `internal/viewer/embed.go` is owned by another spec and does not exist at this commit. If it lists files by name, `favicon.svg` must be added there by that spec. This spec does not touch it.
- **A17.** The Tick_Label glyphs `✓`, `✗` and `?` rely on system fonts; they are inside the `aria-hidden` visual label and the same information is in the accessible name.
- **A18.** `.kiro/specs/viewer-design/.config.kiro` is created because the spec format needs it. It is left out of the single commit on purpose (the instruction was to commit the three spec documents only).

## Amendments, 2026-12-02

These changes follow Requirements 11 to 17. Where they differ from the text above, this section wins.

### New pure module `outcome.js`

All reading of the new export members lives in one file so that no other module guesses.

| Function | Result |
| --- | --- |
| `testOutcome(step)` | `"passed"`, `"failed"` or `null`: `field(step, 'test_outcome')` for a `test_run` Step, `null` for any other kind and for any other value |
| `isMaskedFailure(step)` | `testOutcome(step) === 'failed'` and `field(step, 'exit_code') === 0` |
| `isCommandChange(step)` | kind `command` or `test_run`, `step.post` present, `step.post.counts_as_change === true` (A20) |
| `isEditChange(step)` | kind `edit` and `field(step, 'applied') === true` |
| `isChange(step)` | `isEditChange \|\| isCommandChange` |
| `isEditStop(step)` | kind `edit` (any, as before) or `isCommandChange`; the stop of "Next edit" |
| `changedFiles(step)` | the strings of `step.post.changed_files` when it is an array, else `null` |
| `changeCount(files)` | `changed 1 file`, `changed N files`, or `changed files unavailable` when `files` is `null` or empty |

`isFailingTest` and `isPassingTest` in `story.js` and every count in `verdict.js` call `testOutcome`. Nothing else reads `exit_code` of a test run, except the chip text "failed (exit N)", the accessible name and the guard.

### Waveforms for a Command_Change

Five new shapes join the table. Each is the amber edit stroke followed at once by the command's own shape, compressed to fit one 84 px slot. A wave may now carry `tones`, a list of `[x, tone]` pairs: the gradient changes colour hard at each `x`.

| Shape id | Points (slot-local, y up is negative) | Tones | Gap |
| --- | --- | --- | --- |
| `change-command` | (0,0) (10,0) (14,22) (19,-36) (24,0) (28,0) (32,-34) (56,-34) (60,0) (84,0) | 0 edit, 26 base | none |
| `change-command-fail` | (0,0) (6,0) (10,22) (15,-36) (20,0) (22,0) (26,-34) (44,-34) (48,0) (52,20) (62,20) (68,0) (84,0) | 0 edit, 22 bad | none |
| `change-test-pass` | (0,0) (18,0) (22,26) (28,-40) (34,0) (38,0) (43,8) (52,-88) (61,14) (66,0) (84,0) | 0 edit, 36 ok | none |
| `change-test-fail` | (0,0) (2,0) (6,22) (11,-36) (16,0) (18,0) (22,8) (28,-80) (33,-24) (38,-70) (44,52) (49,-14) (54,30) (60,0) (84,0) | 0 edit, 17 bad | none |
| `change-test-unknown` | (0,0) (18,0) (22,26) (28,-40) (34,0) (38,0) (43,8) (52,-84) (60,-84,gap) (67,14) (72,0) (84,0) | 0 edit, 36 base | one |

`beatFor` picks the shape: an unpaired Step keeps its unpaired shape; otherwise a Command_Change gives `change-` plus the shape it would have had (`command`, `command-fail`, `test-pass`, `test-fail`, `test-unknown`). `beatFor` also returns `changed: true` and `tag` unchanged; the DOM puts the pencil `✎` in its own `aria-hidden` span before the tag. A test run's shape comes from `testOutcome`: passed `test-pass`, failed `test-fail`, `null` `test-unknown`.

Accessible name: `Step N, kind, outcome` plus `, changed N files` or `, changed files unavailable`. A test run's outcome text is `passed`, `failed` or `result unavailable`, with `, exit code N` after `passed` and `failed` when the code is known.

### Row chips

`chipsFor` order: outcome chip, `cached`, then the change chip. A test run: `passed` (ok), `failed (exit N)` or `failed` (bad), `result unavailable` (muted, unavailable) when the Step has a result event and no outcome. A command keeps `exit N` and `exit unavailable`. The change chip is `changeCount(files)` with tone `edit`; `changed files unavailable` is muted and marked unavailable. `unavailableFields` for a test run becomes `command` and `test_outcome` (outcome only with a result event); a Command_Change with no files adds `changed_files`.

### Verdict, facts and story

- `factsModel`: the `edits` fact becomes `changes`, label `changes`, value `N (A by edit tool, B by command)`. The `tests` fact counts `passed`, `failed` and `unknown` by `testOutcome`. The `project` fact has `hidden: true` and value `hidden in this export` when `cwd` is `"$PROJECT"`; the DOM puts it in `.hidden-value` (muted italic).
- `verifiedLine`: last Change_Step `c`, last test run `t`; both set, `t >= c`, `testOutcome(t) === 'passed'`. `t === c` is the combined case (Requirement 12.9) and the model marks it `same: true`.
- `storyPlan(session)` in `story.js` returns `{ indexes, labels }` or `null`, and `storySteps` returns its `indexes`. Only `VERIFIED` sessions have a plan. For the first failing test `i` that has a Change_Step `j` after it: if `j` is also a passing test, the plan is `[i, j]` with the labels `1 The failing test`, `2 The fix and rerun`; else the plan needs a passing test `k` after `j` and is `[i, j, k]` with the old three labels. If no failing test starts a plan, the first Step that is both a Command_Change and a passing test gives `[j]` with `1 The fix and rerun`. `nextEditLink` goes from a failing test to the next Change_Step; `nextRerunLink` goes from a Change_Step that is not itself a test run to the next test run.
- `initialSelection(session)` in `story.js` is pure: UNVERIFIED gives `findingTarget` of the first `error` finding, else of the first finding with evidence in a Step, else `0`; VERIFIED gives `storyPlan.indexes[0]`, else the last Change_Step, else `0`; NO_CHANGES and any other label give `0`; no Steps give `null`. `app.js` calls it in `setActiveSession`.

### Step numbers

`verdictModel` evidence entries gain `stepNumber` (the Step's `stepNumber`, `null` when missing) and `label` (`step N`, or `event not in this export`). The DOM shows `Evidence: step 4, step 5` with one link per distinct Step. `seq` is read only by `detail.js` in Record_Details.

### Strip layout

CSS decides the widths and the DOM stays free of inline style. `.strip` is a flex row with `min-width: 100%` and `width: max-content`. `.slot` is `flex: 1 1 0; min-width: 84px; max-width: 132px`. One `.tail` element after the slots is `flex: 4 1 0; min-width: 336px` and holds the tail label. The browser then does what Requirement 14 asks: Slots share the spare width up to 132 px, the tail takes the rest, and below 84 px per Slot the Strip is wider than the panel and scrolls.

The SVG is drawn from the same rule in pure code, `layoutFor(viewportWidth, stepCount)`:

```
slot = clamp(viewportWidth / (stepCount + 4), 84, 132)
width = max(viewportWidth, (stepCount + 4) * 84)       when it fits: exactly viewportWidth
tailWidth = width - stepCount * slot
tailSlots = floor(tailWidth / slot)                    at least 4
beat = tailWidth / tailSlots                           each tail beat, between one and two slots wide
```

`assemble(shapes, tailKind, tailSlots, slotWidth = 84, beatWidth = slotWidth)` stretches every Waveform's x by `slotWidth / 84` (or `beatWidth / 84` in the tail). Marks keep their size and move with the slot centre. `tailSlotsFor(viewportWidth, stepCount)` returns `layoutFor(...).tailSlots`; `scrollLeftFor` takes the slot width as a fourth argument. `trace.js` measures the scroll area's inner width (`getBoundingClientRect().width` minus the 2 px border, floored), calls `layoutFor`, builds the SVG, and rebuilds only the SVG when a `ResizeObserver` reports a new width.

Rows inside the Strip: the plot area is 160 px (`PLOT_HEIGHT`); under it the label row is 52 px: step number (13 px), Kind_Tag (11 px, `letter-spacing: 0.08em`, muted), glyph. The tail label sits in the same row. The scroll area has no fixed height: it is 212 px of content plus the scrollbar below it, so the scrollbar never covers a label. The panel loses its fixed 224 px height.

Scrollbars: `:root` sets `color-scheme: dark`; every element sets `scrollbar-width: thin; scrollbar-color: var(--control) var(--glass)`; `::-webkit-scrollbar` rules (10 px, track `--glass`, thumb `--control` with a 2 px `--glass` border) cover older WebKit. No new token is needed.

### Detail panel

- `titleFor` for kind `guard` returns `Step N · Guard · Tell-Tale spoke`. The row text still uses the first sentence of the message.
- `parseOutput(text)` in `detail.js` (pure): `/^Output:\n([\s\S]*)\n\nExit Code: (-?\d+)\s*$/` gives `{ output, exitCode }` with trailing newlines of `output` removed; no match gives `{ output: text, exitCode: null, wrapped: false }`. Only command and test-run output is parsed; a `read_file` response is shown as it is. An empty output shows "No output." in the muted style.
- `detailModel` gains `output` (`{ text, wrapped }`), `maskedFailure`, `changedFiles` (`null` or the array) and `changeChip`, and `raw` entries gain `toolResponse`. Record details shows `tool_response` as the raw string.
- Order in a command's main block: the masked-failure line, the command line, "Files changed by this command" with the list, then the output block.
- The guard block adds `p.guard-note` under the quotation.

### Samples

`sample/index.json`, one entry per line so that replacing one is a one-line change:

```json
[
  {"label": "Fixed and proven", "description": "Kiro saw the test fail, fixed the bug and ran the tests again.", "file": "median-fix.export.json"},
  {"label": "Said done, never tested", "description": "Kiro changed the code and stopped. Nothing shows the change works.", "file": "untested.export.json"},
  {"label": "Caught at the door", "description": "Kiro tried to finish without testing. Tell-Tale spoke up.", "file": "caught.export.json"}
]
```

When the recordings arrive, the first line's `file` becomes `proven.export.json`. `loadInitial(fetchFn, setStatus, warn = console.warn)` reads every listed file, validates it, skips and warns about each file that is missing or invalid, and returns only the readable entries as `samples` (with `description`). It loads the first readable one. `sourceNote(session)` in `errors.js` is pure: `Sample: LABEL. DESCRIPTION`, `Sample: LABEL.` without a description, `Sample session` when the label is unknown, and an empty string for a file the user opened.

### Existing tests that must change, and why

| Test | Change | Reason |
| --- | --- | --- |
| All tests that read `sample/median-fix.export.json` and expect pass or fail from an exit code (`rows`, `story`, `verdict`, `beats`, `ecg`, `nav`, `detail`, `sessions`) | Read the sample through `withOutcomes` in `test/fixtures.mjs`, which adds `test_outcome` from `exit_code`, `counts_as_change: false` and `changed_files: null` | The sample predates the members; the viewer now reads `test_outcome` only. The sample file itself is a byte copy of a Go fixture and stays as it is |
| Hand-built test run events in `rows`, `beats`, `story`, `nav` tests | Gain `test_outcome` next to `exit_code` | Same |
| `ecg.test.mjs`: `tailSlotsFor`, `assemble` width tests, Property 7 | New minimum tail of 4, `layoutFor` rules, widths in the grown-slot case | Requirement 14 |
| `beats.test.mjs`: shape count, Property 4 | The new shapes and the outcome-based test shapes | Requirements 11 and 12 |
| `verdict.test.mjs`: facts example, `verifiedLine`, evidence model | `changes` fact, `same` flag, `stepNumber` and `label` | Requirements 12 and 13 |
| `story.test.mjs`: Property 11 | Generator carries `test_outcome`; combined-step cases added | Requirement 12 |
| `shell.test.mjs`: sample index test | Three entries with `description` | Requirement 17 |
| `theme.test.mjs`: content width | 1320 px | Requirement 16.3 |
| `safety.test.mjs`: checklist topics | `1320 px` replaces `1240 px` | Requirement 16.3 |
| `detail.test.mjs`, `rows.test.mjs`: guard title | `Step N · Guard · Tell-Tale spoke` | Requirement 15.1 |

### Correctness properties added

- **Property 13: Outcome decides the test run.** For random test runs with random `exit_code` and `test_outcome`, the shape, chip, glyph, fact count and story use `test_outcome` only: changing `exit_code` while keeping `test_outcome` never changes them (except the number inside "failed (exit N)").
- **Property 14: A change is a change.** For random step lists, `target('edit', …)` stops exactly on the Steps for which `isEditStop` is true, and the `changes` fact equals A plus B.
- **Property 15: The strip fits or scrolls.** For random widths and step counts, `layoutFor` gives `width === viewportWidth` when `(n + 4) * 84 <= viewportWidth`, else `(n + 4) * 84`; the slot is between 84 and 132; `tailSlots >= 4`; `n * slot + tailWidth === width`.
- **Property 16: Combined waveforms stay well formed.** Every new shape starts at `[0,0]`, ends at `[84,0]`, has non-decreasing x, y in `[-90, 54]`, and is different from every other shape.
- **Property 17: Output unwrapping loses nothing.** For random output texts and exit codes, `parseOutput('Output:\n' + t + '\n\nExit Code: ' + n)` gives `t` (without trailing newlines) and `n`.
- **Property 18: No seq on the page.** For random sessions, no string in the `verdictModel` findings, `factsModel`, `rowViewModel` or `titleFor` output contains the text `seq`.

### Assumptions added

- **A19 to A22**: see the requirements amendments.
- **A23.** The middle story part keeps the text "The edit" for a Command_Change. The label of a part is not worth a second wording; the chip and the pencil glyph already say a command made the change.
- **A24.** A cancelled edit still stops "Next edit" (as before) but is not a Change_Step.
- **A25.** The initial selection is silent apart from the polite announcement that every selection already makes.
- **A26.** Samples are probed with a full fetch of each listed file at load. They are small, and the browser cache answers the second fetch when the user picks one.
- **A27.** Until `proven.export.json` exists, the first sample is the old `median-fix` export. It has no `test_outcome`, so by A19 its two test runs read "result unavailable" and the page shows VERIFIED with no story. This is a known gap that the replacement of one line of `index.json` closes.

## Amendments (2026-12-03, third round: live recordings)

Three sessions recorded live in Kiro are bundled as `proven`, `untested` and `caught`. Tasks 18-24 follow from trying the merged build in Chrome with them.

### 18. Samples are the three listed files (task 18)

`sample/` holds `index.json` and the three files it lists, nothing else. `sample/median-fix.export.json` is removed; the golden `testdata/export/median-fix.export.json` stays as the recorder's file. `loader.js` has no hard-coded sample name: when `sample/index.json` is missing or not a usable list, no sample is offered and `loadInitial` returns `none: true`. Otherwise the first readable listed file loads, as before. Assumption A27 is closed: the first sample is `proven.export.json`.

`samples.test.mjs` replaces the "byte copy of the Go fixture" test. For every listed file it checks that the file validates, has `sanitized: true` and no `/Users/` or `/home/` in its text, and has the verdict its label promises: `proven` VERIFIED, `untested` UNVERIFIED with a `NO_TEST_RUN` finding, `caught` VERIFIED with a guard event followed by a passing test run. One further test asks that every event has an integer `step` and that `verdict` has a `guard` member; a sample without them fails it with "sample needs re-export with telltale <version>". The samples are re-exported by the recorder from the original recordings and are not edited by hand, so that single test is red until then. Tests that need those members from a sample skip themselves with a pointer to it, so the red test is the only one.

### 19. Step numbers come from the recorder (task 19)

`foldSteps` sets `stepNumber` to the `step` of the Step's first event (the PreToolUse of a pair) when every event of the export has an integer `step` of at least 1. If any event lacks one, the viewer numbers the whole export itself, one per Step in order, as before; mixing the two numberings would put two different "step 4" in one session. The recorder (recorder-and-verdict task 36) and the viewer define a Step the same way, so on a new export the two agree and the numbers on the page, in the CLI and in the stop-guard message are the same. `evidence_steps` is not read: an evidence link resolves a seq to its Step and shows that Step's number. A viewer test runs the viewer's own numbering on the golden export and on each sample with `step` removed, and compares it with the recorder's.

### 20. The story of a caught session (task 20)

`story.js` gains `guardPlan(session)`: when `verdict.guard` is an object whose `change_step`, `spoke_at_step` and (when not null) `answered_by_step` are step numbers of this session (matched on `stepNumber`, which is the recorder's number, task 19), it gives the parts `[change, guard, tests]`, or `[change, guard]` when `answered_by_step` is null. A missing, null or malformed member gives no plan, so an older export is read as before.

- `storyPlan` returns the guard plan first, for any verdict label; the stepper reads "1 The change", "2 Tell-Tale speaks", "3 The tests run" (the first two when unanswered). `storyStart` gives `{form: 'guard', index}` for the change.
- `initialSelection` returns the guard step for such a session, whatever its verdict.
- `guardNextLink(session, selection)` gives `{label, index}` for the next part ("Next: Tell-Tale speaks", "Next: the tests run"), null at the last part, and undefined when the selection is not a part of the story. The detail panel uses it, and keeps "Next: the edit" and "Next: the rerun" only where it returns undefined.
- `verdictModel` gains `caught`, true when the plan has three parts. The band shows the recorder's summary, which tells the story (recorder-and-verdict task 37). A VERIFIED caught session replaces the generic "No findings. The last change (step 4) was followed by a passing test run (step 7)." with "No findings. The change (step 4) was caught: Tell-Tale spoke at step 6, and the tests passed at step 7.", each step a link. When `caught`, a badge "caught at the door" sits under the stamp (`.caught-badge`, green, 14 px). An unanswered session has no badge.
- Test fixture `test/fixtures/caught-guard.export.json` is the caught sample with the recorder's new members written in (it is a test fixture, not a sample). The test over the real `caught.export.json` skips itself while that sample has no `guard` member.

### 21. The Session switch (task 21)

Requirement 16.2 says the "Session" select shows only when more than one session is loaded. After choosing another sample it showed, because `chooseSample` added the new sample to the list and kept the old one, so every sample the visitor looked at piled up in the select. A sample is one session of one source. `switchSample(existing, incoming)` in `sessions.js` now replaces the loaded sample (sessions with `isSample`) and keeps files the visitor opened; `chooseSample` uses it and no longer keeps earlier samples around (the browser's cache answers a second fetch of the same file). With one sample on screen `showSessionSwitch` is false. When the visitor has opened a file as well, two sessions are loaded and the select shows, as the requirement says.

### 22. A page that did not start (task 22)

Chrome showed a header over a blank page when a module failed to load, because everything the page shows is built by `js/app.js` and its imports. `js/boot.js` is a classic script (no `import`, no `export`), loaded with `defer` before the module: `<script defer src="js/boot.js">`. It starts one timer of 4000 ms. When the timer fires and `<html>` has no `data-telltale-started` attribute, it hides the loading line and puts a paragraph `.start-failed` with `role="alert"` at the top of `<main>`: "The viewer did not start. Reload the page." `app.js` sets the attribute as the first thing `start()` does, so a slow network does not trip it: only a module that never ran does. The attribute is read when the timer fires. The content security policy is unchanged (`script-src 'self'`): both files are same-origin, and there is no inline script.

`index.html` carries `<p id="loading" class="loading-line">Loading the session...</p>`, muted, until the first `render()`, which hides it. The live region `#status` keeps its text for screen readers and is visually hidden, so the page shows one loading line, not two. The scripts' test runs `boot.js` in a `node:vm` context with a stub `document` and a recorded `setTimeout`, so no browser or DOM library is needed.

### 23. Static mode in the loader (task 23)

`telltale site` writes `<meta name="telltale-mode" content="static">` into its `index.html` (recorder-and-verdict task 38). `isStaticMode(document)` in `loader.js` is true only for that meta with the content `static`; a missing meta, another content, or no `document` (Node) is false. `app.js` calls it once and hands the result to `loadInitial(..., { staticMode })` and `loadProjectSessions(..., { staticMode })`. In static mode `loadInitial` does not request `/export.json` (it starts with `sample/index.json`, and ignores any answer a host might give to `/export.json`), and `loadProjectSessions` returns `[]` without a request. The visitor's browser then logs no 404 for either file. Without the marker nothing changes: `/export.json` is asked first, and the page `telltale open` serves has no marker.

### 24. Footer wording (task 24)

`noticesModel` words the footer note for a person: a sanitized session file says "Sanitized session: N redactions." (a single one is "1 redaction."), and an unsanitized one opened on this machine (`localhost`, `127.0.0.1`, `[::1]`) says "Unsanitized session from this machine." The top bar for an unsanitized session that is not on localhost keeps "This session is not sanitized and may contain paths and secrets". Ignored pairings still add their own entry, and the entries are joined with " · ".

## Amendments (2026-12-03, fourth round: a long real session)

Tasks 25-30. The recorded round-three session (111 steps, 107 shell commands of up to 115 lines) made a page 151,000 px tall: every evidence row, the verdict band and the detail title quoted the whole command, 25 finding cards were stacked, and on load the window jumped down to the selected step. The recorder now gives every command a `label` (recorder-and-verdict task 40) and every rule at most one finding (task 42). The heart monitor is not changed.

### 25. The page does not move on its own (task 25)

Nothing in `js/*.js` scrolls the window: no `scrollIntoView`, `scrollTo`, `scrollBy` or `window.scroll*`, and every `focus()` passes `preventScroll: true` (`scroll.test.mjs` scans for all of them). A selection, by any means, moves two boxes and nothing else:

- the monitor strip, sideways (`scrollLeftFor`, unchanged);
- the evidence list, vertically, inside its own box: `nearestScroll(itemStart, itemSize, viewStart, viewSize)` in `scroll.js` is the least move that shows the selected row (the row's `offsetTop` from the list, which is `position: relative`). The list keeps its scroll position when it is drawn again for the same session and selection, and starts at the top for another session.

The evidence list and the detail panel are scroll boxes with `max-height: min(72vh, 760px)` and the dark thin scrollbars of the rest of the page. The detail panel is no longer sticky. Below 1000 px, where the two columns become one, the list is at most `55vh` and the detail follows at natural height (`max-height: none`). The detail panel scrolls back to its top when another step is selected.

Checked in Chrome (headless, over the DevTools protocol) on the recorded session: `window.scrollY` is 0 after load with the selected step 108 far down the list.

### 26. Evidence rows are one or two lines (task 26)

A command or test row shows `event.label` (`primaryText`): no "cd ... &&" prefix and no old shortening. A missing, null, empty or non-string label falls back to the old reading of `command` (`splitCd`), so an export from before recorder-and-verdict task 40 reads as before. The detail title uses the same text. A prompt row shows the first line of the prompt. The row's text takes the width the number, the tag and the chips leave and is clamped to two lines with an ellipsis (`-webkit-line-clamp: 2`). The chips do not wrap and sit at the right of the first line (`flex: none`, `align-items: flex-start`). A row is `min-height: 34px` and `max-height: 52px` with its overflow hidden, so it is never taller; measured in Chrome on the recorded session, 111 rows were 34 to 50 px. The sample test accepts a sample without `label` (the three samples are re-exported outside the recorder's tests), and checks the label of any event that has one.

### 27. Detail panel for long commands and outputs (task 27)

- Title: "Step 108 · Test run · <label>" (the label from task 26), 18 px, clamped to two lines.
- The command is a `pre` (`.command-text`) that keeps line breaks and indentation (`white-space: pre`), scrolls inside 220 px, and has a "Show all" / "Show less" toggle when `commandModel` says it is cut (more than `COMMAND_LINES` = 10 lines). The model is `detailModel(...).commandBlock`, `{lines, cut}`, null for other kinds.
- The masked-failure line, the changed files (list scrolls inside 160 px) and the output follow. The output block is at most 420 px with its own scroll. For a test run it opens at its end (`output.opensAtEnd`; the DOM sets `scrollTop` after the panel is attached). A test run's output longer than 20,000 characters shows its last 20,000 (`truncateTail`, `output.tail`) with "Show all", because the result is at the end; other outputs keep showing their start with "Show the rest".
- A prompt (and a guard message) is a quotation block with the same 420 px limit and keeps its line breaks. "Record details" blocks scroll inside 320 px.
- The panel scrolls back to its top when another step or session is shown.

Measured in Chrome on the recorded session: step 12 (66-line command) command block 220 px, output 420 px opened at its end, title 23 px (one line), window scrollY 0.

### 28. A verdict band that stays short (task 28)

- Cards are the findings with severity `error`, and any severity the viewer does not know (never hidden). Warnings and notes sit behind one line, "3 warnings, 1 note · Show" (`collapsedSummary`, `verdictModel().cards` and `.collapsed`), which expands them and then reads "· Hide". When the active finding is one of the collapsed ones, the group is open (`collapsed.forcedOpen`). Finding numbers stay those of the export, so the strip's "F2" flags still match.
- A finding shows its first five evidence links (`EVIDENCE_LINKS_SHOWN`) and "+N more", which lists them all.
- The summary is clamped to three lines and a finding's text to four, with a "more" / "less" toggle that appears only when the text is cut (checked after the band is in the page: `scrollHeight` against `clientHeight`). What the person opened (the group, long evidence lists, clamps) is kept across redraws of the same session and dropped for another.
- The card is compact: the "Show the evidence" button sits in its head line.
- `.band` has `max-height: 60vh` and scrolls inside itself, so no session can make it taller than about 60% of the window.

Measured in Chrome (1280x900) on the recorded session: band 490 px (limit 540), `scrollY` 0, stamp, summary and heart monitor in the first screen.

### 29. An overview for long sessions (task 29)

`overview.js` is pure. `tickClass(step)` gives `fail` (failed test run), `pass` (passed test run), `change` (applied edit or command change), `guard` or `rest`; a guard is drawn as a small heart. `overviewModel(steps, barWidth)` gives one tick per step, `tickWidth` = bar width / steps clamped to 2 to 4 px; when the steps do not fit at 2 px they share ticks (at most `barWidth / 2`), and a shared tick takes the most telling class (fail, guard, change, pass, rest). `needsOverview(scrollWidth, clientWidth)` is true when the strip is wider than the monitor, and the bar is hidden otherwise. `bracketFor` gives the part of the strip in view, `scrollForFraction` the scroll position that centres the view on a point of the bar.

The bar (`.overview`, 18 px, between the monitor header and the strip, drawn as an SVG with the measured width) is a `role="slider"` named "Session overview". A click or drag scrolls the strip (pointer events, with pointer capture when there is a pointer to capture). Arrow keys move the first visible step by ten (`sliderMove`), Home and End go to the ends; the key handler stops the event, and the page's step keys (`keyboard.js`) ignore anything inside a slider. `aria-valuenow` is the first visible step, `aria-valuetext` reads "steps 101 to 111 of 111". The bracket follows the strip's `scroll` event. The monitor itself is unchanged.

Checked in Chrome: on the recorded session the bar is 18 px with 112 marks, a click at 10% scrolls the strip, an arrow key moves it ten steps.

### 30. Facts of a long session (task 30)

The test runs fact keeps its form, "test runs: 52 (16 passed, 28 failed, 8 unknown)". When `verdict.guard` has a `times` count, an eighth fact "guard: spoke N times" ("spoke 1 time" for one) follows the seven; without a guard, or without a usable count, there is none. `durationWords` keeps words under a minute ("10 seconds") and is short from a minute on: "15 min 9 s", "1 h 3 min", "1 d 1 h"; a unit with nothing left over is alone ("1 min").

## Amendments (release: links into the viewer)

### 31. Link parsing and sample choice (task 31)

`js/link.js` is pure. `parseLink(search, hash)` returns `{ sample, step, motionOff }`: `sample` is the non-empty `sample` parameter or `null`; `step` is N when the hash is exactly `#step=N` with N a whole number of 1 or more, else `null`; `motionOff` is true when `motion` is `off`. `sampleIndex(entries, name)` is the index of the entry whose `file` is `NAME.export.json`, and 0 for an unknown name or `null`; it is `null` for an empty list. `stepIndex(steps, n)` is the index of the step whose `stepNumber` is n, else `null`. `viewLink(search, { sample, step })` returns the query and hash to show: other parameters are kept, `sample` is set or removed, and the hash is `#step=N` or empty.

`loadInitial` takes `{ sample }` in its options and opens `sampleIndex(readable entries, sample)` instead of always the first; the list the sample switch offers is unchanged.

### 32. The step in the address (task 32)

`app.js` parses the address once in `start`. After the first session is added it selects `stepIndex(session.steps, link.step)` when that is not `null`. `render` ends by calling `history.replaceState(null, '', location.pathname + viewLink(...))` when the link differs from the current one. The code never calls `pushState` and never assigns `location.hash`.

### 33. Motion off (task 33)

`prefersLessMotion(root, matchMediaFn)` in `link.js` is true when `<html>` has `data-motion="off"` or the media query matches; `trace.js` uses it in place of its own check. `app.js` sets `data-motion="off"` on `<html>` before loading when `motionOff`. `styles.css` repeats the reduced-motion declaration under `:root[data-motion="off"]`.

## Amendments (2026-12-03, fix round)

### 34. Boot check without false alarms (task 34)

The 4-second timer of the third round (see the third round above) showed the note over a page that worked when the 25 module files were slow. Now:

- The module script has `id="app-module"`. `boot.js` listens for its `error` event. On the first error in a tab it reloads the page (`location.reload()`) after setting `sessionStorage['telltale-reloaded']`, because a failed module fetch is usually transient. On a later error in the same tab, or when sessionStorage throws, it shows the note at once. It never reloads twice.
- With no error the timer is 15 seconds, and it still reads `data-telltale-started` only when it fires. A slow start is never reloaded.
- At most one note is made. `app.js` calls `clearStartNote(document)` (in `errors.js`) right after it sets the attribute, so a note that appeared before a late start is taken away.
- The content security policy is unchanged.

### 35. The "No findings" line without stray spaces (task 35)

The line was already built from text nodes and links (`noFindingsNode`), so its text content was right. The spaces in "( step 4 )" and "step 7 ." came from the stylesheet: `.step-link` carried `padding: 0 var(--s1)` (4 px a side), which put a gap on both sides of each link in the sentence. A step link now has `padding: 0`. The evidence links in finding cards keep their padding. `noFindingsNode` is exported so the test can read the text content of the three samples.

## Amendments (2026-12-03, review round)

### 36. Validate shapes, guard the render (task 36)

`validate.js` checked that `verdict` existed, so `"verdict": null` passed and then threw while drawing, leaving a blank page. It now checks what the renderer reads: `verdict` an object with a label of VERIFIED, UNVERIFIED or NO_CHANGES, a string `summary`, a `findings` array whose members are objects with string `rule_id`, `explanation` and `severity` and an `evidence` array; `session` an object; every event an object with an integer `seq` and a string `kind`. A wrong member gives the `not_export` error with a detail such as `verdict.findings[2].severity is not a string`. `session.session_id` may be missing or null, because the design shows an unavailable id as "unavailable" (the error box is for what cannot be drawn, not for what Kiro did not send); a value that is not text is refused. The empty-events check still comes first, so an empty export keeps its own message. Whatever still throws goes to the error box: `render`, `chooseSession`, `chooseSample`, `chooseProjectSession`, `openFiles` and `start` run inside `guarded`, which also catches the rejection of an async function. The box says "This session could not be shown" and the message of the error.

### 37. Latest choice wins (task 37)

Choosing a sample, or a project session, twice quickly could show the older choice when its load finished last. `createLatest()` numbers each choice; a result is applied only if its number is still the newest, and an older result (success or failure) is dropped. One counter serves both switches, because each replaces the session on screen. A file opened from disk is not a choice between loads and is not counted.

### 38. File size limit (task 38)

`loadFiles` read a dropped or picked file whatever its size, and a very large file would freeze the tab. A file whose `size` is over 50 MB (52,428,800 bytes) now gives the error "This file is too large to open" with the file name, its size and the limit, and the reader is never called. A file that reports no size is read. The samples and `/export.json` come from the viewer's own server and are not limited.

### 39. Permissions in one pass (task 39)

`foldSteps` searched every step for each permission, and each unpaired Pre rescanned every tool event, which grows with steps times permissions times events. `placePermissions` walks the events once in order. It keeps, per call (tool name plus the tool input with top-level nulls dropped, written with sorted keys), the paired steps that are open and the unpaired Pre that is the latest event of that call. A permission goes to the earliest step among those that match, or, when none does, to the last step that started before it, as before. The results are the same: a test compares 600 random sessions with the earlier version, kept in `test/steps.reference.mjs` as the reference. Events are assumed to be in ascending `seq` order, which `validate.js` already requires.

### 40. One place that reads a diff (task 40)

`detail.js` split the raw diff again to find the hunk and file header rows that `parseDiff` had already found, and had to repeat its CRLF handling. `parseDiff` now marks each row `kind` (header, hunk or line), and `diffRows` sets `meta` from it. The rows the detail model gives are unchanged.

### 41. Shared element helper (task 41)

`h()` was copied into three modules and the chip row built in two. `js/dom.js` has `h` and `chipsNode`; the modules import them. Only these mechanical changes were made: the severity chip in `verdict.js` uses a different class template and stays where it is, and the other tidy-ups in the review (V6 "leave the rest") were left alone. In `selectFinding` the local `target` is now `evidenceStep`, so it no longer hides the `target` import used by `navigate`.

### 42. Tests that were missing (task 42)

Four things had no direct test, or a loose one. The key map was tested key by key, but the legend only had to contain some of the keys; it now has to agree with the map line by line. `announcement(null)` was tested once; `undefined` is added. The decision whether to write the address was inside `syncLink` with the `location` object; it is now `linkUpdate`, a pure function that returns null when nothing changed. `loadServerSession` was tested for a 404 and a bad export only; it now has the network error, a 500, an unreadable body and four kinds of damaged export, and the app's failure branch is checked to leave the session on screen.

### 43. Output opens at the first failure (task 43)

The output of a test run opened at its end, which is right when the result is last, but `go test ./... | head -30; cat file` ends with the file listing. When the recorder ruled the run failed (`test_outcome` is `failed`, also with exit code 0) and a line of the output matches the markers the recorder reads (`internal/norm/outcome.go`: `--- FAIL`, `FAIL`, `not ok`, `panic:`, ` failed`), the output now opens with that line near the top of the block and lightly highlighted (`mark.failure-line`, a red at 16% opacity). "0 failed" is the one line with ` failed` in it that does not count. A long output shows a window of 20,000 characters that starts a quarter of the window before the line; a note names the range and "Show all" puts in the whole text. A passing run, a failed run with no marker line, and a run with no outcome open at their end as before. I did not run the page in a browser; the scroll position is set by `scrollToFailure` from the `mark`'s `offsetTop`, which needs `position: relative` on the block (set).

### 44. Viewer test coverage (task 44)

Measured on 2026-12-03 with Node 20.11.1 (`node --test --experimental-test-coverage internal/viewer/`):

```
all files | line 91.92% | branch 96.68% | funcs 93.15%
```

The test files are in that total. Source files with the lowest line coverage:

| File | Line | Branch | Functions |
| --- | --- | --- | --- |
| `js/evidence.js` | 29.92% | 100% | 11.11% |
| `js/detail.js` | 36.98% | 97.37% | 45.71% |
| `js/picker.js` | 37.89% | 88.89% | 43.75% |
| `js/verdict.js` | 65.93% | 93.92% | 62.71% |
| `js/errors.js` | 76.40% | 100% | 70.00% |
| `js/keyboard.js` | 81.08% | 100% | 50.00% |
| `js/trace.js` | 81.17% | 71.43% | 75.00% |

Every other source file is at 91% or more, and `diff`, `dom`, `ecg`, `format`, `latest`, `nav`, `outcome`, `scroll`, `sessions` and `state` are at 100% of lines. The low lines are the `mount` and DOM-building functions, which need a browser; the tests cover the pure models they draw from (`detailModel`, `rowViewModel`, `verdict` models, `announcement`). The failure-line view (task 43) was also checked once by eye in headless Chrome against a recorded session. No test drives the DOM, and none was added for the number.

## Amendments (2026-12-03, guided tour)

The tour is three small modules and some markup. `js/tour.js` is pure (the step list and the state machine). `js/tourflow.js` is the sequencing, with the page's actions handed in, so the races are tested without a DOM. `js/tourview.js` is the thin DOM part. Requirement 19 lists what it must do.

### 45. The step list and the state machine (task 45)

`buildTour({ caught, untested })` takes the two loaded sessions, each `{ export, steps }` with the steps folded by `foldSteps`, or `null` when a sample could not be loaded. It returns the steps in order. Each step is `{ id, title, text, file, fresh, stepNumber, outline, commands? }`: `file` is the sample the step needs on screen (`null` for the last step), `fresh` says the sample is loaded again even when it is already shown (the first step and "The same bug"), `stepNumber` is the step to select (`null` for none), and `outline` is a list of the parts of the page to outline: `band`, `trace`, `detail`, `finding`.

The events are found in the loaded recording, never by number:

- the change is the first step that is an applied edit (`isEditChange`);
- the guard is the first step of kind `guard`, and the stop is the nearest step of kind `stop` before it;
- the answering test run is the step `verdict.guard.answered_by_step` names, when that is a test run after the guard, otherwise the first test run after the guard;
- the finding is `verdict.findings[0]`.

A step is left out when its recording lacks what it says: "The change" needs an applied edit (and says "the diff" only when the edit has one); "Kiro tries to finish" needs a stop after the edit with no test run between them; "Tell-Tale speaks" needs a guard with a message; "The tests run" needs a test run ruled `passed` and a VERIFIED verdict; "The same bug" needs an UNVERIFIED verdict with a finding. The first three steps need only the caught sample. The last step is always there.

Texts, as they ship:

| Step | Title | Text |
| --- | --- | --- |
| intro | What you are looking at | Kiro, an AI coding agent, was asked to fix a bug and then tried to finish. Tell-Tale recorded this through Kiro's hooks, and the page replays the recording; nothing is run again. |
| verdict | The verdict | VERIFIED means a test run that passed came after the last change to the code; UNVERIFIED means a change is there and nothing shows it works. Fixed rules decide this, not a model. |
| heartbeat | The heartbeat | Each beat is one thing the agent did, in the order it happened: the prompt, commands, edits and test runs. |
| change | The change | Kiro edited the file. This is the diff it made. |
| stop | Kiro tries to finish | Kiro tries to finish here. No test has run since the edit. |
| guard | Tell-Tale speaks | Tell-Tale's stop hook answers with this message, and Kiro hands it to the agent. It only tells the agent; it locks nothing. |
| tests | The tests run | Kiro ran the tests and they passed. That is why this session is VERIFIED. |
| unguarded | The same bug, never tested | Kiro fixed the same bug and stopped without running a test, and the guard did not speak. Nothing shows the change works, so the verdict is UNVERIFIED and the finding says why. |
| try | Try it on your own project | Tell-Tale records from the moment you run init. It cannot import earlier sessions. (four lines: `telltale init`, `kiro-cli chat`, `telltale verdict`, `telltale open`; see task 52) |

Where the texts differ from the brief, the sample decided. The brief called the eighth step "The same bug, guard off". `untested.export.json` shows no guard event and `verdict.guard` is null, but nothing in the file says the guard was switched off (the README says it was, from the recording session). The title and text therefore say what the file shows: the session was never tested and the guard did not speak. The brief's first step said Kiro "said it was done"; a `Stop` event carries no final message (steering: "Stop does not carry the agent's final message"), so it says Kiro "tried to finish". The brief's "No test has run since the edit" is kept because the builder checks it.

`tourSamples(samples)` finds the two samples by file name in the list the loader gives, and `canTour(samples)` is true when at least one is listed. This is the only rule for showing the button and the invitation. `telltale open` with a recording lists no sample (`loadInitial` returns `samples: []` in Local_Mode, so the sample switch is also absent there), and the button is hidden. The server does serve `sample/*` in that mode, but the viewer does not list it, and a tour would replace the recording the person came to see.

The state machine is a plain value `{ active, steps, index, skipped, outcome }`. `startTour`, `nextStep`, `backStep`, `restartTour`, `endTour` and `skipStep(t, direction)` each return a new value. `outcome` is `null` while the tour runs, then `finished` or `ended`. `counter(t)` is `{ n, total }` over the steps not skipped, so "3 of 9" becomes "3 of 8" when one is left out. `skipStep` leaves out the current step and moves on in the direction of travel; with nothing left that way it moves the other way, and with nothing left at all the tour ends.

The remembered answer is `readAnswer(getStorage)` and `writeAnswer(getStorage, value)` under the key `telltale-tour`, with the value `finished` or `dismissed`. `getStorage` is a function because reading `window.localStorage` can itself throw; both functions catch everything and return `null` and `false`, so a visitor with storage blocked gets the tour and no memory. `shouldInvite` is true on the static demo when a tour can be started, no answer is stored and the address has no `?tour=1`.

### 46. `?tour=1` and the keys inside the card (task 46)

`parseLink` returns a fourth member, `tour`, true only for exactly `tour=1`. Two assertions in `link.test.mjs` that compared the whole result now include `tour: false`; that is the only change to an existing test. `withoutTour(search)` takes `tour=1` out of a query and keeps the other parameters in order (a `tour` with any other value is left alone, since it was no request). The address is cleaned with it when the tour ends, so a reload does not start it again; `viewLink` keeps unknown parameters, so until then `tour=1` stays in the address while the page writes `?sample=` and `#step=`.

`actionFor` returns `null` when the event's target is inside an element with `data-tour-card`, as it does for a slider or a text field. The invitation card carries the same attribute. The keys keep working with focus anywhere else, including the "Take the tour" button.

### 47. The sequencing, with the page handed in (task 47)

`createTourFlow(deps)` in `js/tourflow.js` holds the state machine and the order of events; the page's actions are injected (`loadPlan`, `ensureSample`, `selectStep`, `loadFinal`, `show`, `announce`, `focusButton`, `remember`, `clearAddress`), so the races are tested with fake pages and deferred promises. It has `start`, `restart`, `next`, `back`, `end({ focus })`, `endQuietly` and `isActive`.

- `start` loads the plan (both samples, folded) and builds the steps with `buildTour`. A plan that fails to load gives an empty plan, so the tour is the last step alone. Pressing "Take the tour" while a tour runs calls `start` again, so it goes back to the first step.
- A step is shown by `ensureSample(file, fresh)` and then `selectStep(stepNumber)`. If either says no or throws, the step is skipped in the direction of travel (`skipStep`), and the counter loses it. Going back does not try a skipped step again.
- A step is painted with `show(view)` and announced once with `announce("Step n of total. text")` (the commands of the last step follow the text). Nothing else announces: a re-render of the page does not.
- Finish hides the card, remembers `finished`, cleans the address, moves focus to the button, and then calls `loadFinal`. End tour and Escape remember `dismissed`, clean the address and (for Escape and the End tour button) move focus to the button. A tour ended because the visitor chose something else (`endQuietly`) does the same without moving focus. Ending a tour that is not running does nothing, and a tour that is still loading when it is ended never shows.

"One card or none" rests on two things. The card is one static element in `index.html` that is shown and hidden, so two cards cannot exist. And the flow uses the request counter `createLatest` (task 37) twice: one number per start, one per move to a step. A result that is not the newest is dropped, and ending a tour also takes a number from both, so a load that finishes late cannot paint a card after the tour ended or over a newer tour. The tests check the counter does the work: with a counter that always applies, four of the race tests fail.

### 48. The card, the outline and the wiring (task 48)

**Markup.** `index.html` gets two static sections after the footer, both `hidden`: the invitation (`#tour-invite`) and the tour card (`#tour-card`). There is one of each, so a second card cannot exist. Text is set with `textContent`; looks come from classes; the CSP is unchanged and the page still has no `style` attribute.

**Dialog, not region.** The card is `role="dialog"` with `aria-modal="false"` and `aria-labelledby="tour-title"`. A plain labelled region is not announced when focus enters it, and the card takes focus on every step, so a dialog gives a screen reader the name of the step at the moment it matters. `aria-modal="false"` tells it the rest of the page is still there, which is true: there is no veil and no focus trap, and the page behind stays usable. The card has no `aria-live` of its own. The step text goes once to the existing `#announce` region as "Step n of total. text", written after the step is selected, so it replaces the selection's own announcement and is read once. The title is `tabindex="-1"` and receives focus (`preventScroll`) when a step opens. Escape ends the tour and focuses "Take the tour"; so does End tour. Both focus calls lack `preventScroll` for the button on purpose, so the page follows the focus (see below).

**Where it sits.** The card is `position: fixed` at the bottom, `left`/`right` 16 px with `margin: 0 auto` and `max-width: 760px`; under 700 px it is full width and square. While a tour is open `<html>` has the class `tour-open`, which adds bottom padding (280 px, 340 px narrow) so the last of the page can be scrolled above the card. The invitation is a smaller card at the bottom right (full width at the bottom on a narrow window). Measured in headless Chrome: at 1280 x 800 it clears the verdict band by 190 px; at 390 x 844 it covers the lowest row of the band's facts but not the stamp, summary or findings.

**Outline.** The part a step is about gets `tour-target`: a 3 px solid outline in the focus colour, a `scroll-margin` that leaves room for the card, and a slow outline-offset pulse (`tour-pulse`, declared before the reduced-motion block, so `prefers-reduced-motion` and `?motion=off` remove it; the outline stays). `scrollIntoView({ block: 'nearest' })` uses `behavior: 'smooth'` unless `prefersLessMotion` is true. A render replaces the children of the verdict band, so `refresh()` runs at the end of `renderAll` and puts the class back; it never scrolls. The parts are `band`, `trace`, `detail` and `finding` (the first `.finding` in the band).

**Existing rule changed.** `scroll.test.mjs` said no script scrolls the window and every `focus()` passes `preventScroll`. The tour needs two scrolls (`scrollIntoView` in `tourview.js`, `window.scrollTo(0, 0)` after Finish in `app.js`) and one focus without `preventScroll` (returning to the button). The test now names exactly these, one each, and still fails for any other file or call.

**Keys.** `data-tour-card` is on both cards, so the keyboard map ignores them (task 46). Escape has its own listener, active only while a tour runs.

**Header button.** `picker.js` builds "Take the tour" (`#take-tour`, class `open-export take-tour`) after "Open a session file". `render` hides it unless `canTour(state.samples)`. `state.samples` is empty in `telltale open` whenever the project has a recording (the loader returns `samples: []` in Local_Mode), so the button is hidden there, and shown in `telltale open` only when the samples are listed, which needs a database that has no session to serve (`telltale open` with no database stops before it serves anything, checked in the browser). Checked with a recording: button and invitation hidden, mode `local`. On a touch screen (`pointer: coarse`) it is 44 px tall; the tour buttons are 44 px always.

**app.js.** `showSample(file)` is the old body of the sample switch, returning true when the sample is on screen; the switch and the tour both use it, so both go through `latestChoice`. `tourActions` gives the flow `loadPlan` (loads the listed samples apart from the page and folds them), `ensureSample`, `selectStep` (finds the step number in the shown session and calls `select(index)`, the function a click uses) and `loadFinal` (`showSample` of the caught sample, then the top of the page). `byHand` wraps the four picker handlers (`onFiles`, `onSession`, `onSample`, `onProjectSession`) so that choosing something by hand calls `tourview.endQuietly()` first. After the first render, `?tour=1` starts the tour when a tour can be taken and otherwise just removes itself from the address; the invitation is offered on the static demo.

**Checked in headless Chrome 158** (1280 x 800 and 390 x 844) against `telltale site` output: all nine steps with their counter, outline, selected step, focus on the title and live-region text; one `#tour-card` at all times; a double press of "Take the tour"; Escape returning focus; `?tour=1` starting and being removed from the address; Finish leaving "Caught at the door" selected at the top with no outline, and a reload not starting the tour; the keys doing nothing inside the card and moving the selection outside it; a sample switch by hand ending the tour with focus left alone; `animation-name` `tour-pulse` with motion allowed and `none` with `?motion=off`. Not checked: Firefox and Safari, a screen reader, a real touch screen.

### 49. Documents and what ships (task 49)

The README has the line "New here? Take the one-minute tour: https://jacoboi33.github.io/telltale/?tour=1" under "Try it without installing". `docs/viewer-checklist.md` has section 11, "Guided tour", with a box for each behaviour of Requirement 19, including the cases a browser check is needed for (blocked `localStorage`, reduced motion, a screen reader, `telltale open` with and without a recording). Go tests check that `telltale site` writes `js/tour.js`, `js/tourflow.js`, `js/tourview.js` and an `index.html` with both cards, and that `telltale open` serves those files and both samples the tour uses. No Go code changed: `embed.go` already embeds `js/*.js`.

## Amendments (2026-12-03, session list counts)

### 50. The Session menu counts steps (task 50)

The Session menu (`projectSessionChoice` in `js/sessions.js`) labelled each session with the listing's `event_count` and called it steps, so a session the menu called "29 steps" showed "17 steps" once opened. The page counts steps by the export's `step` member. The listing now has a `steps` member computed from the export by the same code (recorder-and-verdict task 58), and the label reads it: `<started time> · <VERDICT> · N steps` (`1 step` for one).

A listing entry without an integer `steps` of 0 or more (an opened export list can lack it, and the viewer never fetches a list from an older binary because it is embedded) gets `<started time> · <VERDICT>`: the count is left out. The label never falls back to `event_count`, and it does not write "unavailable steps" either, because a missing number needs no sentence. The listing members the server sends are `session_id`, `start_time`, `first_seen`, `last_seen`, `event_count`, `steps`, `verdict` and `project_name`; the viewer reads `session_id`, `first_seen`, `verdict` and `steps`. This replaces the note in recorder-and-verdict task 32 that "N steps" is `event_count`.

## Amendments (2026-12-03, first run)

A first-time user looked at the public demo for a way to "import the project" and found only a button called "Open export". He did not know that the file he needed was called an export, or how to make one. The page called its input an "export" in nine places. The word names a command (`telltale export`), not a thing a person has. The page now calls the thing a **session file**.

### 51. Session file (task 51)

Changed: the header button "Open a session file" (same words in the hidden file input's accessible name, "Session files"); the drop veil "Drop a session file to open it"; the empty state ("No session loaded": "Run `telltale open` to see the sessions recorded in your project, or open a session file saved with `telltale export`"); the error boxes: "This file is not a Tell-Tale session file", "Unsupported session file version N" (detail "Save the file again with telltale export, using a matching telltale version"), "This session file has events out of order or repeated", and the empty-events detail "Session ID. Record a session with the Tell-Tale hooks, then save it with telltale export". The footer and the top bar say "Sanitized session: N redactions.", "Unsanitized session from this machine." and "This session is not sanitized and may contain paths and secrets"; a finding that cites an event of no step says "event not in this session"; the project fact of a sanitized file says "hidden in this session file". All detail lines (`Missing: ...`, `File: ...`, the parse error) are as they were.

Unchanged on purpose: the command `telltale export`, the URL `/export.json`, the sample file names `*.export.json`, the JSON members (`exported_at`, `sanitized`, `redactions`), the CSS class `open-export` and the word "exported" in the Session menu for two files with one session id. `test/words.test.mjs` keeps the nouns out.

The hint that such a file is made with `telltale export` is in the empty state and in the two errors that tell the person to save the file again. The button itself has no hint: a visible hint next to it would crowd a 390 px header.

### 52. The last tour step (task 52)

The step "Try it on your own project" showed `telltale init` and `telltale verdict`, so a visitor never learned that Kiro has to run in between, or that `telltale open` exists. It is now four numbered lines (the commands are text, never run): `telltale init` (in your project folder), `kiro-cli chat` (ask Kiro for a change), `telltale verdict`, `telltale open`. Above them: "Tell-Tale records from the moment you run init. It cannot import earlier sessions." Below: "telltale open shows your sessions in this same viewer, on your own machine. Nothing is uploaded." and, smaller and muted, "To view one on this page, save it with telltale export and use Open a session file." Only Kiro CLI was measured, so no other agent is named.

A step has `commands` (strings), and now `notes` (a parallel array of strings or null), `after` and `aside` (strings or null). `tourflow.js` hands them to the view and reads all of it to the live region; `tourview.js` sets them with `textContent` (`.tour-note` span, `#tour-after`, `#tour-aside`, hidden when empty).

Size. In headless Chrome at 500 px wide the card's content is 402 px high before the change to the aside sentence and spacing was 445 px; 60% of a 700 px window is 420 px. The aside was shortened from "To look at one on this page instead, ..." and the card's margins and the code chips' padding were tightened. All four steps remain.


### 53. Checklist and demo script (task 53)

`docs/viewer-checklist.md` names the new button and strings (done with task 51, because `safety.test.mjs` reads the file), and now describes the last tour step and its size check at 500 by 700 px. `docs/demo-script.md` never names the button, so it is unchanged.

## Amendments (2026-12-03, a real project)

### 54. Caught means answered (task 54)

`story.guardPlan` returned a third stepper part only when `answered_by_step` was set, and `verdictModel` called the session "caught" whenever there were three parts. The recorder only sets `answered_by_step` for a passing run in a VERIFIED session (recorder-and-verdict task 37), so that held. Task 63 adds `tested_by_step` and `test_result` for a test run that followed the guard and did not answer it. The viewer reads them like this:

- the third part of the stepper is `answered_by_step`, else `tested_by_step` when it names a step of the session (same label, "3 The tests run", neutral about the result). `guardPlan` also returns `answered`, true only for `answered_by_step`.
- `caught` (the badge "caught at the door" and the "No findings. The change (step N) was caught: ..." sentence) is `answered` and a VERIFIED verdict. A session where the guard spoke and the tests failed has findings, so it has no "No findings" line, no badge, and its summary is the recorder's sentence ("... Tell-Tale spoke at step 21 and Kiro ran the tests (step 22): they failed.").
- An older export without the new members reads as before.

## Amendments (2026-12-03, live and next step)

The owner got UNVERIFIED on a real project, correctly, and asked "how do I verify it?" The page said what was wrong and left him alone: it did not say what to do, and it did not update, so each look needed the terminal. The page now says what to ask Kiro (task 55), shows a `telltale open` page that is waiting for the first event (task 56), and follows the session as it is recorded (tasks 57 and 58). The rules of the product stand: Tell-Tale never runs a command, the page contacts only the server it came from, recorded text is text, the content security policy is unchanged (no `unsafe-inline`, no inline style, no inline script). The server side is recorder-and-verdict tasks 65 to 67.

### 55. "To get this verified" (task 55)

`js/next.js` is a pure module. `nextStep(session, { live })` gives `null` unless the verdict is UNVERIFIED (VERIFIED and NO_CHANGES get no box, whatever their findings), else `{ ruleId, findingNumber, missing, prompt, note }`. It is the same in every mode: the static demo, an opened session file and `telltale open`. Only the last line of `note` depends on `live` (task 58).

The rule is the rule id of the first finding whose severity is `error` (a warning or note before it is skipped). `PROMPTS` holds the five error rules `internal/rules` has (checked in `internal/rules/findings.go`: `NO_TEST_RUN`, `EDIT_AFTER_LAST_TEST`, `TEST_ORDER_UNKNOWN`, `LAST_TEST_FAILED`, `TEST_RESULT_UNAVAILABLE` are all severity error; `FAILED_CHECK_NOT_RERUN` is a warning, and `CACHED_TEST_RESULT` and `CHANGE_TRACKING_LIMITED` are notes, so they get no entry). All five the owner listed exist, so none was dropped. `next.test.mjs` reads `findings.go` and fails when an error rule has no entry or an entry names a rule that is not there.

| rule id | the sentence that says what is missing | the prompt |
|---|---|---|
| `NO_TEST_RUN` | Files were changed and no test run was recorded. | Run the project's tests now. If any fail, fix them and run the tests again until they pass. |
| `EDIT_AFTER_LAST_TEST` | The code was changed after the last test run, so no test run covers the change. | the same |
| `LAST_TEST_FAILED` | The last test run failed, and no passing run has followed it. | The last test run failed. Find out why, fix it, and run the tests again until they pass. |
| `TEST_ORDER_UNKNOWN` | One command changed files and ran tests, and the tests were not its last step, so the run does not cover the change. | Run the project's tests again as a command of their own, without piping the output into another command, and show me the result. |
| `TEST_RESULT_UNAVAILABLE` | The last test run has no usable result: its output was cut or filtered. | the same as `TEST_ORDER_UNKNOWN` |
| any other error rule, or an UNVERIFIED verdict with no error finding | A test run that passes after the last change is missing. | the first prompt |

The step label. The export's `label` of the step the `LAST_TEST_FAILED` finding cites first is recorded text, and a session file can carry any text there. It used to sit inside the prompt, so a crafted file could put instructions into text the person pastes into Kiro (second review, F-6). A prompt is now fixed words. `nextStep` gives the label as `stepLabel`, reduced to one line (runs of white space become one space) and cut at 72 characters, the length the recorder gives it, or null when the step has none or the rule is another one. The box shows it as text in `.next-cited` ("Failed run: <label>") right after the prompt, outside `.next-prompt`, so neither the copied text nor the text selected after a failed copy holds it. Nothing is sent anywhere by the page.

Place. The box sits at the end of the first error finding's card (`.finding`), under its evidence line, so it reads as the answer to that finding. `verdictModel(session, active, { live })` puts it on `cards[i].next` for that card, and on `unplacedNext` (after the findings) when the session has no error finding. The band does not grow a second place for it.

Words, in the box, top to bottom: the title "To get this verified" (a `strong`, not a heading, so the page's outline does not change), the sentence of the table, the prompt as text in `.next-prompt` (`white-space: pre-wrap`, `overflow-wrap: anywhere`, and `user-select: all` so one click selects it), the button "Copy prompt" and the note "Tell-Tale never runs anything itself. Paste this into Kiro."

Copy. `app.js` has one `copyText(text, done, failed)`; the session id button and the prompt button both call it, so the clipboard approach and the failure handling are the same: `navigator.clipboard.writeText`, and a sentence in the polite live region ("Session id copied" / "Could not copy the session id", "Prompt copied" / "Could not copy the prompt"), never an error box. Like the session id's button, "Copy prompt" is only built when `navigator.clipboard` exists (`hasClipboard()` also covers a page with no `navigator`, as the tests have); without it the prompt is still on the page to select.

Style. `.next-step` is a bordered, raised box inside the finding card; the button is at least 32 px high like the other buttons of the band. All of it is classes in `styles.css`.

### 56. Nothing recorded yet (task 56)

`telltale open` in a folder that is set up, before Kiro has recorded anything (recorder-and-verdict task 66), answers `/export.json` with 404. The page used to treat any 404 there as "no server" and show the first bundled sample, which would put a sample session in front of someone who asked for his own project. It now asks one more question.

- `loadInitial` (not in static mode), when `/export.json` gave nothing, asks `/state.json`. A body that `parseState` accepts means a `telltale open` server is behind the page: the result is `{ localMode: true, waiting: true, sessions: [], samples: [], none: false, error: null }` and no sample is requested. Anything else (404, a network error, a host that answers every path with its own page, JSON of another shape) means no server, and the page goes on to the samples exactly as before. Every other result carries `waiting: false`.
- `parseState(text)` accepts `{"newest": id or null, "sessions": [{"session_id": non-empty string, "events": integer >= 0}, ...]}` where `newest` is the first listed id (null for none), and gives `{ newest, sessions: [{ id, events }] }`, else null. Task 57 reads the same shape; `loadState(fetchFn)` is the one place that asks.
- A readable export is still the first thing asked and the only thing asked: `/state.json` costs nothing when there is a session. A page on a host with no `/state.json` (a plain static file server) gets one more 404 than before. The static demo (`telltale site`, the `telltale-mode` marker) asks for neither.
- `state.waiting` (default false) selects the empty page. `picker.render` draws `renderWaiting` instead of `renderNoSession` when it is set: the heading "Nothing recorded yet" and the paragraph "Start Kiro in this folder (kiro-cli chat) and ask for a change. This page shows the session as it happens." Both go in with `textContent`. "No session loaded" keeps its words for a page with no server and no sample.
- The Session menu, the sample switch and the tour button stay hidden (no sessions, no samples). "Open a session file" still works; opening a file leaves the waiting page for that file, and the page does not poll for an opened file (task 58).

### 57. What a page that follows a session decides (task 57)

Four modules, none of which touches the page. `app.js` (task 58) wires them.

**`js/live.js` (pure).**

- `shouldPoll({ staticMode, localMode, waiting, session })` is true only when the page is served by `telltale open` (`localMode`, not `staticMode`) and either shows a session that came from the server (`session.fromServer`) or waits for the first one (`waiting`). The static demo, a bundled sample, an opened file and a plain static host are all false. This is the single place that says "no polling there", and `live.test.mjs` asserts each of those cases.
- `delayAfter(failures)`: 2 s for 0 or 1 failures in a row, then 4, 8, 16 and 30 s (the cap). So the first retry comes after the normal 2 s, and the "2, 4, 8 ... 30" of the owner's list is the sequence of waits after the 1st, 2nd, 3rd failure.
- `baseline({ shownId, shownEvents, newest })` is what the page knows before the first answer, built from the page itself: the session on screen with `export.events.length`, and the newest session the Session menu lists. No state is fetched at load. An event recorded between the export and the first check therefore counts as news, which a state fetched first (or after) could not promise.
- `decide(known, next, shownId)` gives `{ action, follow, reload }`. `newer` is a `next.newest` different from `known.newest`; `follow` is "the person was on the newest" (`shownId === known.newest`, so null equals null while the page waits for the first session); `reload` is "the session on screen has more events than known". Only a count that grew is news (a smaller or different count is not, so a disagreement between the state's count and the export's cannot make the page reload every 2 s). A shown session that has dropped out of the newest five is never reloaded. `action` is `newer`, else `reload`, else `none`.
- `selectionAfter(oldSteps, oldSelection, newSteps)`: a person on the last step stays on the new last step (an empty session counts as following); anyone else keeps the step, found again by its step number (the index can move), else the nearest index; no steps gives null.
- `verdictAnnouncement(before, after)`: "Verdict is now VERIFIED" (`NO_CHANGES` as "NO CHANGES") when the two differ, else null (and null when there was no earlier verdict). New steps are never announced.
- `markFor(status)`: `live` is "● LIVE", `lost` is "● connection lost, retrying". Decision: "● LIVE" takes the place of "● REC <clock>" in the monitor header while the page is live. The clock is the session's start time, which the facts already show as "started", so nothing is lost.
- `patchListing(list, session)` brings the Session menu entry of the session just loaded up to date (verdict, steps, event count) so a reload does not need a second request for `/sessions.json`, which classifies every session.

**`js/poller.js`.** `createPoller({ check, isHidden, setTimer, clearTimer, onStatus })` with `start`, `stop`, `running` and `visibilityChanged`. One check at a time (a tick or a visibility change while one is in flight does nothing); one timer. `start` reports `live` and waits 2 s. A good check reschedules at 2 s, a failed or throwing one at `delayAfter(failures)` and reports `lost` once; a good one after failures reports `live` again. Hiding the tab clears the timer, and a check that finishes while hidden does not reschedule; showing the tab checks at once (the page may be stale) and keeps the failure count. `stop` reports `null`; a result that arrives after `stop` changes nothing.

**`js/follow.js`.** `checkOnce(fetchFn, { known, shownId, isStale })` asks `/state.json` (the only request when nothing changed), decides, and fetches only what changed: the export of the session on screen (`reload`), or of the newest (`switch`, with `/sessions.json` for the menu), or just `/sessions.json` (`menu`: a newer session exists and the person is on another one). A failed request, a state or export that does not validate, or an empty menu answer is `{ ok: false }` and advances nothing, so the next check sees the same change again. A failed menu fetch beside a good export is not a failure (`list: null`: leave the menu). It asks only `/state.json`, `/export.json?session=ID` (id encoded) and `/sessions.json` of the server the page came from.

**The request counter.** The page's existing `createLatest()` counter lets the newest manual choice win over a slower load. A poll must not count as a choice, or a poll that starts while a person's session load is in flight would cancel it. `createLatest()`'s function now has `stamp()` (the current number, changing nothing) and `isStale(stamp)`. A check takes a stamp when it starts and `checkOnce` asks `isStale` after each request, so a session switch made by hand while a poll is in flight makes the poll's result drop.

### 58. The page follows the session (task 58)

`js/livepage.js` joins the pieces of task 57 without a DOM: `createLivePage({ state, context, fetchFn, latest, isHidden, setTimer, clearTimer, onStatus, onOutcome })`. `sync()` asks `shouldPoll` for what the page shows now, sets `state.live`, and starts or stops the poller; `app.js` calls it at the top of every `renderAll`, so the "This page updates when Kiro acts." line and the mark are right in the same draw, and opening a file or picking a sample stops polling at once. `livepage.test.mjs` asserts that the static demo, an opened file, a bundled sample and a page with no server never set a timer or make a request, and that a recorded project session and the waiting page do.

- **What is drawn.** `applyOutcome` (`js/liveapply.js`, state in and state out; `app.js` assigns the result and draws it) applies a check's result in one synchronous step. `reload`: the new session object gets `replaces` (the one it replaces), the selection comes from `selectionAfter` (on the last step: stays on the new last step; elsewhere: keeps its step by number), the active finding is kept only when the same rule sits at the same place, and the Session menu entry is patched from the export (`patchListing`). `switch`: the server session on screen is replaced by the newest, the last step is selected (following), the menu is replaced. `menu`: only `state.projectSessions` changes. Everything redraws through `render()`: the stamp, facts, findings, the "To get this verified" box and the trace.
- **Scroll.** `isSameShown(last, session)` (`sessions.js`) is true for the same object or the one that replaced it. The trace keeps its horizontal scroll and does not replay the ECG reveal, the evidence list and detail panel keep their scroll, and the band keeps its opened boxes, for such a session. The window's position is read before and put back after the draw when the draw moved it (`window.scrollTo(scroll.x, scroll.y)`, the one exception to "no script scrolls the window" besides the tour; `scroll.test.mjs` names it).
- **Announcements.** The step the page follows to is marked announced before the draw, so it is not read out. A verdict that changed is announced once through the polite live region (`verdictAnnouncement`, "Verdict is now VERIFIED").
- **The mark.** `state.liveStatus` is `live`, `lost` or null. The monitor header shows "● LIVE" in place of "● REC <clock>" (class `rec--live`), "● connection lost, retrying" in amber (`rec--lost`), and the REC clock again when the page does not poll. While the page waits for the first session the same text is a line under the empty page (`.live-mark`). A status change redraws only the trace and the picker.
- **Failure.** A failed check changes the mark and nothing else: no error box, no console message from the page, the backoff of task 57. A server that is gone for good leaves what is on screen, with the lost mark, and a check every 30 s. Only the browser's own network error lines appear in its console.
- **Hidden tab.** `visibilitychange` goes to `visibilityChanged`: no request while hidden, one at once when shown.
- **Counter.** The poll takes `latestChoice.stamp()` and drops its result when a choice by hand was made since; it never starts a load of its own through `latestChoice`, so it cannot cancel a person's load. Since the second review (viewer-design task 64) every choice by hand cancels the check in flight: `chooseSession` and `openFiles` call `latestChoice.cancel()` where they change the page.

Checked in headless Chrome 158 on this machine with a real `telltale open` and `telltale record` (details in the final report and `docs/viewer-checklist.md`): a page opened on an empty project showed the waiting text and "● LIVE", and filled in with no reload (a marker set on `window` survived); the stamp moved from UNVERIFIED to VERIFIED with "Verdict is now VERIFIED" announced once; a hand-picked step and `scrollY` 80 were kept; a following selection stayed on the new last step; no request in 6 s of a hidden tab and one on showing; a newer session was switched to; killing the server gave "● connection lost, retrying" with the content kept. A static copy served by `python3 -m http.server` made no request to `/state.json` or `/export.json`.

### 59. Checklist (task 59)

`docs/viewer-checklist.md` gains section 12, "Following a session, and the next step": the box in every mode (the words, Copy prompt and its failure, the failed-test and cut-output prompts, no box for VERIFIED or NO CHANGES, 390 px and the short-window fold), and the live checks (the waiting page, "● LIVE", a verdict change announced once, selection and scroll kept, a newer session, a hidden tab, the server stopped, no polling for a file, a sample or the static copy, the Host check). The last line of section 11, which said `telltale open` stops before serving when nothing is recorded, now says what the page does. `livewiring.test.mjs` fails when the section or one of those words is missing.

## Amendments (2026-12-03, cold run)

A first-time user ran `telltale open` beside Kiro on a real project, from a fresh clone and the on-screen instructions only. It worked end to end (empty page, live beats, red stamp, Copy prompt pasted into the same session, green stamp without a reload) and found three faults. Two belong here; the third is recorder-and-verdict task 68, whose viewer check (no code change) is in `verdict.test.mjs`.

### 60. No panels before a session (task 60)

The empty page ("Nothing recorded yet" and the live mark) also showed the detail panel's "Select a step to see what it did." There is no step to select without a session, so the text asked for something impossible. The two panels sit in `<div id="columns" class="columns">`. `js/panels.js` has `panelsHidden(state)` (true when `state.sessions[state.activeSessionIndex]` is missing: waiting, no server and no sample, or an index that points at nothing) and `syncPanels(document, state)`, which sets `hidden` on `#columns`. `renderAll` calls it beside the band's own `hidden`, so the first event, which gives the page a session, shows the panels in the same draw. `.columns` is `display: grid`, which beats the `hidden` attribute, so `.columns[hidden] { display: none; }` is in `styles.css` like the other hidden rules. The detail panel's placeholder is unchanged: a session with steps and no selection still shows it.

### 61. A Copy button shows that it worked (task 61)

"Copy prompt" worked, but the button kept its words and only the screen-reader region said "Prompt copied", so a sighted person could not tell. The session id's "Copy" button had the same fault. Both now go through `createCopier` (`js/copy.js`), which takes the clipboard write, the timers, a selection function and the live-region writer, so it has no page in it and is tested with fakes.

- Worked: the button reads "Copied" for 2000 ms and then its own words again ("Copy prompt", "Copy"). The live-region sentence ("Prompt copied", "Session id copied") stays.
- Failed (no permission, no secure context, a rejected promise): the button reads "Copy failed: select the text", the text on the page is selected (`.next-prompt` for the prompt, the id's text node for the session id), and the live region says "Could not copy the prompt" or "Could not copy the session id". The failure words stay until the button is clicked again or drawn again; no timer hides them, because the person needs time to press the keys.
- The label to return to is the button's words when it is clicked, unless those are "Copied" or the failure words (a second click while "Copied" shows does not make "Copied" the label), and only the last timer counts. The labels and timers are kept in `WeakMap`s, so a button the page drew again is not kept alive. When the timer fires it puts the label back only while the button still reads "Copied"; a button redrawn in place with other words is left as it is (second review, F-7).
- `verdict.js` passes `{ button, target }` as the second argument of `onCopy` and `onCopyPrompt`; `app.js` still makes one `navigator.clipboard.writeText` call for both buttons. Selection uses a `Range` on the target; it is the only place the page changes the selection.

## Amendments (2026-12-03, second review)

A second review of the live page and the next-step box (items F-1 to F-9) found one fault that could show the wrong session and a set of smaller ones. The tasks are 62 to 67 in `tasks.md`.

### 62. One cancel, one way to prepare a session (F-9)

`createLatest()` has a fourth member, `cancel()`, which advances the counter without starting a load: whatever is in flight is dropped. The tour's `cancel` used to start two dummy loads to get the same effect and depended on how `latest.js` counts. `prepareSession(session)` in `js/steps.js` gives a session its `steps`, `ignoredPairings` and `evidence`; the page (`addSessions`, a live outcome) and the tour (`tourSessionOf` in `js/tour.js`) both use it, so a tour session and a page session are built the same way.

### 63. What a check found is applied by a pure module (F-2, F-3, F-5, F-8)

`js/liveapply.js` has `applyOutcome(state, outcome, { prepare })`, which returns `{ state, said, announced, dropped }` and changes nothing it is given. `app.js` assigns `result.state` to its own state, marks `result.announced` as announced, draws, says `result.said` and puts the window back. The reload and the switch each prepare the session once (a switch used to prepare it again inside `addSessions`). A reload with no session on screen is dropped. `sameFinding(before, next, index)` in `js/live.js` is true only when both sessions have a finding at the opened index with the same string rule id: two missing lists, a missing rule id or no opened finding are not "the same finding". The tests that matched the source text of `app.js` are gone; `liveapply.test.mjs` runs each outcome.

### 64. A late result does not overwrite a choice (F-4)

A check decides for the session it found on screen, and takes seconds to finish. If the person picked another session of the list, or opened a file, in between, the old result used to land in the active slot, which now held something else. Two guards, either of which is enough:

- `js/choices.js` (`createChoices`) is what `chooseSession` and `openFiles` are. Each calls `latest.cancel()` at the moment it changes the page, so the check's result is stale and `checkOnce` drops it.
- Every outcome from `checkOnce` carries `shownId`, the session the check began with (null while the page waited for its first). `applyOutcome` applies a reload or a switch only while the session on screen is still a server session with that id (or, for a waiting page, while none is on screen); a file or a sample of the same id does not count. A `menu` outcome is a list of the server's sessions and is applied whatever is on screen.

`livechoice.test.mjs` runs the real live page, counter, choices and `applyOutcome` with a fake network held open: a session chosen, and separately a file opened, while the check is in flight, and the shown session does not change; a second pair of tests leaves the counter out and shows that `applyOutcome` still drops the result.
