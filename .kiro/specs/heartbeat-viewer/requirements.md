# Requirements Document

## Introduction

The Heartbeat Viewer is the static browser page of Tell-Tale. It loads one export JSON file (schema version 1, produced by `telltale export`, defined in `.kiro/specs/recorder-and-verdict/design.md` and `internal/export/schema.go`) and shows the verdict first, then the session as a heartbeat trace and an evidence list. The agent is the narrator of Poe's "The Tell-Tale Heart" and the recording is the heart: a VERIFIED session ends at rest, an UNVERIFIED session ends with the heart still beating.

The viewer lives in `internal/viewer/` as plain HTML, CSS and JavaScript modules. There is no framework, no build step, no CDN and no network call other than loading export JSON. The same files are embedded in the Go binary for `telltale open` (which serves `/export.json`) and published unchanged as a public demo that loads a bundled sample. This spec covers only the viewer. It does not change the export schema, and it does not touch `internal/viewer/embed.go`.

### Assumptions

These choices were made without a product owner available. Each can be revisited in review.

- A1. The export holds one session. "More than one session" (Requirement 6) means more than one export loaded in the page: several files opened together, or several bundled samples. The server serves a single `/export.json`.
- A2. Bundled samples are listed in `sample/index.json` next to `index.html`, an array of `{"label": string, "file": string}`. This is viewer packaging, not part of the export schema. If it is missing, the viewer falls back to `sample/median-fix.export.json` alone.
- A3. In local mode (served by `telltale open`), the viewer first requests `/export.json`. In every other case it loads the bundled sample. The viewer decides by the result of that request, not by hostname.
- A4. A PermissionRequest event belongs to a step when its `tool_name` and `tool_input` equal those of the step's tool call (deep equality) and its `seq` lies between the step's first and last tool-event `seq`. For an unpaired PreToolUse, the permission must follow the PreToolUse with no other tool event of the same `tool_name` and `tool_input` between them.
- A5. A cancelled edit is a step of kind `edit` whose PostToolUse has `applied` false. The viewer does not parse `tool_response` to decide this.
- A6. A finding's `severity` values are `error`, `warning` and `note`. Findings are shown in the order given by the export.
- A7. Anything the viewer needs that the schema lacks is recorded under "Schema requests" in design.md, not worked around by guessing.

## Glossary

- **Viewer**: The static page in `internal/viewer/` (`index.html`, CSS, JavaScript modules, bundled `sample/` files).
- **Export**: A JSON file with `schema_version` 1 containing `session`, `events`, `pairings` and `verdict`.
- **Event**: One entry of `events` in the Export, identified by `seq`.
- **Step**: One tool call or one lifecycle moment shown by the Viewer. A paired PreToolUse and PostToolUse (per `pairings`) form one Step. An unpaired PreToolUse is a Step marked "no result recorded". An unpaired PostToolUse is a Step marked "no start recorded". Events of `kind` `prompt`, `session_start`, `stop` and `session_end` are each a Step. Events of `kind` `permission` are never Steps.
- **Step_Seqs**: The `seq` numbers of all Events behind a Step, including its owned PermissionRequest events.
- **Beat**: The mark that represents one Step on the Heartbeat_Trace.
- **Heartbeat_Trace**: The ECG-style line, drawn as inline SVG, with one Beat per Step in event order.
- **Evidence_List**: The list under the trace with one row per Step.
- **Finding**: One entry of `verdict.findings`, with `rule_id`, `explanation`, `severity` and `evidence` (a list of `seq` numbers).
- **Verdict_Label**: One of `VERIFIED`, `UNVERIFIED` or `NO_CHANGES`, taken from `verdict.verdict`.
- **Selection**: The single Step currently selected. Every part of the Viewer shows the same Selection.
- **Detail_Panel**: The panel that shows the fields of the selected Step.
- **Unavailable**: A field that is `null` in the Export. The Viewer shows the word "unavailable" in muted style.
- **Sample**: A bundled Export in `sample/`.
- **Local_Mode**: The Viewer served by `telltale open`, where `/export.json` answers.

