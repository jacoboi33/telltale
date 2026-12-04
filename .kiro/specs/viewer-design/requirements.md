# Requirements Document

## Introduction

Viewer Design is a redesign of the look and layout of the Heartbeat Viewer (`.kiro/specs/heartbeat-viewer/`, code in `internal/viewer/`). It changes what the page looks like and where things sit. It does not change what the viewer does: the export schema, the loading rules, the step folding, the keyboard map, the text-only insertion rule and the Content-Security-Policy stay as they are.

A browser design review at 1400 px found six problems: a narrow 760 px column; a row of small separate icons where the heartbeat should be; a tall metadata list that pushes the content down; the word "unavailable" printed on rows where nothing is missing; no prompt text on screen; and raw record fields (`Step_Seqs`, `arrived_at`) at the same weight as the diff.

The redesign has six parts, top to bottom: a one-line header bar; a verdict band with a rubber-stamp verdict, a facts grid and the findings; a heart monitor that draws the whole session as one ECG line; a two-column area with the evidence list and a sticky detail panel; a footer; and a dark candle-lit token set. The look follows Poe's "The Tell-Tale Heart" as in `docs/brief.md` ("Name and look"): the agent is the narrator and the recording is the heart.

Work stays inside `internal/viewer/` and `docs/`. `internal/viewer/embed.go` is not created or edited. Where this spec changes a rule of the heartbeat-viewer spec (for example when "unavailable" appears, the "No file was changed" phrase, the key legend list), the criterion says so, and the matching existing test is updated in the same task.

### Assumptions

These choices were made without a product owner available. The full list with reasons is at the end of `design.md`.

- A1. "Nothing is missing" is decided per Step kind by a fixed table of the fields Kiro can send for that kind (design.md, "The unavailable rule").
- A2. The stamp shows the word `NO CHANGES` (with a space) for the machine value `NO_CHANGES`. The machine value stays in the page title, the accessible name and the session picker.
- A3. The `guard` event kind and its `message` member are not yet in `internal/export/schema.go`. The viewer reads them when present and treats an export without them exactly as today.
- A4. The header bar is not sticky. The detail panel is sticky below the top of the viewport.

## Glossary

- **Viewer**: The static page in `internal/viewer/` (`index.html`, `styles.css`, `js/*.js`, `favicon.svg`, `sample/`).
- **Header_Bar**: The one-line bar at the top with the wordmark, the tagline and the tools.
- **Tools**: The sample switch, the session switch and the Open a session file button in the Header_Bar.
- **Drop_Veil**: The full-page highlight shown while files are dragged over the page.
- **Verdict_Band**: The panel under the Header_Bar that holds the Stamp, the summary, the Facts_Grid, the findings, the Story_Stepper and the epigraph.
- **Verdict_Label**: One of `VERIFIED`, `UNVERIFIED` or `NO_CHANGES`, from `verdict.verdict`.
- **Stamp**: The rotated, double-ruled box that shows the Verdict_Label as a rubber stamp.
- **Facts_Grid**: The compact two-column grid of small labels over values on the right of the Verdict_Band.
- **Finding_Card**: One card per entry of `verdict.findings`.
- **Story_Stepper**: The three-part control "1 The failing test, 2 The edit, 3 The passing rerun".
- **Heart_Monitor**: The full-width panel, about 240 px tall, that shows the session as one ECG line.
- **Strip**: The part of the Heart_Monitor that scrolls horizontally and holds the Slots and the Tail.
- **Slot**: The 84 px wide column of the Strip that belongs to one Step. A Slot is a `button`.
- **Waveform**: The list of points, relative to a Slot, that the ECG line follows through that Slot.
- **ECG_Line**: The single SVG `path` that runs through every Slot and the Tail.
- **Tail**: The part of the ECG_Line after the last Slot, up to the right edge of the Strip.
- **Tick_Label**: The text under a Slot: step number, kind tag and, for test runs, a pass or fail glyph.
- **Kind_Tag**: A 2 to 6 letter upper-case label for a Step kind (PROMPT, READ, CMD, TEST, EDIT, STOP, GUARD, START, END, OTHER).
- **Step**: As defined in the heartbeat-viewer spec: one tool call or one lifecycle moment. The Viewer also treats an event of `kind` `guard` as one Step.
- **Guard_Event**: An export event with `kind` `guard` and `hook_event_name` `TelltaleGuard`. It records that Tell-Tale's stop guard told the agent something. Its text is in the event's `message` member.
- **Evidence_List**: The list of Evidence_Rows under the Heart_Monitor on the left.
- **Evidence_Row**: One row per Step: step number, Kind_Tag, primary text, Outcome_Chip.
- **Outcome_Chip**: The small label at the right end of an Evidence_Row that states the outcome.
- **Primary_Text**: The one line of text an Evidence_Row shows for a Step, built by the rules in Requirement 5.
- **Detail_Panel**: The panel on the right that shows the selected Step.
- **Record_Details**: The single disclosure in the Detail_Panel, closed by default, that holds every technical field of the Step.
- **Project_Dir**: `session.cwd` of the export.
- **Unavailable_Word**: The word "unavailable".
- **Localhost**: A page whose host name is `localhost`, `127.0.0.1` or `[::1]`.

## Requirements

### Requirement 1: Header bar

**User Story:** As a developer, I want a one-line header with the name, the pitch and the controls to open a file, so that the content starts near the top of the page.

#### Acceptance Criteria

