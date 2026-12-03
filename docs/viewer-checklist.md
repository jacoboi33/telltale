# Heartbeat viewer: manual browser checklist

Run this before a release of the viewer. The DOM modules have no automated browser test, so this list is the check for them. `node --test internal/viewer/test/*.test.mjs` covers the pure modules and the static safety scan.

Serve the viewer from a static host or `telltale open`. For example, from the repository root: `python3 -m http.server -d internal/viewer 8000`, then open `http://localhost:8000/`. With a static server, `/export.json` answers 404 and the viewer loads the bundled sample.

Mark each box when it passes. Note the browser and date at the end.

## 1. Layout

Check at 1400 px, 1280 px and 390 px wide.

- [ ] At 1400 px, the content is centred and 1240 px wide, the header is one line, and the verdict band is visible without scrolling.
- [ ] At 1400 px, the detail panel stays in view (sticky) while the evidence list scrolls.
- [ ] At 1280 px wide, the page has no horizontal scroll bar and no clipped text.
- [ ] At 1280 px, the stamp, the verdict phrase and the summary are visible without scrolling.
- [ ] At 390 px wide, the page has no horizontal scroll bar and no clipped text.
- [ ] At 390 px, the stamp, the verdict phrase and the summary are visible without scrolling.
- [ ] At 390 px, the evidence list and the detail panel are stacked in one column, and the facts are in two columns of small items.
- [ ] At 390 px, the monitor keeps its height and scrolls sideways inside its own panel, not the page.
- [ ] With a long session (more than 150 steps), the monitor scrolls inside its panel and the page does not.
- [ ] Selecting a slot that is off screen scrolls it into view inside the monitor panel.

## 2. Keyboard

- [ ] Tab reaches every control: Open export, sample switch, session picker (with two or more sessions), Copy, stepper buttons, finding buttons and evidence links, slots, the toolbar buttons, evidence rows, the "Next" buttons in the detail panel, and the "Record details" disclosure. Each shows a focus outline of at least 2 px.
- [ ] The key hint line (the former key legend) lists every key below, and the toolbar button titles show the keys, with Home and End in the First and Last button titles.
- [ ] ArrowRight, ArrowDown and `j` select the next step.
- [ ] ArrowLeft, ArrowUp and `k` select the previous step.
- [ ] Home selects the first step and End selects the last step.
- [ ] `t` selects the next test run and `e` selects the next edit.
- [ ] The First, Previous, Next, Last, Next test run and Next edit toolbar buttons are disabled when no target exists, and the selection stays.
- [ ] With focus inside the "Record details" disclosure or a text input, the keys above do nothing to the selection.
- [ ] With Ctrl, Alt or Cmd held, the keys above do nothing.
- [ ] Each selection change scrolls its row into view (Slots and rows stay in step) and a screen reader announces step number, type and outcome.
- [ ] The Copy button next to the session id copies the full id and announces "Session id copied". It is hidden where the clipboard is not available.

## 3. Motion and reduced motion

- [ ] With the OS setting "reduce motion" off, an UNVERIFIED export shows the slow stamp glow, and the sample (VERIFIED) shows none.
- [ ] On first load of a session the ECG line draws from left to right once. Choosing a step or resizing the window does not draw it again.
- [ ] An UNVERIFIED export ends with a beating tail. The sample ends with a flat tail at rest.
- [ ] A guard step shows a heart on the line and slow ripple rings.
- [ ] With "reduce motion" on, nothing moves, flickers or fades (no glow, no drawing, no beating, no ripple), and the line and tail are still drawn.
- [ ] With "reduce motion" on, the text under the monitor reads "The heart is still beating: the session ended with unproven changes." for UNVERIFIED, or "The heart is at rest." otherwise.

## 4. No colour

Use a greyscale filter, or forced-colors / high-contrast mode.

- [ ] The shapes of the monitor can be told apart: prompt, read, command, command with non-zero exit, passing test run, failing test run, test run with unknown exit, applied edit, cancelled edit, stop, guard and other.
- [ ] The selected slot is marked by more than colour (corner brackets).
- [ ] The three stamp words (VERIFIED, UNVERIFIED, NO CHANGES) differ by text and icon shape.
- [ ] Diff lines are readable: removed lines start with `-`, added lines start with `+`.
- [ ] A finding flag on a slot and a row names the finding number.
- [ ] "unavailable" values are readable and still say "unavailable".

## 5. CSP and network

Open DevTools, Network tab, disable cache, and reload.

