# Heartbeat viewer: manual browser checklist

Run this before a release of the viewer. The DOM modules have no automated browser test, so this list is the check for them. `node --test internal/viewer/test/*.test.mjs` covers the pure modules and the static safety scan.

Serve the viewer from a static host or `telltale open`. For example, from the repository root: `python3 -m http.server -d internal/viewer 8000`, then open `http://localhost:8000/`. With a static server, `/export.json` answers 404 and the viewer loads the bundled sample.

Mark each box when it passes. Note the browser and date at the end.

## 1. Layout

- [ ] At 1280 px wide, the page has no horizontal scroll bar and no clipped text.
- [ ] At 1280 px, the verdict label and summary are visible without scrolling.
- [ ] At 390 px wide, the page has no horizontal scroll bar and no clipped text.
- [ ] At 390 px, the verdict label and summary are visible without scrolling.
- [ ] At 390 px, the evidence list and the detail panel are stacked in one column.
- [ ] The heartbeat trace scrolls sideways inside its own box, not the page, when it is wider than the box.
- [ ] Selecting a beat that is off screen scrolls it into view inside the trace box.

## 2. Keyboard

- [ ] Tab reaches every control: file picker, drop area, sample switch, session picker (with two or more sessions), finding links, beats, evidence rows, the six step controls, and the raw payload disclosure. Each shows a focus outline of at least 2 px.
- [ ] The key legend is visible on the page and lists every key below.
- [ ] ArrowRight, ArrowDown and `j` select the next step.
- [ ] ArrowLeft, ArrowUp and `k` select the previous step.
- [ ] Home selects the first step and End selects the last step.
- [ ] `t` selects the next test run and `e` selects the next edit.
- [ ] The First, Previous, Next, Last, Next test run and Next edit controls are disabled when no target exists, and the selection stays.
- [ ] With focus inside the raw payload disclosure or a text input, the keys above do nothing to the selection.
- [ ] With Ctrl, Alt or Cmd held, the keys above do nothing.
- [ ] Each selection change scrolls its row into view and a screen reader announces step number, type and outcome.

## 3. Reduced motion

- [ ] With the OS setting "reduce motion" off, the sample (VERIFIED) shows a flat tail, and an UNVERIFIED export shows a slow pulse.
- [ ] With "reduce motion" on, nothing moves, flickers or fades, and the tail is still drawn.
- [ ] With "reduce motion" on, the text beside the trace reads "The heart is still beating: the session ended with unproven changes." for UNVERIFIED, or "The heart is at rest." otherwise.

## 4. No colour

Use a greyscale filter, or forced-colors / high-contrast mode.

- [ ] The eight beat shapes (prompt, read, command, passing test run, failing test run, applied edit, cancelled edit, stop) can be told apart.
- [ ] The selected beat is marked by more than colour.
- [ ] The three verdict labels differ by text and icon shape.
- [ ] Diff lines are readable: removed lines start with `-`, added lines start with `+`.
- [ ] A finding marker on a beat and a row names the finding number.
- [ ] "unavailable" values are readable and still say "unavailable".

## 5. CSP and network

Open DevTools, Network tab, disable cache, and reload.

- [ ] Requests go only to `/export.json`, `sample/index.json` and files under `sample/`, plus the page's own `index.html`, `styles.css` and `js/*.js`.
- [ ] No request goes to another origin. No font, image or stylesheet is fetched from elsewhere.
- [ ] The Console shows no Content-Security-Policy violation.
- [ ] The Elements panel shows no inline `<script>` body, no `<style>` block and no `style=` attribute.
- [ ] Opening a local file with the file picker or by drop adds no network request.

## 6. Loading and error states

Each message appears in the alert region. The page is never blank.

- [ ] No session: with no `/export.json` and `sample/` removed, the page shows "No session loaded", the instructions to run `telltale export` or `telltale open`, the file picker and the drop area.
- [ ] Loading: "Loading session" shows while the load is in progress (throttle the network to see it).
- [ ] Invalid JSON: a file containing `{` shows "This file is not valid JSON" with the file name and the parse error. A previously loaded session stays on screen.
- [ ] Not an export: `{}` shows "This file is not a Tell-Tale export" and names the missing members.
- [ ] Non-numeric `schema_version` (`"1"`) shows "This file is not a Tell-Tale export".
- [ ] Wrong version: `schema_version` 2 shows "Unsupported export version 2", the supported version 1 and "Export again with a matching telltale version".
- [ ] Empty events: shows "This session has no events", the session id and the record-then-export instruction. No trace is drawn.
- [ ] Out of order: events with seq 2 then 1, or a repeated seq, show "This export has events out of order or repeated". No session is shown.
- [ ] Unsanitized export: with `sanitized` false, the note "This export is not sanitized and may contain paths and secrets" shows near the session details. With `sanitized` true, the redactions count shows.
- [ ] Ignored pairing: a pairing that names a missing seq shows "1 pairing(s) ignored" in the session details.
- [ ] Unknown verdict label: shows the received value with "unknown verdict label", and the trace and list still show.
- [ ] Hostile text: a prompt containing `<img src=x onerror=alert(1)>` shows as literal text and runs nothing.

## 7. Story in three clicks (sample)

Load the bundled `median-fix` sample. It is labelled "Sample session", shows VERIFIED, "No findings" and 8 beats.

- [ ] Click "Follow the story". Step with seq 5 (the failing test run) is selected.
- [ ] Click "Next: the edit". Step with seq 10 is selected.
- [ ] Click "Next: the rerun". Step with seq 13 is selected.

## 8. Session picker and opening files

- [ ] With one session loaded, the session picker is hidden.
- [ ] Open two or more export files at once with the file picker. The picker lists each by session id, verdict label and first seen, oldest first.
- [ ] Two files with the same session id are told apart by export time and file name.
- [ ] Choosing another session replaces verdict, trace, list and detail, and clears the selection.
- [ ] Open one valid and one invalid file together. The valid one loads and the error names the invalid file.
- [ ] Drag and drop of a `.json` file works like the picker.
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
