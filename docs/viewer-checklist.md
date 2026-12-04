# Heartbeat viewer: manual browser checklist

Run this before a release of the viewer. The DOM modules have no automated browser test, so this list is the check for them. `node --test internal/viewer/test/*.test.mjs` covers the pure modules and the static safety scan.

Serve the viewer from a static host or `telltale open`. The hand-written fixtures in `internal/viewer/test/fixtures/` (`change-by-command`, `masked-failure`, `tracking-limited`, `sanitized`) cover the recorder members `test_outcome`, `changed_files` and `counts_as_change`; open them with Open export. For example, from the repository root: `python3 -m http.server -d internal/viewer 8000`, then open `http://localhost:8000/`. With a static server, `/export.json` answers 404 and the viewer loads the bundled sample.

Mark each box when it passes. Note the browser and date at the end.

## 1. Layout

Check at 1400 px, 1280 px and 390 px wide.

- [ ] At 1400 px, the content is centred and 1320 px wide, the header is one line, and the verdict band is visible without scrolling.
- [ ] At 1400 px, the detail panel stays in view (sticky) while the evidence list scrolls.
- [ ] At 1280 px wide, the page has no horizontal scroll bar and no clipped text.
- [ ] At 1280 px, the stamp, the verdict phrase and the summary are visible without scrolling.
- [ ] At 390 px wide, the page has no horizontal scroll bar and no clipped text.
- [ ] At 390 px, the stamp, the verdict phrase and the summary are visible without scrolling.
- [ ] At 390 px, the evidence list and the detail panel are stacked in one column, and the facts are in two columns of small items.
- [ ] At 390 px, the monitor keeps its height and scrolls sideways inside its own panel, not the page.
- [ ] At 1400 px with a short session (the sample, 8 steps), the strip is exactly as wide as the monitor panel: no scrollbar, slots wider than 84 px (at most 132 px), and the tail fills the rest.
- [ ] With a long session, the strip scrolls. Its scrollbar is dark and thin and sits below the tick labels and the "still beating" or "at rest" label; it covers none of them.
- [ ] No scrollbar on the page is white: the page, the monitor strip, the terminal output, the diff and the detail panel.
- [ ] The kind tags under the ticks (PROMPT, START, TEST ...) read at 11 px, letter-spaced and muted; the step numbers are 13 px.
- [ ] Resizing the window redraws the line to the new width without drawing it again from the left.
- [ ] With a long session (more than 150 steps), the monitor scrolls inside its panel and the page does not.
- [ ] Selecting a slot that is off screen scrolls it into view inside the monitor panel.

## 2. Keyboard

- [ ] Tab reaches every control: Open a session file, sample switch, session picker (with two or more sessions), Copy, stepper buttons, finding buttons and evidence links, slots, the toolbar buttons, evidence rows, the "Next" buttons in the detail panel, and the "Record details" disclosure. Each shows a focus outline of at least 2 px.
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

- [ ] With the OS setting "reduce motion" off, an UNVERIFIED session shows the slow stamp glow, and the sample (VERIFIED) shows none.
- [ ] On first load of a session the ECG line draws from left to right once. Choosing a step or resizing the window does not draw it again.
- [ ] An UNVERIFIED session ends with a beating tail. The sample ends with a flat tail at rest.
- [ ] A guard step shows a heart on the line and slow ripple rings.
- [ ] With "reduce motion" on, nothing moves, flickers or fades (no glow, no drawing, no beating, no ripple), and the line and tail are still drawn.
- [ ] With "reduce motion" on, the text under the monitor reads "The heart is still beating: the session ended with unproven changes." for UNVERIFIED, or "The heart is at rest." otherwise.

## 4. No colour

Use a greyscale filter, or forced-colors / high-contrast mode.

- [ ] The shapes of the monitor can be told apart: prompt, read, command, command with non-zero exit, passing test run, failing test run, test run with unknown result, applied edit, cancelled edit, stop, guard, other, and a command that changed the code (edit stroke then pulse or spike).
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
- [ ] Opening a local file with Open a session file or by drop adds no network request.