1. WHILE the viewport is at least 700 px wide, THE Header_Bar SHALL place the wordmark, the tagline and the Tools on one line.
2. THE Header_Bar SHALL show the wordmark "Tell-Tale" as the page's `h1`, in the heading font stack, at 28 px.
3. THE Header_Bar SHALL show the tagline "The agent said it was done. Here's what actually happened." in the muted text colour.
4. THE Header_Bar SHALL show the Tools at its right end.
5. THE Header_Bar SHALL show an "Open a session file" button.
6. WHEN the user activates the Open a session file button, THE Viewer SHALL open the browser file picker for one or more `.json` files and SHALL load the chosen files as the file picker did before.
7. WHEN the user drags files over any part of the page, THE Viewer SHALL show the Drop_Veil over the whole page with the text "Drop an export to open it".
8. WHEN the user drops files anywhere on the page, THE Viewer SHALL hide the Drop_Veil and SHALL load the files as the Open a session file button does.
9. WHEN a drag leaves the page or ends without a drop, THE Viewer SHALL hide the Drop_Veil.
10. IF a drag over the page carries no files, THEN THE Viewer SHALL NOT show the Drop_Veil.
11. THE Viewer SHALL NOT show a dashed drop box at the bottom of the page.
12. WHERE more than one sample is listed in `sample/index.json`, THE Tools SHALL show the sample switch.
13. WHILE more than one export is loaded, THE Tools SHALL show the session switch.
14. THE Tools SHALL give the sample switch and the session switch an accessible name and keep them operable by keyboard.

### Requirement 2: Verdict band

**User Story:** As a developer, I want the verdict as a large stamp with the key facts beside it, so that I know within two seconds whether the agent's "done" was backed by evidence.

#### Acceptance Criteria

1. WHEN an export is loaded, THE Verdict_Band SHALL show the Stamp on its left, with the Verdict_Label word at 56 px in a double-ruled box rotated by -2 degrees.
2. THE Stamp SHALL show the word `VERIFIED`, `UNVERIFIED` or `NO CHANGES` for the Verdict_Labels `VERIFIED`, `UNVERIFIED` and `NO_CHANGES`.
3. THE Stamp SHALL show the small icon of the Verdict_Label (check, pulse or dash) beside the word, so that the three labels differ by text and shape as well as by colour.
4. THE Verdict_Band SHALL show the phrase "the heart is at rest" under the Stamp WHILE the Verdict_Label is `VERIFIED`, "the heart is still beating" WHILE it is `UNVERIFIED`, and "nothing was changed" WHILE it is `NO_CHANGES`.
5. THE Verdict_Band SHALL show `verdict.summary` under the phrase at 20 px.
6. THE Verdict_Band SHALL show the Facts_Grid on its right, with seven facts in this order: project, session, started, duration, steps, test runs, edits.
7. THE Facts_Grid SHALL show each fact as a small label over its value in two columns.
8. THE Facts_Grid SHALL show the project as the last segment of the Project_Dir and SHALL put the full Project_Dir in the `title` of that value.
9. THE Facts_Grid SHALL show the session as the first 13 characters of `session.session_id` and SHALL put the full id in the `title` of that value.
10. THE Facts_Grid SHALL show a "Copy" button beside the session value.
11. WHEN the user activates the Copy button, THE Viewer SHALL copy the full `session.session_id` to the clipboard and SHALL announce "Session id copied" in the polite live region.
12. IF the browser offers no clipboard write, THEN THE Viewer SHALL hide the Copy button.
13. THE Facts_Grid SHALL show started as `session.first_seen` with its date and UTC offset.
14. THE Facts_Grid SHALL show duration as the time from `session.first_seen` to `session.last_seen` in words, such as "10 seconds", "2 minutes 5 seconds" or "1 hour 3 minutes".
15. THE Facts_Grid SHALL show steps as the number of Steps.
16. THE Facts_Grid SHALL show test runs as the number of Steps of kind `test_run` with the counts that passed (exit code 0) and failed (exit code not 0).
17. THE Facts_Grid SHALL show edits as the number of Steps of kind `edit` with the counts applied and cancelled.
18. IF `session.cwd`, `session.session_id`, `session.first_seen` or `session.last_seen` is `null` or not a valid time, THEN THE Facts_Grid SHALL show the Unavailable_Word as the value of each fact that depends on it.
19. THE Verdict_Band SHALL show the epigraph "It is the beating of his hideous heart!" once, in small italic text at the bottom of the band, with the attribution "Poe, The Tell-Tale Heart, 1843".
20. WHILE the Verdict_Label is `VERIFIED`, THE Stamp SHALL use the calm green colour.
21. WHILE the Verdict_Label is `UNVERIFIED`, THE Stamp SHALL use the blood-red colour and a slow glow pulse.
22. WHILE the Verdict_Label is `NO_CHANGES`, THE Stamp SHALL use the note colour.
23. IF `verdict.verdict` is not one of the three Verdict_Labels, THEN THE Stamp SHALL show the received value as text, THE Verdict_Band SHALL show the note "unknown verdict label", and THE Viewer SHALL keep showing the Heart_Monitor, the Evidence_List and the Detail_Panel.
24. THE Verdict_Band SHALL show the Stamp, the phrase and the summary inside the first 480 px below the top of the page at a viewport width of 1280 px.

### Requirement 3: Findings and story stepper

**User Story:** As a developer, I want each finding as a card with a button to its evidence, and the three-step story as a stepper, so that I can go from the verdict to the proof in one click.

#### Acceptance Criteria