## Requirements

### Requirement 1: Verdict first

**User Story:** As a developer, I want the page to open on the verdict, so that I know within two seconds whether the agent's "done" was backed by evidence.

#### Acceptance Criteria

1. WHEN an Export is loaded, THE Viewer SHALL show the verdict block above the Heartbeat_Trace and Evidence_List, with the Verdict_Label and `verdict.summary` visible without scrolling at 1280 px and 390 px viewport widths.
2. WHILE the Verdict_Label is `VERIFIED`, THE Viewer SHALL show the text "the heart is at rest" beside the Verdict_Label.
3. WHILE the Verdict_Label is `UNVERIFIED`, THE Viewer SHALL show the text "the heart is still beating" beside the Verdict_Label.
4. WHILE the Verdict_Label is `NO_CHANGES`, THE Viewer SHALL show the plain text "No file was changed" beside the Verdict_Label.
5. THE Viewer SHALL show the Verdict_Label as the plain machine value (`VERIFIED`, `UNVERIFIED` or `NO_CHANGES`) and SHALL distinguish the three values by text and icon shape as well as by colour.
6. WHEN an Export is loaded, THE Viewer SHALL show `session.session_id`, `session.cwd` as the project, `session.first_seen` and `session.last_seen`, each time with its date and its UTC offset.
7. WHEN `verdict.findings` is not empty, THE Viewer SHALL list each Finding with a sequence number starting at 1, its `rule_id`, its `severity`, its `explanation`, and one link per `seq` in `evidence`.
8. WHEN `verdict.findings` is empty, THE Viewer SHALL show the text "No findings".
9. WHEN the user activates an evidence link, THE Viewer SHALL select the Step whose Step_Seqs contain that `seq`.
10. IF an evidence `seq` is contained in no Step, THEN THE Viewer SHALL show that `seq` as plain text marked "event not in this export" and SHALL NOT render it as a link.
11. IF `verdict.verdict` is not one of `VERIFIED`, `UNVERIFIED` or `NO_CHANGES`, THEN THE Viewer SHALL show the received value as text with the note "unknown verdict label" and SHALL continue to show the Heartbeat_Trace and Evidence_List.

### Requirement 2: Heartbeat trace

**User Story:** As a developer, I want the whole session drawn as one heartbeat line, so that I can read the rhythm of the session at a glance.

#### Acceptance Criteria

1. WHEN an Export is loaded, THE Viewer SHALL draw the Heartbeat_Trace as one inline SVG line with exactly one Beat per Step, ordered left to right by the lowest `seq` in each Step's Step_Seqs.
2. THE Viewer SHALL give each Beat a shape by Step type, and the shapes for prompt, read, command, passing test run, failing test run, applied edit, cancelled edit and stop SHALL be pairwise distinguishable in a greyscale rendering.
3. WHEN a Step has `kind` `test_run` and `exit_code` 0, THE Viewer SHALL draw its Beat as a tall clean spike.
4. WHEN a Step has `kind` `test_run` and `exit_code` not equal to 0, THE Viewer SHALL draw its Beat as a tall jagged spike.
5. WHEN a Step has `kind` `test_run` and `exit_code` is Unavailable, THE Viewer SHALL draw its Beat as a tall spike with a gap in its line, distinct from the clean and jagged spikes, and name it "test run, exit code unavailable".
6. WHEN a Step has `kind` `edit` and `applied` true, THE Viewer SHALL draw its Beat as a distinct edit shape, and WHEN `applied` is false, THE Viewer SHALL draw a different shape that shows the edit was cancelled or not applied.
7. THE Viewer SHALL draw each Beat as a focusable `button` element inside the SVG or over it, with an accessible name that states the step number, the step type, and the outcome (for example "Step 3, test run, failed, exit code 1").
8. WHEN the user activates a Beat, THE Viewer SHALL set the Selection to that Step, and the Evidence_List, Detail_Panel, finding links and step controls SHALL show that Selection.
9. WHILE the Verdict_Label is `UNVERIFIED`, THE Viewer SHALL extend the line after the last Beat with a slow repeating pulse.
10. WHILE the Verdict_Label is `VERIFIED` or `NO_CHANGES`, THE Viewer SHALL extend the line after the last Beat as a flat calm line with no pulse.
11. WHILE the user's `prefers-reduced-motion` setting is `reduce`, THE Viewer SHALL show the trailing pulse without movement and SHALL describe it in text beside the trace ("The heart is still beating: the session ended with unproven changes.") or, for the flat line, ("The heart is at rest.").
12. THE Viewer SHALL set the SVG `role` to `group` or `img` with an accessible name and a text description that gives the number of Steps and the Verdict_Label.
13. WHEN the Heartbeat_Trace is wider than its container, THE Viewer SHALL scroll it horizontally within its container, and WHEN the Selection changes, THE Viewer SHALL scroll the selected Beat into view.
14. WHEN a Step is Selected, THE Viewer SHALL mark its Beat with a selection indicator that does not rely on colour alone.