## 6. Loading and error states

Each message appears in the alert region. The page is never blank.

- [ ] No session: with no `/export.json` and `sample/` removed, the page shows "No session loaded", the instructions to run `telltale open` or to open a file saved with `telltale export`, and the Open a session file button.
- [ ] Loading: "Loading session" shows while the load is in progress (throttle the network to see it).
- [ ] Invalid JSON: a file containing `{` shows "This file is not valid JSON" with the file name and the parse error. A previously loaded session stays on screen.
- [ ] Not a session file: `{}` shows "This file is not a Tell-Tale session file" and names the missing members.
- [ ] Non-numeric `schema_version` (`"1"`) shows "This file is not a Tell-Tale session file".
- [ ] Wrong version: `schema_version` 2 shows "Unsupported session file version 2", the supported version 1 and "Save the file again with telltale export, using a matching telltale version".
- [ ] Empty events: shows "This session has no events", the session id and the record-then-save instruction ("then save it with telltale export"). No monitor is drawn.
- [ ] Out of order: events with seq 2 then 1, or a repeated seq, show "This session file has events out of order or repeated". No session is shown.
- [ ] Unsanitized session on localhost: with `sanitized` false, the footer note shows "Unsanitized session from this machine." Served from another host name, "This session is not sanitized and may contain paths and secrets" shows in the bar at the top of the page instead. With `sanitized` true, the footer note shows "Sanitized session: N redactions."
- [ ] Ignored pairing: a pairing that names a missing seq shows "1 pairing(s) ignored" in the footer note.
- [ ] Unknown verdict label: shows the received value as the stamp word with "unknown verdict label", and the monitor and list still show.
- [ ] Hostile text: a prompt containing `<img src=x onerror=alert(1)>` shows as literal text and runs nothing.
- [ ] Rows for prompt, start, stop and end steps never show "unavailable".
- [ ] A command step recorded without an exit code shows the chip "exit unavailable". A pre event with no result shows "no result recorded".
- [ ] A hand-edited session file with a `guard` event (kind `guard`, `hook_event_name` `TelltaleGuard`, a `message`) shows the heart glyph on its slot, a row with the guard message's first sentence, and the full message as a quotation in the detail panel. The detail title is "Step N · Guard · Tell-Tale spoke" and does not repeat the message. Under the quotation one muted line reads "Kiro runs this hook when the agent tries to finish. Tell-Tale exits 1 with this message, and Kiro hands it to the agent." (fixture `sanitized`, step 4).
- [ ] `sanitized`: the project fact reads "hidden in this session file" in muted italics, not `$PROJECT`. The command `cd $PROJECT && ls` keeps the placeholder as it is.
- [ ] A command's output in the detail panel shows only the text between Kiro's "Output:" and "Exit Code: N"; the exit code is only a chip. Record details holds the whole `tool_response`. Output without the wrapper shows as it is (fixture `sanitized`, step 3).

## 6a. Test outcomes and changes made by commands

- [ ] `masked-failure`, step 4 (exit code 0, `test_outcome` failed): the jagged red spike, the chip "failed", the glyph ✗, and in the detail panel the line "The command's exit code was 0, but its output shows the tests failed."
- [ ] `masked-failure`, step 5 (`test_outcome` null): the chip "result unavailable" and the spike with a gap at its tip. The "test runs" fact reads "2 (0 passed, 1 failed), 1 unknown".
- [ ] A session file without `test_outcome` (the bundled `median-fix` sample) loads with no error. Its test runs read "result unavailable".
- [ ] `masked-failure`, step 3 (`gofmt -w .`, `counts_as_change` true): its slot shows the amber edit stroke followed by the command pulse, the tick label has a pencil before CMD, the row has a second chip "changed 2 files", and the detail panel lists both files under "Files changed by this command" above the output.
- [ ] `tracking-limited`, step 3: the chip "changed files unavailable", and "unavailable" under "Files changed by this command". The findings TEST_ORDER_UNKNOWN (error) and CHANGE_TRACKING_LIMITED (note) show as ordinary finding cards.
- [ ] The "changes" fact reads "N (A by edit tool, B by command)". `e` and "Next edit" stop on a command that changed the code.
- [ ] `change-by-command` (VERIFIED, `sed ... && go test ./...` changes the code and passes): the stepper reads "1 The failing test" and "2 The fix and rerun", the no-findings line reads "No findings. The last change (step 4) also ran the tests, and they passed.", and step 4's slot shows the edit stroke followed by the green spike. Step 4 has no "Next: the rerun" button.