1. WHEN `verdict.findings` is not empty, THE Verdict_Band SHALL show one Finding_Card per finding under the summary, in export order.
2. THE Finding_Card SHALL show the text "Finding N" with N counted from 1, the `rule_id` in small caps, the `explanation` as a plain sentence, and a severity chip with the text `error`, `warning` or `note`.
3. THE Finding_Card SHALL show one link per `seq` in `evidence`, and SHALL show a `seq` that is in no Step as plain text marked "event not in this export".
4. THE Finding_Card SHALL show a "Show the evidence" button.
5. WHEN the user activates the "Show the evidence" button of a finding, THE Viewer SHALL select the first Step that holds one of the finding's evidence `seq` numbers and SHALL mark every Slot and Evidence_Row of its evidence Steps with the text "finding N".
6. WHILE a finding is active, THE Verdict_Band SHALL show its Finding_Card in a highlighted style that does not rely on colour alone, and SHALL show a "Clear finding" button.
7. WHEN the user activates the "Clear finding" button, THE Viewer SHALL remove the finding marks.
8. WHEN `verdict.findings` is empty and the Verdict_Label is `VERIFIED` and the export has an applied edit followed by a passing test run, THE Verdict_Band SHALL show the line "No findings. The last change (step N) was followed by a passing test run (step M)." with step N and step M as links that select those Steps.
9. WHEN `verdict.findings` is empty and the line of criterion 8 cannot be built from the data, THE Verdict_Band SHALL show the line "No findings."
10. WHEN the Verdict_Label is `VERIFIED` and the export contains a failing test run followed by an applied edit followed by a later test run, THE Verdict_Band SHALL show the Story_Stepper with three buttons "1 The failing test", "2 The edit" and "3 The passing rerun".
11. WHEN the user activates a part of the Story_Stepper, THE Viewer SHALL select the Step that part names.
12. WHILE the selected Step is one that a part of the Story_Stepper names, THE Story_Stepper SHALL highlight that part and set `aria-current="step"` on it.
13. WHEN the Story_Stepper is not available, THE Verdict_Band SHALL NOT show it.
14. THE Detail_Panel SHALL keep the "Next: the edit" and "Next: the rerun" buttons with the targets they had before this redesign.

### Requirement 4: Heart monitor

**User Story:** As a developer, I want the whole session drawn as one ECG line on a monitor screen, so that I can read the rhythm of the session at a glance and find any step on it.

#### Acceptance Criteria

1. WHEN an export is loaded, THE Heart_Monitor SHALL span the full content width, be about 240 px tall, and show a near-black glass screen with a faint grid, a rounded bezel and a "REC" label with the time of `session.first_seen`.
2. THE Heart_Monitor SHALL draw the ECG_Line as one SVG `path` with a 2.5 px stroke and a soft glow.
3. THE ECG_Line SHALL run from the left edge of the first Slot to the right edge of the Tail without its x coordinate ever decreasing.
4. THE Heart_Monitor SHALL give each Step one Slot, 84 px wide, in event order, and SHALL deflect the ECG_Line inside that Slot by the Waveform of the Step.
5. WHILE the Strip is wider than the Heart_Monitor, THE Heart_Monitor SHALL scroll the Strip horizontally inside the panel.
6. WHEN the Selection changes, THE Heart_Monitor SHALL scroll the selected Slot into view inside the panel without scrolling the page sideways.
7. THE Heart_Monitor SHALL show a Tick_Label under each Slot with the step number and the Kind_Tag, and, for a test run, a glyph for passed, failed or exit code unavailable.
8. THE Viewer SHALL give each Slot a Waveform that differs from the Waveform of every other Step shape, so that the shapes can be told apart without colour.
9. WHEN a Step is a prompt, THE ECG_Line SHALL show a low rounded bump in its Slot.
10. WHEN a Step is a session start or a session end, THE ECG_Line SHALL show a short vertical tick in its Slot, left of centre for the start and right of centre for the end.
11. WHEN a Step is a read, THE ECG_Line SHALL show a small low blip in its Slot.
12. WHEN a Step is a command that is not a test run and its exit code is not 0, THE ECG_Line SHALL show the command pulse followed by a dip below the baseline.
13. WHEN a Step is a command that is not a test run and its exit code is 0 or not recorded, THE ECG_Line SHALL show a medium flat-topped pulse in its Slot.
14. WHEN a Step is a test run with exit code 0, THE ECG_Line SHALL show a tall clean spike made of a small dip, a tall peak and a small dip.
15. WHEN a Step is a test run with an exit code that is not 0, THE ECG_Line SHALL show a tall jagged double spike that plunges below the baseline, in the blood-red colour.
16. WHEN a Step is a test run whose exit code is unavailable, THE ECG_Line SHALL show the tall spike with a visible gap at its tip.
17. WHEN a Step is an applied edit, THE ECG_Line SHALL show a sharp biphasic stroke, down first and then up, in the amber colour.
18. WHEN a Step is an edit that was cancelled or not applied, THE ECG_Line SHALL show the same stroke as a dashed line in the muted colour.
19. WHEN a Step is a stop, THE ECG_Line SHALL show a short raised plateau that ends in a small bar.
20. WHEN a Step is a Guard_Event, THE Slot SHALL show a heart glyph on the ECG_Line with two ripple rings.
21. WHEN a Step has any other kind, THE Slot SHALL show a tiny dot on the baseline.
22. WHEN a Step is an unpaired PreToolUse or an unpaired PostToolUse, THE ECG_Line SHALL show a stroke that stops in mid-air or starts in mid-air in its Slot.
23. WHILE the Verdict_Label is `UNVERIFIED`, THE Tail SHALL be a train of heartbeats that keep beating by a CSS animation, labelled "still beating".
24. WHILE the Verdict_Label is `VERIFIED` or `NO_CHANGES`, THE Tail SHALL be a flat line that fades out toward the right edge, labelled "at rest".
25. IF the Verdict_Label is not one of the three known values, THEN THE Tail SHALL be a flat line without a label.
26. THE Tail SHALL reach the right edge of the Heart_Monitor and SHALL be at least 3 Slots long.
27. WHEN the Viewer draws a session for the first time, THE ECG_Line SHALL draw itself from left to right once in about 1.2 seconds.
28. WHEN the Selection changes, THE Viewer SHALL NOT replay the drawing animation.
29. WHEN a Step is cited by a finding with severity `error`, THE Slot of that Step SHALL show a small red flag above it with the finding number.
30. WHILE a finding is active, THE Slot of each of its evidence Steps SHALL show a flag with the finding number and the Slot's accessible name SHALL end with ", finding N".
31. WHEN the user hovers a Slot or focuses it, THE Slot SHALL light up.
32. WHILE a Slot is selected, THE Slot SHALL show a lit background and corner brackets, and `aria-pressed` SHALL be `true`.
33. THE Slot SHALL be a real `button` whose accessible name is the name `beatFor` gave before this redesign, for example "Step 3, test run, failed, exit code 1".
34. THE Heart_Monitor SHALL keep a group role with an accessible name that gives the number of Steps and the Verdict_Label.
35. WHILE the user's `prefers-reduced-motion` setting is `reduce`, THE Heart_Monitor SHALL show the finished ECG_Line and the Tail without any animation, and THE Heart_Monitor SHALL show the text "The heart is still beating: the session ended with unproven changes." or "The heart is at rest." under the panel.