- [ ] Requests go only to `/export.json`, `sample/index.json` and files under `sample/`, plus the page's own `index.html`, `styles.css`, `favicon.svg` and `js/*.js`.
- [ ] No request goes to another origin. No font, image or stylesheet is fetched from elsewhere.
- [ ] The Console shows no Content-Security-Policy violation.
- [ ] The Elements panel shows no inline `<script>` body, no `<style>` block and no `style=` attribute.
- [ ] Opening a local file with Open export or by drop adds no network request.

## 6. Loading and error states

Each message appears in the alert region. The page is never blank.

- [ ] No session: with no `/export.json` and `sample/` removed, the page shows "No session loaded", the instructions to run `telltale export` or `telltale open`, and the Open export button.
- [ ] Loading: "Loading session" shows while the load is in progress (throttle the network to see it).
- [ ] Invalid JSON: a file containing `{` shows "This file is not valid JSON" with the file name and the parse error. A previously loaded session stays on screen.
- [ ] Not an export: `{}` shows "This file is not a Tell-Tale export" and names the missing members.
- [ ] Non-numeric `schema_version` (`"1"`) shows "This file is not a Tell-Tale export".
- [ ] Wrong version: `schema_version` 2 shows "Unsupported export version 2", the supported version 1 and "Export again with a matching telltale version".
- [ ] Empty events: shows "This session has no events", the session id and the record-then-export instruction. No monitor is drawn.
- [ ] Out of order: events with seq 2 then 1, or a repeated seq, show "This export has events out of order or repeated". No session is shown.
- [ ] Unsanitized export on localhost: with `sanitized` false, the footer note shows "This export is not sanitized and may contain paths and secrets". Served from another host name, the same notice shows in the bar at the top of the page instead. With `sanitized` true, the footer note shows the redactions count.
- [ ] Ignored pairing: a pairing that names a missing seq shows "1 pairing(s) ignored" in the footer note.
- [ ] Unknown verdict label: shows the received value as the stamp word with "unknown verdict label", and the monitor and list still show.
- [ ] Hostile text: a prompt containing `<img src=x onerror=alert(1)>` shows as literal text and runs nothing.
- [ ] Rows for prompt, start, stop and end steps never show "unavailable".
- [ ] A command step recorded without an exit code shows the chip "exit unavailable". A pre event with no result shows "no result recorded".
- [ ] A hand-edited export with a `guard` event (kind `guard`, `hook_event_name` `TelltaleGuard`, a `message`) shows the heart glyph on its slot, a row with the guard message's first sentence, and the full message as a quotation in the detail panel.

## 7. Story in three clicks (sample)

Load the bundled `median-fix` sample. It is labelled "Sample session", shows VERIFIED, "No findings" and 8 slots. The stepper reads "1 The failing test", "2 The edit", "3 The passing rerun".

- [ ] Click "1 The failing test". Step with seq 5 (the failing test run) is selected and the stepper marks part 1 as current.
- [ ] Click "Next: the edit" in the detail panel, or "2 The edit". Step with seq 10 is selected.
- [ ] Click "Next: the rerun", or "3 The passing rerun". Step with seq 13 is selected.
- [ ] The two step links in the "No findings" line select the failing test run and the passing rerun.

## 8. Session picker and opening files

- [ ] With one session loaded, the session picker is hidden.
- [ ] Open export opens the file dialog. Open two or more export files at once. The picker lists each by session id, verdict label and first seen, oldest first.
- [ ] Two files with the same session id are told apart by export time and file name.
- [ ] Choosing another session replaces the band, monitor, list and detail, and clears the selection.
- [ ] Open one valid and one invalid file together. The valid one loads and the error names the invalid file.
- [ ] Drag a `.json` file over the page: the drop veil covers the page. Dropping anywhere loads it like Open export. Leaving the window hides the veil.
- [ ] Drag selected text over the page: no drop veil shows.
- [ ] When `sample/index.json` lists more than one sample, the sample switch lists them by label and loads the chosen one.

## 9. Browsers

Repeat sections 1, 2, 5 and 7 in each browser. The Console shows no error in any of them.

- [ ] Firefox (current release)
- [ ] Chrome (current release)
- [ ] Safari (current release)

## 10. Opening from `file:`

Browsers differ on loading ES modules from `file:`. Chrome and Safari block it by default, and Firefox treats each directory as its own origin. The supported ways to open the viewer are `telltale open` or any static server. If the page opens from `file:` and works, that is a bonus. If it shows a module-loading error in the Console, that is not a failure of this checklist.

- [ ] Opened over `http://`: works.
- [ ] Opened from `file:`: result noted (works / blocked by the browser).

## Run record

| Date | Browser and version | Tester | Result |
| ---- | ------------------- | ------ | ------ |
|      |                     |        |        |