## 6b. Step numbers

- [ ] Every finding card says "Evidence: step N", one link per step, never "seq". A cited event in no step reads "event not in this session" with no number.
- [ ] Detail titles, the no-findings line, slot tooltips and accessible names, and the announcement name step numbers only. A seq appears only inside "Record details".

## 7. Story in three clicks (sample)

Open `median-fix` with its recorder members added (or, once it is in place, the "Fixed and proven" sample `proven.export.json`). The line under the header reads "Sample: Fixed and proven. Kiro saw the test fail, fixed the bug and ran the tests again." It shows VERIFIED, "No findings" and 8 slots. The stepper reads "1 The failing test", "2 The edit", "3 The passing rerun". Until `proven.export.json` exists, the bundled `median-fix` file has no `test_outcome`, so its test runs read "result unavailable" and no stepper shows; that is expected (design.md, A27).

- [ ] On load, the first story step (the failing test run) is already selected and the detail panel shows it, not "Select a step to see what it did.".
- [ ] Click "1 The failing test". Step with seq 5 (the failing test run) is selected and the stepper marks part 1 as current.
- [ ] Click "Next: the edit" in the detail panel, or "2 The edit". Step with seq 10 is selected.
- [ ] Click "Next: the rerun", or "3 The passing rerun". Step with seq 13 is selected.
- [ ] The two step links in the "No findings" line select the failing test run and the passing rerun.

## 8. Session picker and opening files

- [ ] With one session loaded, the session picker is hidden. The sample switch still shows when more than one sample can be read.
- [ ] On load with nothing selected, UNVERIFIED selects the first step cited by the first error finding (`masked-failure`: step 4); NO_CHANGES selects step 1.
- [ ] Open a session file opens the file dialog. Open two or more session files at once. The picker lists each by session id, verdict label and first seen, oldest first.
- [ ] Two files with the same session id are told apart by the time they were saved and the file name.
- [ ] Choosing another session replaces the band, monitor, list and detail, and clears the selection.
- [ ] Open one valid and one invalid file together. The valid one loads and the error names the invalid file.
- [ ] Drag a `.json` file over the page: the drop veil covers the page. Dropping anywhere loads it like Open a session file. The drop veil reads "Drop a session file to open it". Leaving the window hides the veil.
- [ ] Drag selected text over the page: no drop veil shows.
- [ ] When `sample/index.json` lists more than one sample, the sample switch lists them by label ("Fixed and proven", "Said done, never tested", "Caught at the door") and loads the chosen one, and the line under the header changes to that sample's "Sample: LABEL. DESCRIPTION".
- [ ] A listed sample whose file is missing (today `untested.export.json` and `caught.export.json`) is left out of the switch with one Console warning each, and no error box shows.
- [ ] Load "Caught at the door": the stepper reads "1 The change, 2 Tell-Tale speaks, 3 The tests run", the guard step is selected on load, "Next: ..." in the detail panel walks the same three steps, and a small "caught at the door" badge sits under the stamp. In a session where the guard spoke and the agent finished anyway the stepper has two parts and there is no badge. In a session where the guard spoke and the tests then failed the stepper has three parts, there is no badge, and the summary says "they failed".
- [ ] Block `js/app.js` in the Network panel and reload: the page reloads once by itself, and then the main area says "The viewer did not start. Reload the page." and the "Loading the session..." line is gone. Open a new tab to try again (the single reload is remembered per tab). Throttle the network to a slow profile with the request allowed: no message appears while the files load, and one that appeared after 15 seconds disappears when the viewer starts.