### Requirement 5: Evidence list

**User Story:** As a developer, I want one compact row per step that says what happened in the step, so that I can scan the session without opening anything.

#### Acceptance Criteria

1. THE Evidence_List SHALL show a toolbar with the buttons First, Previous, Next, Last, Next test run and Next edit, each as a small icon plus text.
2. THE Evidence_List SHALL put the key or keys of each toolbar button in its `title`.
3. THE Evidence_List SHALL show one muted line "Keys: arrows or j/k to step, t next test, e next edit".
4. THE Evidence_List SHALL show one Evidence_Row per Step, with the step number, the Kind_Tag, the Primary_Text and the Outcome_Chip at the right.
5. WHEN a Step is a prompt, THE Primary_Text SHALL be the first line of the prompt.
6. WHEN a Step is a command or a test run, THE Primary_Text SHALL be the command, and a leading "cd <dir> && " SHALL be shown as the muted text "cd ... && ".
7. WHEN a Step is an edit or a read, THE Primary_Text SHALL be its path relative to the Project_Dir.
8. IF the path of an edit or a read is not inside the Project_Dir, or the Project_Dir is `null`, THEN THE Primary_Text SHALL be the path as recorded.
9. WHEN a Step is a Guard_Event, THE Primary_Text SHALL be the first sentence of its `message`.
10. WHEN a Step is a session start, a stop or a session end, THE Primary_Text SHALL be empty.
11. WHEN a test run has exit code 0, THE Outcome_Chip SHALL read "passed", and WHEN its exit code is not 0, THE Outcome_Chip SHALL read "failed (exit N)".
12. WHEN a command that is not a test run has an exit code, THE Outcome_Chip SHALL read "exit N".
13. WHEN a Step is an applied edit, THE Outcome_Chip SHALL read "applied", and WHEN it is an edit that was not applied, THE Outcome_Chip SHALL read "cancelled".
14. WHEN a test run result came from the Go test cache, THE Evidence_Row SHALL show an additional chip "cached".
15. WHEN a Step has no outcome, THE Evidence_Row SHALL show no Outcome_Chip.
16. THE Viewer SHALL show the Unavailable_Word on an Evidence_Row only where Kiro could have sent a value and did not: the command of a command or test run, the exit code of a completed command or test run, the path of an edit or a read, and the `message` of a Guard_Event.
17. THE Viewer SHALL NOT show the Unavailable_Word on the Evidence_Row of a prompt, a session start, a stop or a session end.
18. WHILE an Evidence_Row is selected, THE Evidence_Row SHALL show a left bar and a lit background and `aria-pressed` SHALL be `true`.
19. WHEN the user activates an Evidence_Row, THE Viewer SHALL select its Step.
20. WHEN the Selection changes, THE Evidence_List SHALL scroll the selected row into view and the Viewer SHALL announce the Step through the polite live region as before.

### Requirement 6: Detail panel

**User Story:** As a developer, I want the main thing about the selected step shown large and the technical fields tucked away, so that the diff, the output or the prompt is what I read first.

#### Acceptance Criteria

1. WHILE the viewport is at least 1000 px wide, THE Detail_Panel SHALL stay in view, sticky near the top of the viewport, beside the Evidence_List.
2. WHEN a Step is selected, THE Detail_Panel SHALL show a title line "Step N · Kind · subject" with the Kind written in words and the subject being the Primary_Text of the Step, and SHALL show chips for the outcome of the Step.
3. WHEN an edit is selected, THE Detail_Panel SHALL show the diff as a diff block with one row per line, a `+` or `-` gutter, a red tint on removed lines, a green tint on added lines, a muted file header, and long lines scrolling inside the block.
4. WHEN a command or a test run is selected, THE Detail_Panel SHALL show its output in a terminal-style block and its exit code as a chip.
5. WHEN a prompt is selected, THE Detail_Panel SHALL show the prompt text as a quotation.
6. WHEN a Guard_Event is selected, THE Detail_Panel SHALL show its `message` as a quotation written in the heart's voice, and SHALL list each finding of the verdict whose `rule_id` appears in the message.
7. WHEN a read is selected, THE Detail_Panel SHALL show its path and its output in a terminal-style block.
8. WHEN a session end is selected, THE Detail_Panel SHALL show its `reason`.
9. WHERE a Step has a "Next: the edit" or "Next: the rerun" target, THE Detail_Panel SHALL show it as a prominent button under the main block.
10. THE Detail_Panel SHALL put the Step_Seqs, the `arrived_at` times of the first and last events, the owned and unmatched permission requests, the pairing notes ("no result recorded", "no start recorded") and the raw `payload` and `tool_input` under one disclosure named "Record details", closed by default.
11. WHEN `tool_response` is longer than 20,000 characters, THE Detail_Panel SHALL show the first 20,000 characters, the full length, and a control that shows the rest.
12. IF a field of the main block is `null` and Kiro could have sent it, THEN THE Detail_Panel SHALL show the Unavailable_Word in the muted style.
13. IF a field of the main block is `null` and the Step kind never carries it, THEN THE Detail_Panel SHALL leave it out.
14. WHEN no Step is selected, THE Detail_Panel SHALL show the text "Select a step to see what it did."

### Requirement 7: Footer and notices

**User Story:** As a developer, I want the page to say plainly what it is, and to warn me about an unsanitized export only when that matters, so that the verdict is not buried under warnings.

#### Acceptance Criteria