### Requirement 3: Evidence list and step controls

**User Story:** As a developer, I want a list of every step and keyboard controls to move through it, so that I can inspect the evidence without a mouse.

#### Acceptance Criteria

1. WHEN an Export is loaded, THE Viewer SHALL show the Evidence_List under the Heartbeat_Trace with one row per Step in event order, each row showing the step number, the Step_Seqs range, the Step type, the command or path when available, and the outcome.
2. WHEN the user activates a row, THE Viewer SHALL set the Selection to that Step.
3. WHEN the user activates a Finding, THE Viewer SHALL select the first Step that holds one of its evidence `seq` numbers, scroll that row into view, and mark every Beat and row for its evidence Steps with a "finding" marker that names the Finding number.
4. WHEN the user selects another Finding or clears the Finding, THE Viewer SHALL remove the previous Finding's markers.
5. THE Viewer SHALL provide step controls labelled First, Previous, Next, Last, Next test run and Next edit.
6. WHEN the user activates First or Last, THE Viewer SHALL select the first or last Step.
7. WHEN the user activates Previous or Next, THE Viewer SHALL select the adjacent Step, and WHEN no adjacent Step exists, THE Viewer SHALL disable that control and keep the Selection.
8. WHEN the user activates Next test run, THE Viewer SHALL select the next Step after the Selection whose `kind` is `test_run`, and WHEN none exists, THE Viewer SHALL disable the control.
9. WHEN the user activates Next edit, THE Viewer SHALL select the next Step after the Selection whose `kind` is `edit`, and WHEN none exists, THE Viewer SHALL disable the control.
10. WHILE focus is not in a text input or inside the disclosure, THE Viewer SHALL map ArrowRight, ArrowDown and `j` to Next, ArrowLeft, ArrowUp and `k` to Previous, Home to First, End to Last, `t` to Next test run, and `e` to Next edit.
11. THE Viewer SHALL show a visible legend of these keys on the page.
12. WHEN the Selection changes by any means, THE Viewer SHALL scroll the selected row into view and SHALL announce the new Selection through a polite live region (step number, type and outcome).
13. THE Viewer SHALL keep every control reachable and operable by keyboard alone, with a visible focus indicator.

### Requirement 4: Detail panel

**User Story:** As a developer, I want a detail panel for the selected step, so that I can see the command output, the exact edit or the prompt behind it.

#### Acceptance Criteria