## 9. Browsers

Repeat sections 1, 2, 5 and 7 in each browser. The Console shows no error in any of them.

- [ ] Firefox (current release)
- [ ] Chrome (current release)
- [ ] Safari (current release)

## 10. Opening from `file:`

Browsers differ on loading ES modules from `file:`. Chrome and Safari block it by default, and Firefox treats each directory as its own origin. The supported ways to open the viewer are `telltale open` or any static server. If the page opens from `file:` and works, that is a bonus. If it shows a module-loading error in the Console, that is not a failure of this checklist.

- [ ] Opened over `http://`: works.
- [ ] Opened from `file:`: result noted (works / blocked by the browser).

## 11. Guided tour

Serve the static copy (`telltale site --out DIR`, then any static server) and, for the last two boxes, `telltale open`. Clear the site's `localStorage` between runs.

- [ ] First visit to the demo: a small card says "New here? Take the one-minute tour." with "Start the tour" and "Not now". It does not cover the stamp, the summary or the findings, at 1280 px and at 390 px. The tour does not start by itself.
- [ ] "Not now" hides the card, and a reload does not show it again. Clear `localStorage`, start the tour from the card, press End tour: no card after a reload either. With `localStorage` blocked (a private window with site data blocked), the page works and the card shows on every load.
- [ ] "Take the tour" is in the header next to "Open a session file". Pressing it opens step 1 of 9 ("What you are looking at") on "Caught at the door". Pressing it again, also twice quickly, or while a step is open, gives one card showing "1 of 9".
- [ ] `?tour=1`, with and without `?sample=untested`, starts the tour after the page has loaded, with no invitation. When the tour ends, `tour=1` is gone from the address (other parameters and `#step=N` stay), and a reload does not start it again.
- [ ] Walk the nine steps. Each shows its counter, title and text; the outline sits on the verdict band (2), the monitor (3), the detail panel (4 to 7) and the band with the first finding (8). The detail panel shows the edit's diff (4), the stop (5), the guard message (6) and the passing test run (7). Step 8 shows "Said done, never tested", UNVERIFIED. Step 9 shows four numbered lines as text (`telltale init` (in your project folder), `kiro-cli chat` (ask Kiro for a change), `telltale verdict`, `telltale open`), the sentences "Tell-Tale records from the moment you run init. It cannot import earlier sessions." and "telltale open shows your sessions in this same viewer, on your own machine. Nothing is uploaded.", and a smaller line about saving a session with `telltale export` and using Open a session file. Its Next button reads "Finish".
- [ ] The card is fixed at the bottom, full width at 390 px, and nothing outside it is blocked: scroll the page, click a slot, use the sample switch.
- [ ] At 500 px wide and 700 px high the last step's card is no taller than 60% of the window (420 px) and does not scroll inside itself.
- [ ] Each step moves focus to the card's title, and a screen reader reads the step text once (the title comes from the focus move, the text from the live region). Tab reaches Back, Next, Restart and End tour in that order. The buttons are 44 px tall.
- [ ] With focus on a card button, the arrow keys, `j`, `k`, `t` and `e` do nothing to the selection. With focus on the page (click empty space first), they work.
- [ ] Escape ends the tour and puts focus on "Take the tour". End tour does the same. Back is disabled on step 1. Restart goes to "1 of 9".
- [ ] Finish loads "Caught at the door", with its guard step selected, no outline, the page scrolled to the top, focus on "Take the tour". A reload does not start the tour or show the card.
- [ ] Choosing another sample, or opening a session file, during the tour ends it without moving focus and leaves no card.
- [ ] With reduce motion on, or `?motion=off`, scrolling to a target is instant and the outline does not pulse. With motion allowed it pulses slowly and scrolls smoothly.
- [ ] With the Network tab open: no request leaves the page's own origin, and the Console shows no Content-Security-Policy violation.
- [ ] Remove `untested.export.json` from `sample/index.json`: the tour has 8 steps, and the last counter reads "8 of 8".
- [ ] `telltale open` in a project with a recording: no "Take the tour" button and no card (the sample list is empty there). In a set-up project with nothing recorded the page shows the "Nothing recorded yet" page of section 12, and no tour or sample either.