1. THE Viewer SHALL show a footer with the text "Recorded on this machine by Tell-Tale from Kiro hooks. Replay is read-only: nothing here was run again."
2. WHERE an export has `sanitized` true, THE footer SHALL show the `redactions` count in small text.
3. WHERE an export has `sanitized` false and the page is on Localhost, THE footer SHALL show the note "This export is not sanitized and may contain paths and secrets" in small text.
4. WHERE an export has `sanitized` false and the page is not on Localhost, THE Viewer SHALL show the same warning in a bar at the top of the page, above the Header_Bar.
5. WHEN pairings were ignored, THE footer SHALL show the warning "N pairing(s) ignored".
6. THE Viewer SHALL NOT show a sanitized or unsanitized notice inside the Verdict_Band.
7. THE Viewer SHALL label a bundled sample "Sample session" as before.
8. THE Viewer SHALL set the document title to include the Verdict_Label as before.
9. THE Viewer SHALL link `favicon.svg` with a `link` tag, and the file SHALL show a small heart on a baseline.

### Requirement 8: Tokens, type and spacing

**User Story:** As a developer, I want a dark candle-lit look that stays easy to read, so that the theme carries meaning and does not get in the way.

#### Acceptance Criteria

1. THE Viewer SHALL define the page background `#0d0a07` with subtle floorboard seams drawn by CSS gradients.
2. THE Viewer SHALL define panels with the background `#17110b` and a 1 px border `#2c2117`.
3. THE Viewer SHALL define the text colour `#ece3d0`, the muted colour `#a39a88`, the amber `#f0b24a`, the calm green `#9fd8b4` and the blood red `#ff5c4d`.
4. THE Viewer SHALL give every text colour a contrast ratio of at least 4.5:1 (3:1 for text of 24 px or more) against the background it sits on.
5. THE Viewer SHALL give every ECG_Line colour, control border and focus indicator a contrast ratio of at least 3:1 against the background it sits on.
6. THE Viewer SHALL set headings in the stack "American Typewriter", "Courier Prime", "Courier New", ui-monospace, serif.
7. THE Viewer SHALL set body text in the stack Georgia, "Iowan Old Style", "Times New Roman", serif at 16 px.
8. THE Viewer SHALL set evidence and code in the stack ui-monospace, "SF Mono", Menlo, Consolas, monospace at 13.5 px.
9. THE Viewer SHALL space its layout on a scale of multiples of 8 px.
10. THE Viewer SHALL draw buttons as transparent with a 1 px border and SHALL light them on hover.
11. THE Viewer SHALL center its content with a width of up to 1240 px.
12. THE Viewer SHALL load no web font file, no CDN resource and no image other than `favicon.svg`.

### Requirement 9: Narrow screens

**User Story:** As a developer, I want the page to work on a phone-sized window, so that I can read a verdict wherever I open it.

#### Acceptance Criteria

1. WHILE the viewport is narrower than 700 px, THE Viewer SHALL lay out all areas in one column.
2. WHILE the viewport is narrower than 700 px, THE Stamp word SHALL shrink to 36 px.
3. WHILE the viewport is narrower than 700 px, THE Facts_Grid SHALL show two columns of small items.
4. WHILE the viewport is narrower than 700 px, THE Heart_Monitor SHALL keep its height and scroll sideways inside its panel.
5. WHILE the viewport is narrower than 1000 px, THE Detail_Panel SHALL be in normal flow under the Evidence_List.
6. THE Viewer SHALL lay out without horizontal page scroll and without clipped text at viewport widths of 1400 px, 1280 px and 390 px.

### Requirement 10: Behaviour unchanged

**User Story:** As a developer, I want the redesign to change only how the viewer looks, so that everything I rely on keeps working.

#### Acceptance Criteria