1. WHEN a Step of `kind` `command` or `test_run` is Selected, THE Detail_Panel SHALL show the `command` and the `tool_response` text from the PostToolUse, and the `exit_code`.
2. WHEN a Step has `is_cached` true, THE Detail_Panel SHALL show the label "from Go's test cache".
3. WHEN a Step of `kind` `edit` is Selected, THE Detail_Panel SHALL show the `path`, whether the edit was applied, and the `diff` as lines, with each removed line (starting with `-`) and each added line (starting with `+`) marked by a leading symbol and a style that does not rely on colour alone.
4. WHEN a Step of `kind` `edit` is Selected and `diff` is Unavailable, THE Detail_Panel SHALL show "unavailable" in place of the diff.
5. WHEN a Step of `kind` `prompt` is Selected, THE Detail_Panel SHALL show the `prompt` text.
6. WHEN a Step of `kind` `session_end` is Selected, THE Detail_Panel SHALL show `reason`.
7. WHEN a Step of `kind` `read` is Selected, THE Detail_Panel SHALL show the `path` and the `tool_response` text.
8. WHEN a Step has one or more owned PermissionRequest events, THE Detail_Panel SHALL list them in the detail with their `seq` and `arrived_at`.
9. WHEN a Step has an unpaired PreToolUse, THE Detail_Panel SHALL show "no result recorded", and WHEN a Step has an unpaired PostToolUse, THE Detail_Panel SHALL show "no start recorded".
10. THE Detail_Panel SHALL show the Step_Seqs and the `arrived_at` of the first and last Event of the Step.
11. THE Detail_Panel SHALL take `kind`, `command`, `path`, `exit_code`, `applied` and `diff` from the PostToolUse of a paired Step, and from the PreToolUse for any field that is `null` on the PostToolUse and non-null on the PreToolUse.
12. THE Detail_Panel SHALL show the raw `payload` and `tool_input` inside a disclosure element that is closed by default.
13. IF a field that the Step type normally shows is `null` in the Export, THEN THE Detail_Panel SHALL show the word "unavailable" in a muted style, and SHALL NOT show an empty value, a placeholder dash or a guessed value.
14. IF `tool_response` is longer than 20,000 characters, THEN THE Detail_Panel SHALL show the first 20,000 characters and a control that shows the rest, and SHALL state the full length.
15. THE Detail_Panel SHALL show command output, diff and payload in a monospace font with whitespace preserved and long lines scrollable horizontally.

### Requirement 5: Story in three clicks

**User Story:** As a developer, I want to follow the story failing test, edit, passing rerun in three clicks from the verdict, so that I can see how the agent got to its result.

#### Acceptance Criteria

1. WHEN the Verdict_Label is `VERIFIED` and the Export contains a failing test run Step followed by an applied edit Step followed by a passing test run Step, THE Viewer SHALL show a "Follow the story" control in the verdict block that selects the first failing test run Step.
2. WHEN a failing test run Step is Selected and an applied edit Step exists after it, THE Detail_Panel SHALL show a link "Next: the edit" that selects the first applied edit Step after the Selection.
3. WHEN an applied edit Step is Selected and a test run Step exists after it, THE Detail_Panel SHALL show a link "Next: the rerun" that selects the first test run Step after the Selection.
4. WHEN a test run Step is Selected and no later applied edit exists, THE Detail_Panel SHALL show no "Next: the edit" link.
5. WHEN the Verdict_Label is `UNVERIFIED` and a Finding exists, THE Viewer SHALL show a "Follow the story" control that selects the first Step of the first Finding's evidence, and the Detail_Panel SHALL show the same "Next" links as in criteria 2 and 3 where their targets exist.
6. WHEN the user starts at the verdict and activates "Follow the story", then "Next: the edit", then "Next: the rerun" on the `median-fix` Sample, THE Viewer SHALL have selected the Steps with `seq` 5, 10 and 13 in that order (three activations).
7. IF the Export has no failing test run Step, THEN THE Viewer SHALL hide the failing-test form of the "Follow the story" control and SHALL keep the controls of Requirement 3 available.

### Requirement 6: Session picker

**User Story:** As a developer, I want to pick between sessions when more than one is loaded, so that I can compare recordings without reloading the page.

#### Acceptance Criteria