## 12. Following a session, and the next step

Needs `telltale open` in a scratch project that has run `telltale init` (a git work tree), and a second terminal to replay a recorded session with `telltale record` (as `scripts/smoke.sh` does). Use Chrome with the Network tab open.

**The box "To get this verified".**

- [ ] The static demo, sample "Said done, never tested" (UNVERIFIED): inside Finding 1, under its evidence, a box titled "To get this verified" with one sentence ("Files were changed and no test run was recorded."), the prompt as text ("Run the project's tests now. If any fail, fix them and run the tests again until they pass."), a "Copy prompt" button, and "Tell-Tale never runs anything itself. Paste this into Kiro." It does not say "This page updates when Kiro acts."
- [ ] "Copy prompt" puts exactly the prompt on the clipboard (paste it somewhere) and the page reads "Prompt copied" through the live region. With the clipboard blocked it reads "Could not copy the prompt" and shows no error box. The prompt can still be selected by clicking it once.
- [ ] No box for "Fixed and proven", "Caught at the door" or a NO CHANGES session. A session file opened with the button shows the box when it is UNVERIFIED, without the live line.
- [ ] A session whose last test run failed shows "The last test run failed. Find out why, fix it, and run the tests again until they pass." with the command beside it as "Failed run: <the command>" (not inside the prompt: paste it and check the label is not there); one whose test result is missing or cut shows the "as a command of their own, without piping" prompt.
- [ ] 390 px: the box and the prompt wrap, nothing scrolls sideways, the button is easy to hit. On a short window (about 640 px high) the box is below the fold of the band's own scroll area: scroll the band to it.

**Live.**

- [ ] `telltale open` in a set-up project with nothing recorded: the page says "Nothing recorded yet" with the sentence about `kiro-cli chat`, and "● LIVE" under it. No sample, no tour button. Record the first events with `telltale record`: within about 2 seconds the session appears without a reload (set `window.__marker = 1` in the Console first and check it survives).
- [ ] While polling, the monitor header says "● LIVE" where it said "● REC <time>", and the box (when UNVERIFIED) ends with "This page updates when Kiro acts."
- [ ] Record a passing test run after an edit: the stamp turns VERIFIED, the box goes, the facts and findings update, the live region says "Verdict is now VERIFIED" once, and no step is read out by itself.
- [ ] On the last step, new steps keep the selection on the new last step. After choosing an earlier step, it stays there as steps arrive. The window's scroll position does not jump (scroll the page a little first), and the strip and the evidence list keep their scroll.
- [ ] Record a second session (another session id) while on the newest: the page switches to it. Choose the older session in the Session menu, then record another: the page stays on the older one and the menu gains the new session.
- [ ] Hidden tab: switch to another tab for 10 seconds. There is no request to `/state.json` in the Network tab. Show it: one request at once, then one every 2 seconds, never two at the same time.
- [ ] Stop `telltale open`: the mark becomes "● connection lost, retrying", the page keeps what it showed, no error box appears, and the retries slow down (2, 4, 8 seconds, up to 30). Start it again on the same port: the mark returns to "● LIVE".
- [ ] A session loaded from a file, a bundled sample and the static copy (`telltale site --out DIR`, served with `python3 -m http.server`) make no request to `/state.json` and show no live mark.
- [ ] `/state.json` from another Host (for example `curl -H 'Host: evil.example' http://127.0.0.1:PORT/state.json`) gets 403.

## Run record

| Date | Browser and version | Tester | Result |
| ---- | ------------------- | ------ | ------ |
|      |                     |        |        |