1. THE Viewer SHALL keep the keyboard map: ArrowRight, ArrowDown and `j` select the next Step; ArrowLeft, ArrowUp and `k` the previous Step; Home the first and End the last; `t` the next test run; `e` the next edit.
2. WHILE focus is in a text input or inside the Record_Details disclosure, THE Viewer SHALL leave those keys to the browser, and WHILE Ctrl, Alt or Cmd is held, THE Viewer SHALL leave them to the browser.
3. THE Viewer SHALL insert every string from an export into the page with `textContent` or an attribute value and SHALL NOT use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` or a string argument to `setTimeout` or `setInterval`.
4. THE Viewer SHALL keep the Content-Security-Policy `meta` tag of `index.html` exactly as before, with no `'unsafe-inline'`, no inline `style` attribute, no `style` element and no inline script.
5. THE Viewer SHALL build the ECG_Line and every SVG element with DOM methods and SHALL set geometry with SVG attributes and styling with CSS classes.
6. THE Viewer SHALL make no network request other than `/export.json`, `sample/index.json`, files under `sample/` and its own static files.
7. THE Viewer SHALL read opened files with the File API only and SHALL NOT upload them.
8. THE Viewer SHALL keep the loading and error messages, the "No session loaded" instructions and the schema checks of `validate.js` as before.
9. THE Viewer SHALL keep the `export.json` data model, the Step folding and the pairing rules of `steps.js` as before, apart from reading the kind `guard`.
10. WHILE the user's `prefers-reduced-motion` setting is `reduce`, THE Viewer SHALL show no animation or transition.
11. THE Viewer SHALL show a focus outline of at least 2 px on every focusable element.
12. THE Viewer SHALL keep `aria-pressed` on every selectable Slot and Evidence_Row, and SHALL keep the accessible names of Slots and the live-region announcement of the Selection as before.
13. THE Viewer SHALL convey every state (verdict, step kind, selection, finding marker, diff line type, severity) by text or shape in addition to colour.
14. THE Viewer SHALL keep every existing test passing, or update it in the same task with the reason stated in the task.
15. THE Viewer SHALL leave `internal/viewer/embed.go` uncreated and unedited.

## Amendments, 2026-12-02

A second browser review, with three real exports, found that the redesign works and the heart monitor is its best part. It also found: the recorder now decides whether a test run passed (`test_outcome`) and which commands changed the code (`counts_as_change`, `changed_files`), and the viewer still reads exit codes only; finding cards say "seq 6" where a person counts steps; the monitor strip shows a white scrollbar that hides half of the tick labels and the tail label, and the tick labels are too small; the guard step repeats its message in its title; command output shows Kiro's wrapper text; the page opens with an empty detail panel; a sanitized project shows the raw `$PROJECT`; and the bundled sample is a toy.

This section adds Requirements 11 to 17. Where one of them contradicts an earlier criterion, it names that criterion and the later text wins. The same hard limits hold: work stays inside `internal/viewer/` and `docs/`, `embed.go` is not created or edited, no inline style or script, recorded text is shown as text, and every existing test passes or is updated with the reason stated in its task.

### Amendment assumptions

- A19. An export that lacks `test_outcome`, `changed_files` or `counts_as_change` (every export made before the recorder change) is read as if each were `null`, `null` and `false`. A test run in such an export therefore has no known result: the chip reads "result unavailable" and its spike has the gap. The exit code is not used as a fallback, because the recorder's `test_outcome` replaces it by design.
- A20. A command change is read from the `PostToolUse` event only. A command with only a `PreToolUse` has no recorded result, so nothing proves it changed anything.
- A21. Slot width is no longer fixed at 84 px (this amends A4 of the design): the Slots grow evenly up to 132 px to use the spare width of the panel. The Waveforms stay defined on an 84 px slot and are stretched sideways to the real slot width.
- A22. The session switch already hides for fewer than two sessions. Requirement 16 keeps that rule and adds a test for it.

### Glossary additions

- **Test_Outcome**: `test_outcome` of the Step's result event: `"passed"`, `"failed"` or `null`. A member that is missing counts as `null`.
- **Masked_Failure**: A test run whose Test_Outcome is `"failed"` and whose `exit_code` is `0`.
- **Change_Step**: A Step that is an applied edit made with an edit tool, or a command or test run whose result event has `counts_as_change` `true`.
- **Command_Change**: A Change_Step that is a command or test run.
- **Changed_Files**: `changed_files` of a Command_Change: an array of project-relative paths, or `null`.
- **Step_Number**: `stepNumber` of a Step. The only number a person reads. `seq` is a record number and appears only in Record_Details.

### Requirement 11: Test outcome decides the test run

**User Story:** As a developer, I want a test run to be drawn and counted by whether the tests passed, so that a test that failed behind an exit code of 0 is not shown as a pass.

#### Acceptance Criteria

1. THE Viewer SHALL read the Test_Outcome, not `exit_code`, to decide the Waveform, the Outcome_Chip, the glyph, the accessible name, the "test runs" fact and the Story_Stepper parts of a test run.
2. WHEN the Test_Outcome is `"passed"`, THE Viewer SHALL draw the clean spike in green, show the chip "passed" and the glyph `✓`.
3. WHEN the Test_Outcome is `"failed"`, THE Viewer SHALL draw the jagged double spike in red, show the glyph `✗`, and show the chip "failed (exit N)" when `exit_code` is a number other than 0, else the chip "failed".
4. WHEN the Test_Outcome is `null` and the test run has a result event, THE Viewer SHALL draw the spike with the gap, show the glyph `?` and show the chip "result unavailable" in the muted style, and the "test runs" fact SHALL count the run as unknown.
5. WHEN a test run is a Masked_Failure, THE Detail_Panel SHALL show the line "The command's exit code was 0, but its output shows the tests failed." under the title.
6. WHEN a test run has no result event, THE Viewer SHALL show the chip "no result recorded" and the shape for an unpaired start, as before.
7. THE Viewer SHALL show the Findings `TEST_ORDER_UNKNOWN` (severity `error`) and `CHANGE_TRACKING_LIMITED` (severity `note`) as it shows every other finding.
8. THE Viewer SHALL read a missing `test_outcome`, `changed_files` or `counts_as_change` as `null`, `null` and `false` and SHALL NOT show an error for it.
9. THE Viewer SHALL show the Unavailable_Word on a test run's Evidence_Row only when the result event has no Test_Outcome, and SHALL name that field "test_outcome" in the unavailable-fields list.

### Requirement 12: Changes made by commands

**User Story:** As a developer, I want a command that rewrote my files to count as a change, so that "was the last change tested?" is answered about everything that changed the code and not only about edit-tool edits.

#### Acceptance Criteria

1. THE Viewer SHALL treat a Command_Change as a change in the same way as an applied edit in every place a change is used: the "Next edit" control and `e` key, the "changes" fact, the middle part of the Story_Stepper, the "No findings" line and the "Next: the edit" and "Next: the rerun" buttons.
2. WHEN the user activates "Next edit" or presses `e`, THE Viewer SHALL select the next Step that is an edit or a Command_Change.
3. THE Facts_Grid SHALL show "changes" in place of "edits", with the value "N (A by edit tool, B by command)", where A counts applied edits and B counts Command_Changes. This amends Requirement 2.17.
4. WHEN a Step is a Command_Change, THE Evidence_Row SHALL show a second chip "changed 1 file" or "changed N files", and WHEN `changed_files` is `null` or empty, the chip "changed files unavailable" in the muted style.
5. WHEN a Step is a Command_Change, THE Detail_Panel SHALL list its Changed_Files under the heading "Files changed by this command", above the output, as text, or the Unavailable_Word when there are none recorded.
6. WHEN a Step is a Command_Change, THE ECG_Line SHALL show, inside its one Slot, the amber biphasic stroke of an applied edit immediately followed by the Waveform the command would have without the change: the command pulse (with the dip when its exit code is not 0), or the test spike in its outcome colour.
7. WHEN a Step is a Command_Change, THE Tick_Label SHALL be the normal Tick_Label with a small pencil glyph before the Kind_Tag, and THE accessible name of the Slot SHALL end with the text "changed N files" or "changed files unavailable".
8. WHEN one Step is both a Command_Change and a test run with the Test_Outcome `"passed"`, THE Story_Stepper SHALL show "1 The failing test" and "2 The fix and rerun" when a failing test run comes before it, and a single part "1 The fix and rerun" when none does.
9. WHEN the last Change_Step is itself the last passing test run, THE "No findings" line SHALL read "No findings. The last change (step N) also ran the tests, and they passed." with one step link.
10. WHEN a Step is a Command_Change that is also a test run, THE Detail_Panel SHALL NOT show the "Next: the rerun" button.

### Requirement 13: Step numbers, never seq numbers

**User Story:** As a developer, I want every number on the page to be a step number I can find in the list, so that I do not have to translate record numbers.

#### Acceptance Criteria

1. THE Finding_Card SHALL name its evidence as "Evidence: step N", with one link per Step, and SHALL NOT repeat a Step that holds more than one cited event.
2. WHEN a cited `seq` is in no Step, THE Finding_Card SHALL show the text "event not in this export" without a number.
3. THE Viewer SHALL show only Step_Numbers in finding cards, step links, the "No findings" line, detail titles, tooltips, accessible names and live-region announcements.
4. THE Viewer SHALL show a `seq` only inside Record_Details.

### Requirement 14: Heart monitor strip

**User Story:** As a developer, I want the strip to fit the panel when the session is short, and to scroll without hiding its labels when it is long, so that I can always read what each beat is.

#### Acceptance Criteria

1. WHILE the Slots at 84 px and a Tail of at least four beats fit the panel, THE Strip SHALL be exactly as wide as the panel and the panel SHALL show no scrollbar.
2. WHILE the Slots and a Tail of four beats fit, THE Slots SHALL grow evenly to share the spare width, up to 132 px each, and the Tail SHALL take the rest. This amends Requirements 4.4 and 4.26.
3. WHILE they do not fit, THE Slots SHALL be 84 px wide, the Tail SHALL be four beats, and the Strip SHALL scroll horizontally.
4. THE Viewer SHALL give the Tick_Labels and the Tail label their own row at the bottom of the Strip, inside the scrolling area and above the scrollbar, so that the scrollbar covers none of them.
5. THE Viewer SHALL draw the Kind_Tag at 11 px, letter-spaced, in the muted colour, and the step number at 13 px.
6. THE Viewer SHALL draw every scrolling box dark and thin: the Strip, the terminal output, the diff, the Detail_Panel and the page. It SHALL set `scrollbar-width: thin`, set `scrollbar-color` from the tokens, and add `::-webkit-scrollbar` rules, and SHALL NOT show a white scrollbar anywhere.
7. WHEN the panel is resized, THE Viewer SHALL redraw the ECG_Line to the new width without replaying the drawing animation.

### Requirement 15: Detail panel

**User Story:** As a developer, I want the detail panel to show what the step did without repeating itself or showing Kiro's wrapper text, and to open on a useful step.

#### Acceptance Criteria

1. THE Detail_Panel SHALL title a guard Step "Step N · Guard · Tell-Tale spoke" and SHALL show the message once, in the quotation. This amends Requirement 6.2.
2. WHEN the Step is a guard Step, THE Detail_Panel SHALL show under the quotation the muted line "Kiro runs this hook when the agent tries to finish. Tell-Tale exits 1 with this message, and Kiro hands it to the agent."
3. WHEN a command or test run `tool_response` has the form "Output:\n…\n\nExit Code: N", THE Detail_Panel SHALL show only the text between as the output, show the exit code only as the chip, and keep the whole `tool_response` under Record_Details.
4. WHEN the `tool_response` does not have that form, THE Detail_Panel SHALL show the text as it is.
5. WHEN a session is loaded or chosen and nothing is selected, THE Viewer SHALL select the most useful Step: for `UNVERIFIED`, the first Step cited by the first finding with severity `error`; for `VERIFIED`, the first Step of the story, or else the last Change_Step; for `NO_CHANGES`, the first Step. When the rule finds no Step, it SHALL select the first Step.
6. THE Detail_Panel SHALL show "Select a step to see what it did." only when the session has no Steps.

### Requirement 16: Facts, header and width

#### Acceptance Criteria

1. WHEN `session.cwd` is `"$PROJECT"`, THE Facts_Grid SHALL show the project value "hidden in this export" in muted italics. The same placeholder inside a path SHALL be shown as it is.
2. WHEN fewer than two sessions are loaded, THE Tools SHALL NOT show the session switch. The sample switch is unaffected.
3. THE Viewer SHALL centre its content with a width of up to 1320 px. This amends Requirement 8.11.

### Requirement 17: Samples

#### Acceptance Criteria

1. THE Viewer SHALL read from `sample/index.json` a list of samples, each with `label`, `description` and `file`, and show the label in the sample switch.
2. WHILE a sample is shown, THE Viewer SHALL show under the header the line "Sample: LABEL. DESCRIPTION".
3. THE file `sample/index.json` SHALL list "Fixed and proven", "Said done, never tested" and "Caught at the door", in that order, with the descriptions given in `design.md`.
4. IF a listed sample file is missing or is not a valid export, THEN THE Viewer SHALL skip it, write a console warning, leave it out of the sample switch and SHALL NOT show an error box.
5. THE Viewer SHALL load the first listed sample that can be read when no `/export.json` is served.

## Amendments (release: links into the viewer)

### Requirement 18: Links

#### Acceptance Criteria

1. WHEN the page address has `?sample=NAME` and no `/export.json` is served, THE Viewer SHALL open the listed sample whose file is `NAME.export.json`. NAME is a file name without `.export.json` (`proven`, `untested`, `caught`).
2. IF NAME matches no readable sample, THEN THE Viewer SHALL open the first readable sample, as it does without the parameter, and show no error.
3. WHEN the page address has the fragment `#step=N` and the loaded session has a step numbered N, THE Viewer SHALL select that step after loading. IF there is no such step, THE Viewer SHALL select the step it would select without the fragment.
4. WHEN a step is selected, THE Viewer SHALL set the fragment to `#step=N` with `history.replaceState`, so no history entry is added. WHEN the shown session is a bundled sample, THE Viewer SHALL also set `?sample=NAME`, and SHALL keep other query parameters.
5. WHEN the page address has `?motion=off`, THE Viewer SHALL show no animation and no transition, exactly as `prefers-reduced-motion: reduce` does.
6. THE Viewer SHALL use NAME only to choose among the files `sample/index.json` lists. It SHALL NOT request a file named by the address.