1. WHILE more than one Export is loaded, THE Viewer SHALL show a session picker that lists each session by `session_id`, Verdict_Label and `first_seen`.
2. WHILE exactly one Export is loaded, THE Viewer SHALL hide the session picker.
3. WHEN the user chooses a session in the picker, THE Viewer SHALL replace the verdict block, Heartbeat_Trace, Evidence_List and Detail_Panel with those of the chosen session and SHALL reset the Selection to none.
4. WHEN the user opens several Export files at once, THE Viewer SHALL load all valid files and list them in the picker in the order given by `session.first_seen`, oldest first.
5. WHEN two loaded Exports have the same `session_id`, THE Viewer SHALL list both and distinguish them by `exported_at` and file name.
6. IF one of several opened files is invalid, THEN THE Viewer SHALL load the valid files and SHALL show the error for each invalid file by file name (Requirement 9).
7. THE session picker SHALL be operable by keyboard and SHALL have an accessible name.

### Requirement 7: Safety and read-only replay

**User Story:** As a developer, I want the viewer to show recordings safely and read-only, so that opening a hostile or odd session cannot run anything.

#### Acceptance Criteria

1. THE Viewer SHALL insert every string from an Export (prompt, command, tool response, diff, path, payload, reason, finding explanation, session id, cwd, file name) into the page as text, using `textContent` or an equivalent that does not parse markup.
2. THE Viewer SHALL NOT use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` or string arguments to `setTimeout` or `setInterval`.
3. THE Viewer SHALL include a Content-Security-Policy `meta` tag in `index.html` that allows scripts and styles from the same origin only, and that sets `default-src 'none'` with only `script-src 'self'`, `style-src 'self'`, `connect-src 'self'` and `img-src 'self'` added, and that disallows inline scripts and inline styles.
4. THE Viewer SHALL NOT make any network request other than loading `/export.json`, `sample/index.json` and files under `sample/` from its own origin.
5. THE Viewer SHALL NOT run, resend, or contact anything named in a recording; commands, URLs and paths in an Export are shown as text and are not turned into links.
6. WHEN the user opens a local file, THE Viewer SHALL read it in the browser with the File API and SHALL NOT upload it.
7. THE Viewer SHALL set SVG text and attributes derived from an Export by DOM methods that treat values as text or attribute values, and SHALL NOT build SVG from concatenated strings.
8. WHERE an Export has `sanitized` false, THE Viewer SHALL show a note "This export is not sanitized and may contain paths and secrets" near the session details.
9. WHERE an Export has `sanitized` true, THE Viewer SHALL show the `redactions` count in the session details.

### Requirement 8: Look and legibility

**User Story:** As a developer, I want the page to look like the story it is named after and still be easy to read, so that the theme helps me understand the session.

#### Acceptance Criteria

1. THE Viewer SHALL use a dark, candle-lit palette with floorboard and old-paper surfaces built only from CSS gradients, CSS borders and inline SVG.
2. THE Viewer SHALL set headings in a typewriter-style system font stack and evidence (commands, output, diffs, payload, seq numbers) in a monospace system font stack.
3. THE Viewer SHALL load no web font files, no image files and no external stylesheets.
4. THE Viewer SHALL show at most one epigraph line, and that line SHALL read exactly "It is the beating of his hideous heart!".
5. THE Viewer SHALL give all text a contrast ratio of at least 4.5:1 (3:1 for large text) against its background, and SHALL give all interactive component boundaries, focus indicators and Beat shapes a contrast ratio of at least 3:1.
6. THE Viewer SHALL show a visible focus indicator at least 2 px thick on every focusable element.
7. WHILE the user's `prefers-reduced-motion` setting is `reduce`, THE Viewer SHALL show no animation or transition that moves, flickers or fades content.
8. THE Viewer SHALL lay out without horizontal page scroll and without clipped text at viewport widths of 1280 px and 390 px.
9. WHILE the viewport is narrower than 700 px, THE Viewer SHALL stack the Evidence_List and the Detail_Panel in one column, and the Heartbeat_Trace SHALL scroll horizontally within its own container.
10. THE Viewer SHALL convey every state (verdict, Beat type, selection, finding marker, diff line type) by text or shape in addition to colour.
11. THE Viewer SHALL keep Unavailable values distinguishable by the word "unavailable" and a muted style whose contrast ratio is at least 4.5:1.
12. THE Viewer SHALL use the lang attribute `en` on the document and a meaningful `title` that includes the Verdict_Label of the loaded session.

### Requirement 9: Loading states and errors

**User Story:** As a developer, I want clear messages when a file cannot be shown, so that I know what to do next.

#### Acceptance Criteria

1. IF no Export is available (the `/export.json` request fails and no Sample loads), THEN THE Viewer SHALL show the message "No session loaded" with the instructions "Run `telltale export` and open the file here, or run `telltale open`", and SHALL show the file picker and drop area.
2. IF a file is not valid JSON, THEN THE Viewer SHALL show "This file is not valid JSON" with the file name and the parse error message, and SHALL keep any previously loaded session on screen.
3. IF a file is valid JSON but lacks `schema_version`, `session`, `events` or `verdict`, THEN THE Viewer SHALL show "This file is not a Tell-Tale export" with the names of the missing members.
4. IF `schema_version` is a number other than 1, THEN THE Viewer SHALL show "Unsupported export version N" with the version found and the version supported (1), and the instruction "Export again with a matching telltale version".
5. IF `schema_version` is present but is not a number, THEN THE Viewer SHALL show "This file is not a Tell-Tale export".
6. IF `events` is an empty array, THEN THE Viewer SHALL show "This session has no events" with the session id, and the instruction "Record a session with the Tell-Tale hooks, then export it", and SHALL NOT draw a Heartbeat_Trace.
7. IF an Event has a `kind` the Viewer does not know, THEN THE Viewer SHALL treat it as a Step of type "other" with a neutral Beat and show its `hook_event_name`.
8. IF a `pairings` entry names a `seq` that is not in `events`, THEN THE Viewer SHALL ignore that entry and SHALL show a warning "N pairing(s) ignored" in the session details.
9. IF `events` is not ordered by ascending `seq` or contains a duplicate `seq`, THEN THE Viewer SHALL show "This export has events out of order or repeated" and SHALL NOT show a session.
10. WHILE an Export is loading, THE Viewer SHALL show "Loading session" in a live region.
11. THE Viewer SHALL show every error message in a region with `role` `alert` and SHALL NOT show a blank page for any of these conditions.

### Requirement 10: Bundled samples and opening files

**User Story:** As a visitor to the public demo, I want the page to work with nothing installed, so that I can try Tell-Tale from a link.

#### Acceptance Criteria

1. WHEN the Viewer starts and `/export.json` does not answer with a valid Export, THE Viewer SHALL load `sample/median-fix.export.json` from the same origin and show it.
2. WHEN the Viewer starts in Local_Mode and `/export.json` answers with a valid Export, THE Viewer SHALL show that Export and SHALL NOT load a Sample first.
3. WHERE `sample/index.json` lists more than one Sample, THE Viewer SHALL show a Sample switch that lists each Sample by `label`, and WHEN the user chooses one, THE Viewer SHALL load and show it.
4. THE Viewer SHALL provide a file picker that accepts one or more `.json` files, and a drop area that accepts the same files by drag and drop, and the file picker SHALL be operable by keyboard.
5. WHEN the user opens a valid Export by file picker or drop, THE Viewer SHALL show it and SHALL reset the Selection to none.
6. WHEN the Viewer shows a Sample, THE Viewer SHALL label it "Sample session" so that it is not mistaken for the user's own recording.
7. THE Viewer SHALL load every asset by a relative URL, so that the same files work when served at the root by `telltale open`, from a sub-path on a static host, and from a local directory over `file:` where the browser allows module loading.
8. THE Viewer SHALL work without JavaScript errors in current releases of Firefox, Chrome and Safari.
9. THE Viewer SHALL load the `median-fix` Sample and show the Verdict_Label `VERIFIED` and 0 findings, with the Heartbeat_Trace showing 8 Beats (15 events, minus 3 PermissionRequest events, minus 4 merged Pre/Post pairs).
10. FOR ALL valid Exports, loading an Export, building its Steps and then listing the Step_Seqs of every Step SHALL produce each `seq` of `events` exactly once (partition property).