## Amendments (2026-12-03, guided tour)

A judge opens the public demo with no context and has about a minute. The viewer needs a guided tour that explains, on the real page with a real recorded session, what Tell-Tale is and why the verdict is what it is. This section adds Requirement 19. The same hard limits hold: work stays inside `internal/viewer/`, `docs/` and `README.md`, the content security policy does not change, no inline style, no style attribute, recorded text is shown as text, and nothing is sent anywhere.

### Requirement 19: Guided tour

**User Story:** As a person who has just opened the demo, I want a short walk through one recorded session, so that I understand what the page shows and why the verdict says what it says without reading anything else.

#### Acceptance Criteria

1. THE Viewer SHALL show a "Take the tour" button in the header next to "Open a session file" WHEN at least one of the samples `caught.export.json` and `untested.export.json` is listed for the page (the static demo, and `telltale open` whenever the page lists the bundled samples). THE Viewer SHALL hide the button everywhere else, including `telltale open` with a recording, which lists no sample.
2. WHEN "Take the tour" is pressed, THE Viewer SHALL start the tour at its first step, also while a tour is running.
3. WHEN the page is the static demo, a tour can be started, and no answer is stored, THE Viewer SHALL show a small invitation card that does not cover the verdict: "New here? Take the one-minute tour." with the buttons "Start the tour" and "Not now". THE Viewer SHALL NOT start a tour by itself.
4. THE Viewer SHALL remember the answer (a finished tour, or a dismissed invitation or tour) under one `localStorage` key and show no invitation after it. IF `localStorage` is unavailable or throws, THEN THE Viewer SHALL carry on without remembering.
5. WHEN the address has `?tour=1`, with or without `?sample=`, and a tour can be started, THE Viewer SHALL start the tour after the page has loaded and SHALL NOT show the invitation. WHEN the tour ends, THE Viewer SHALL remove `tour` from the address with `history.replaceState` and keep every other parameter and the fragment.
6. THE tour card SHALL be fixed at the bottom of the window, full width on a narrow window, and not placed next to its target. It SHALL have a step counter ("3 of 9"), a title, one or two plain sentences, and the buttons "Back", "Next" ("Finish" on the last step), "Restart" and "End tour". Its text SHALL be set as text, and it SHALL use classes only.
7. THE Viewer SHALL give the part of the page a step is about a visible outline class and scroll it into view. WHEN `prefers-reduced-motion: reduce` matches or the address has `?motion=off`, THE Viewer SHALL scroll without animation and the outline SHALL not pulse.
8. THE tour SHALL NOT be modal: the rest of the page stays usable and the card does not block a click, a key or a scroll outside itself.
9. THE tour card SHALL be a dialog with `aria-modal="false"`, labelled by its title. WHEN a step opens, focus SHALL move to the title. WHEN Escape is pressed during a tour, THE Viewer SHALL end the tour and return focus to the "Take the tour" button. THE Viewer SHALL announce the step text once through the polite live region `#announce`.
10. THE keys of the keyboard map (arrows, `j`, `k`, `t`, `e`, Home, End) SHALL keep working while focus is outside the card and SHALL do nothing while focus is inside it. Every button SHALL be a `button` element and at least 44 px tall on a touch screen.
11. THE tour SHALL have these steps, in this order, with the titles and meaning below; the texts are in `design.md`.
    a. "What you are looking at": loads "Caught at the door". What Kiro did and what the page is.
    b. "The verdict": outlines the verdict band. What VERIFIED and UNVERIFIED mean.
    c. "The heartbeat": outlines the heart monitor. What a beat is.
    d. "The change": selects the first applied edit and outlines the detail panel.
    e. "Kiro tries to finish": selects the stop before the guard.
    f. "Tell-Tale speaks": selects the guard event.
    g. "The tests run": selects the test run that answered the guard.
    h. "The same bug, never tested": loads "Said done, never tested" and outlines the verdict band and its first finding.
    i. "Try it on your own project": shows four numbered lines as text, `telltale init` (in your project folder), `kiro-cli chat` (ask Kiro for a change), `telltale verdict` and `telltale open`, says that Tell-Tale records from the moment `init` runs and cannot import earlier sessions, and says in a smaller line that a session saved with `telltale export` opens with "Open a session file".
12. THE tour SHALL select steps through the functions a click uses, SHALL find each event in the loaded export (the first applied edit, the stop before the guard, the guard event, the test run the verdict names as the answer or else the first test run after the guard, the first finding) and SHALL NOT hard-code a step number.
13. IF a sample cannot be loaded, or an event a step needs is missing from the export, THEN THE Viewer SHALL leave that step out, and the counter SHALL count only the steps that exist. A step SHALL NOT say what its sample does not show.
14. WHEN "Finish" is pressed, THE Viewer SHALL load "Caught at the door" again, show it as a visitor finds it (the step the page selects on load, no outline, the top of the page) and return focus to "Take the tour".
15. WHEN the visitor chooses another sample, another session, or opens a session file during a tour, THE Viewer SHALL end the tour without moving focus. WHEN the tour is started while a sample is still loading, or "Take the tour" is pressed twice quickly, THE Viewer SHALL show one card or none, never two, and only the latest request SHALL take effect.
16. THE README SHALL carry the line "New here? Take the one-minute tour: https://jacoboi33.github.io/telltale/?tour=1" under "Try it without installing", and `docs/viewer-checklist.md` SHALL list the tour.
