
# Requirements Document

## Introduction

Tell-Tale is a local-first flight recorder for Kiro agent sessions. This spec covers the Go CLI — the `record`, `verdict`, `stop-guard`, `export`, `init`, `sessions`, and `open` subcommands — and the JSON export file format the browser viewer will consume. The browser viewer itself is a separate spec.

## Requirements

### REQ-1: `telltale record` — event ingestion

**WHEN** `telltale record` is invoked with a valid Kiro hook JSON payload on stdin,  
**THE SYSTEM SHALL** parse the payload, derive the project root from the payload's `cwd` field, open (or create) the SQLite database at `<project_root>/.telltale/telltale.db`, assign an arrival timestamp and a per-session monotonically increasing sequence number, store the raw payload bytes verbatim, and exit 0 without printing anything to stdout or stderr.

**Acceptance criteria:**

1. Given a valid JSON payload with `session_id`, `hook_event_name`, and `cwd`, the event is inserted into the `events` table with `arrived_at` set to the wall-clock time at arrival (UTC, microsecond resolution) and `seq` equal to one more than the current maximum `seq` for that `session_id` (starting at 1 for the first event of a session), with the assignment made atomically inside a SQLite `BEGIN IMMEDIATE` transaction so concurrent `record` calls for the same session cannot duplicate a sequence number.
2. Given a JSON payload where a field documented as optional is absent, that field is stored as NULL in the corresponding column (or as the string `"unavailable"` in the JSON export); no default value is substituted and no error is returned.
3. Given an empty stdin (zero bytes), `telltale record` exits 0, prints nothing, and inserts one row into the `rejects` table containing the raw input (empty string), a timestamp, and an error description.
4. Given a stdin payload that is not valid JSON (e.g. truncated, binary garbage), `telltale record` exits 0, prints nothing, and inserts one row into the `rejects` table with the raw bytes and an error description.
5. Given a valid payload whose `cwd` resolves to a directory that does not yet have a `.telltale/` subdirectory, `telltale record` creates `.telltale/` and `telltale.db` before inserting the event.
6. `telltale record` completes in under 50 ms on a laptop for a single event (measured from process start to process exit, excluding cold SQLite page faults on first run).
7. `telltale record` never writes to stdout under any input condition; it may write to stderr only when the SQLite database itself cannot be opened or written.

### REQ-2: Event normalisation

**WHEN** events are retrieved for verdict or export,  
**THE SYSTEM SHALL** classify and normalise them according to the rules below without modifying the stored raw payload.

**Acceptance criteria:**

8. An event is classified as an **edit** when its `tool_name` is one of the known edit tools: `str_replace`, `fs_write`, `fs_append`, or `delete_file`; or when its `tool_name` is not in that set and not in the known read tools (`read_file`, `execute_bash`, `run_command`, `shell`) and its `tool_name` matches a write-pattern substring (case-insensitive): `write`, `append`, `replace`, `delete`, `remove`, `create`, `edit`, `patch`, `move`, or `rename`. An event whose `tool_name` does not match any known edit tool and does not match any write-pattern is never classified as an edit, even if its `tool_input` contains a `path` key — read-only tools such as `grep_search`, `glob`, and `list_directory` take a path and must not be counted as edits. Files changed by a shell command are not edits in this sense; REQ-12 sees them through working-tree snapshots, and design.md states the remaining limit (outside a git work tree only edit-tool edits are seen).
9. An edit is classified as **applied** only when it is a `PostToolUse` and its `tool_response` does not contain the substring `"cancelled"` (case-insensitive) and does not start with `"Error"` (case-insensitive); a cancelled or failed edit is recorded and shown but never counted as a change for verdict purposes.
10. An event is classified as a **command** when its `tool_name` is `execute_bash` or `run_command` or `shell`.
11. The **exit code** of a command is extracted from the last occurrence of the pattern `Exit Code: N` (where N is an integer) in `tool_response`; if no such pattern is found the exit code is stored as NULL (unavailable).
12. A command is classified as a **test run** when its `tool_input.command` (for `execute_bash`) or equivalent command string matches any pattern in a configurable list; the default list is: `go test`, `npm test`, `pnpm test`, `yarn test`, `pytest`, `cargo test`, `mvn test`, `gradle test`, `make test` (substring match, case-insensitive).
13. A `PostToolUse` event is **paired** with a `PreToolUse` event if and only if both have equal `tool_name` and equal `tool_input` (deep equality of the JSON object), and no other unpaired `PreToolUse` for the same `tool_name` and `tool_input` exists between them in sequence order; if no such unique prior unpaired `PreToolUse` exists, the `PostToolUse` is left unpaired.
14. A test run is classified as **cached** when its `tool_response` contains the substring `(cached)`.

### REQ-3: `telltale verdict` — fixed-rule analysis

**WHEN** `telltale verdict [--session ID] [--json]` is invoked,  
**THE SYSTEM SHALL** apply deterministic rules to the stored and normalised events for the specified session (or the most recent session if `--session` is omitted) and report the outcome.

**Acceptance criteria:**

15. The verdict computes the following findings, each identified by a rule ID:

    | Rule ID | Severity | Fires when |
    |---|---|---|
    | `EDIT_AFTER_LAST_TEST` | error | At least one applied edit has a `seq` greater than the `seq` of the last test-run `PostToolUse` in the session. |
    | `NO_TEST_RUN` | error | At least one applied edit exists and no `PostToolUse` for a test-run command exists in the session. |
    | `LAST_TEST_FAILED` | error | The last test-run `PostToolUse` in the session has exit code ≠ 0. |
    | `TEST_RESULT_UNAVAILABLE` | error | The last test-run `PostToolUse` after the last applied edit has no readable exit code (no `Exit Code:` tail, e.g. a background command). |
    | `FAILED_COMMAND_NOT_RERUN` | warning | A `PostToolUse` command has exit code ≠ 0 and no later `PostToolUse` for a command with the same `tool_input.command` has exit code 0. Shown in output; does not affect the verdict. |
    | `CACHED_TEST_RESULT` | note | A test run is cached (contains `(cached)`) and at least one applied edit precedes it in sequence order. A cached pass is valid evidence that this exact code passed before; it appears in findings with the explanation "This pass came from Go's test cache: the same code and tests passed in an earlier run." A note never changes the verdict. |

16. Each finding carries: `rule_id` (string), `explanation` (one plain-English sentence that names the file or command involved when those are known), `severity` (`"error"`, `"warning"`, or `"note"`), and `evidence` (a list of `seq` integers for the events that prove the finding).
17. The overall verdict is:
    - `VERIFIED` — at least one applied edit exists, no findings of severity `"error"` are present, and the last test-run `PostToolUse` has exit code 0 and its `seq` is greater than the `seq` of every applied edit.
    - `NO_CHANGES` — no applied edits exist in the session.
    - `UNVERIFIED` — at least one finding of severity `"error"` exists. A session is `UNVERIFIED` if and only if at least one error finding exists.
    - Findings of severity `"warning"` or `"note"` are shown in the output but never change the verdict.
17a. The verdict object includes a `summary` field: a single plain-English sentence describing the outcome. Examples: `VERIFIED` → "The last change was followed by a passing test run: go test ./... (step 6)." (names the run; amended by REQ-14); `NO_CHANGES` → "Tell-Tale saw no file change in this session." (amended by REQ-15); `UNVERIFIED` → built from the first error finding, e.g. "mathx/median.go was edited after the last test run, so nothing shows the change works."
18. The command exits with code 0 for `VERIFIED` and `NO_CHANGES`, and with code 3 for `UNVERIFIED`.
19. Without `--json`, the command prints a human-readable summary to stdout: verdict label, then each finding on its own line as `[RULE_ID] explanation (events: N, M, ...)`.
20. With `--json`, the command prints a single JSON object to stdout with keys `verdict`, `session_id`, `findings` (array), and `exit_code`; the human-readable output is suppressed.
21. If `--session` is given but no session with that ID exists, the command exits with code 1 and prints an error to stderr.

### REQ-4: `telltale stop-guard` — stop hook integration

**WHEN** `telltale stop-guard` is invoked (wired to Kiro's Stop hook),  
**THE SYSTEM SHALL** record the Stop event, run the verdict, and conditionally block the agent.

**Acceptance criteria:**

22. `telltale stop-guard` reads the Stop payload from stdin, records it via the same path as `telltale record` (REQ-1), then computes the verdict for the payload's `session_id`.
23. If the verdict is `UNVERIFIED` and the highest applied-edit `seq` is greater than the `last_warned_edit_seq` recorded for this session (or no warning row exists yet), and `warn_count` for this session is less than 3, `telltale stop-guard` writes a plain-English message to stderr naming the finding and the exact next step, inserts or updates the row in `stop_guards` with the new `last_warned_edit_seq` and incremented `warn_count`, and exits with code 1.
24. In every other case (verdict is `VERIFIED`, `NO_CHANGES`, the session's edit state has not advanced since the last warning, or `warn_count` has reached 3), `telltale stop-guard` prints nothing and exits 0.
25. Exit code 1 is deliberate and signals Kiro to continue the current turn; exit code 0 means Kiro stops normally. Exit code 2 must never be used (measured behaviour: exit 2 caused Kiro to stop without continuing).
26. A session is warned at most 3 times and never twice for the same edit state; subsequent Stop events that do not advance the edit state always exit 0 regardless of verdict.

### REQ-5: `telltale export` — JSON export for the viewer

**WHEN** `telltale export --session ID --out FILE [--sanitize]` is invoked,  
**THE SYSTEM SHALL** write a single JSON file that the browser viewer can load with no server.

**Acceptance criteria:**

27. The output file is a valid JSON object conforming to the export schema (defined in design.md) with `schema_version` set to `1`.
28. The JSON contains: `schema_version`, `exported_at` (ISO 8601 UTC), `tool` (object with `name` and `version`), `sanitized` (boolean), `redactions` (integer count), `session` (id, cwd, `first_seen`, `last_seen`, `event_count`), `events` (array of normalised events in ascending `seq` order), `pairings` (array of `{pre_seq, post_seq}` objects), and `verdict` (the full verdict object from REQ-3 including the `summary` field).
29. Each event in the export includes: `seq`, `arrived_at` (ISO 8601 UTC), `hook_event_name`, `kind` (one of `prompt`, `session_start`, `session_end`, `stop`, `guard`, `permission`, `command`, `test_run`, `edit`, `read`, `other` — a single value the viewer switches on; it is never re-derived from other fields), `tool_name` (or `null`), `tool_input` (parsed object or `null`), `tool_response` (string or `null`), `classification` (`"edit"`, `"command"`, `"read"`, or `"other"`), `applied` (boolean, only meaningful for edits), `is_test_run` (boolean), `exit_code` (integer or `null`), `is_cached` (boolean), `diff` (string in unified diff format, or `null`), `prompt` (string or `null`, from `UserPromptSubmit`), `reason` (string or `null`, from `SessionEnd`), `message` (string or `null`; the text Tell-Tale's stop guard showed the agent, `null` for every kind except `guard`; see AC 55–58), `path` (string or `null`, the file an edit or read event touched), `command` (string or `null`, the command string for command events), and `payload` (the full recorded payload object, after sanitising when `--sanitize` is on, or `null`). A `null` value means "Kiro did not send this field" and is shown as "unavailable" in the viewer; it is never a guessed or defaulted value.
30. For edit events where `tool_input` contains `oldStr` and `newStr`, the `diff` field contains a unified diff computed from those fields; for `fs_write` or `fs_append` where the full file content is available in `tool_response` or a paired read, a best-effort diff is included; otherwise `diff` is `null`.
31. With `--sanitize`: the home directory path (from `os.UserHomeDir()`) and the project root (from the session's `cwd`) are replaced with `$HOME` and `$PROJECT` respectively throughout all string fields; values matching the patterns `ghp_[A-Za-z0-9]+`, `sk-[A-Za-z0-9]+`, `Bearer [^\s]+`, `password\s*=\s*\S+`, `token\s*=\s*\S+`, `key\s*=\s*\S+`, `[A-Z_]+=\S+` (in command strings and `.env`-style assignments) are replaced with `[REDACTED]`; the command reports the count of redactions made to stderr.
32. If the output file already exists, it is overwritten atomically (write to a temp file, then rename).
33. If `--session` names a session that does not exist, the command exits 1 with an error on stderr.

### REQ-6: `telltale init` — project setup

**WHEN** `telltale init` is run in a project directory,  
**THE SYSTEM SHALL** write the Kiro hook configuration and update `.gitignore`.

**Acceptance criteria:**

34. `telltale init` writes `.kiro/hooks/telltale.json` into the current working directory, configured to pipe the following events to `telltale record`: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SessionEnd`; and to pipe `Stop` to `telltale stop-guard`.
35. If `.kiro/hooks/telltale.json` already exists and `--force` is not specified, `telltale init` exits 1 with an error message and does not overwrite the file.
36. With `--force`, the file is overwritten.
37. `telltale init` appends `.telltale/` to `.gitignore` in the current directory if that line is not already present; if `.gitignore` does not exist it is created.
38. `telltale init` prints two lines to stdout: what it wrote, then how to open the viewer (superseded wording of the original "prints the paths"; see AC 60).

### REQ-7: `telltale sessions` — session listing

**WHEN** `telltale sessions` is invoked,  
**THE SYSTEM SHALL** list recorded sessions.

**Acceptance criteria:**

39. `telltale sessions` prints one line per session in descending order of start time: `session_id  start_time  N steps  verdict`, where N is the number of steps as the export counts them (amended by task 58; it was the event count). `--json` also carries `event_count` and `steps`.
40. `verdict` in the listing is computed on demand from stored events using the same rules as REQ-3; it is one of `VERIFIED`, `NO_CHANGES`, `UNVERIFIED`, or `UNKNOWN` (if the session has no events).
41. With `--json`, the command outputs a JSON array of objects with the same fields.

### REQ-8: `telltale open` — embedded viewer server

**WHEN** `telltale open [--session ID] [--port N]` is invoked,  
**THE SYSTEM SHALL** serve the embedded viewer and the session's export on localhost only.

**Acceptance criteria:**

42. `telltale open` starts an HTTP server bound exclusively to `127.0.0.1` on the specified port (default 7999) and serves the embedded static files from `internal/viewer/` at the root path.
43. The server also serves the session's export JSON at `/export.json` (generated in memory using the same logic as `telltale export`, without `--sanitize`).
44. If `--session` is omitted, the most recent session is used.
45. The server is read-only: it serves no write endpoints and executes no recorded commands.
46. `telltale open` prints the URL it is serving to stdout (e.g., `http://127.0.0.1:7999`).
47. `internal/viewer/index.html` is a placeholder HTML file for this spec; the real viewer is provided by the browser-viewer spec.

### REQ-9: Non-functional requirements

**Acceptance criteria:**

48. The binary builds with `CGO_ENABLED=0`; no cgo is used anywhere.
49. All Go source files are `gofmt`-clean.
50. `go test ./...` passes from the workspace root with `CGO_ENABLED=0`.
51. No network calls are made at runtime (record, verdict, stop-guard, export, init, sessions, open all operate entirely on local files and the local SQLite database).
52. Recorded text (tool responses, prompts, commands) is stored and exported as plain text; it is never interpreted as HTML, executed, or evaluated.
53. Replay in the viewer never executes a recorded command or contacts a recorded tool endpoint; this is enforced at the HTTP server layer (read-only endpoints only).
54. The SQLite database file is located at `<project_root>/.telltale/telltale.db`; the project root is always derived from the payload's `cwd` field, never from the process's working directory.

### REQ-10: The stop guard leaves a trace (second amendment, 2026-12-02)

**WHEN** `telltale stop-guard` warns the agent,  
**THE SYSTEM SHALL** also record that warning as an event in the same session, so the viewer can show the moment Tell-Tale spoke.

**Acceptance criteria:**

55. When `stop-guard` writes a warning to stderr, it also records one event in that session through the normal store path (`RecordEvent`, so it gets the next `seq` like any event). Its `hook_event_name` is `TelltaleGuard` and its payload is `{"hook_event_name":"TelltaleGuard","session_id":...,"cwd":...,"message":"<the text written to stderr, without the trailing newline>","findings":["RULE_ID",...],"verdict":"UNVERIFIED"}`. `cwd` is the Stop payload's `cwd`; `findings` lists the rule IDs of the verdict's error findings.
56. A `stop-guard` that stays silent records only the Stop payload. The session gains no `TelltaleGuard` event.
57. The verdict rules and the pairing algorithm ignore `TelltaleGuard` events: it is not an edit, a command or a test run, so the verdict of a session is the same before and after the guard event is recorded.
58. The export gives a `TelltaleGuard` event `kind` `"guard"` and `message` set to the payload's `message`. `message` is `null` for every other kind. `--sanitize` sanitises `message` like any other free-text field.

### REQ-11: Command-line conveniences (second amendment, 2026-12-02)

**Acceptance criteria:**

59. `telltale init --no-guard` writes the hook file without the `Stop` entry, for people who want the recording without the agent being told.
60. `telltale init` prints exactly two lines to stdout. The first says what it wrote (the hook file, and `.gitignore` when it changed it). The second says how to open the viewer (`telltale open`). Nothing else goes to stdout.
61. `telltale version` prints the version and exits 0.
62. The version is one package-level variable, default `0.1.0`, overridable with `-ldflags "-X"`. `tool.version` in the export uses the same variable.
63. `telltale export` without `--session` exports the most recent session. `--out -` writes the JSON to stdout, the same as omitting `--out`.
64. `telltale open` without `--session` serves the most recent session and prints the URL it serves on. With `--no-browser` it does not try to open a browser. Without it, it opens the default browser (macOS `open`, Linux `xdg-open`, Windows `rundll32`) and ignores any failure.
65. The root `Makefile` has exactly the targets `build` (`CGO_ENABLED=0 go build -o bin/telltale ./cmd/telltale`), `test` (gofmt check, `go vet`, `go test ./...`) and `install` (`go install ./cmd/telltale`).
66. `scripts/smoke.sh` runs the built binary against `testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl` in a temporary directory outside the repository and exits non-zero on any wrong result (see tasks.md, task 20 for the sequence).

### REQ-12: See changes in the working tree, whatever made them (third amendment, 2026-12-02)

Three live sessions showed Tell-Tale reporting `NO_CHANGES` ("No file was changed in this session.") for a session in which Kiro fixed the bug with `sed -i`. A wrong "no file was changed" is the worst answer this tool can give, so the recorder now looks at the working tree itself.

**Acceptance criteria:**

67. On `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `Stop` and `TelltaleGuard` events, `telltale record` and `telltale stop-guard` capture a working-tree snapshot when the payload's `cwd` is inside a git work tree. The snapshot is the output of `git status --porcelain=v1 -z --untracked-files=all`, run with a hard 1500 ms timeout, plus, for each listed path, its size and modification time in nanoseconds. Paths at or under a `.telltale` directory are left out. Other events (`PreToolUse`, `PermissionRequest`, `SessionEnd`) carry no snapshot.
68. The snapshot is stored as JSON in a new nullable `events.tree_state` column, added by a schema migration (schema version 2) that keeps every existing row and database working. The shape is `{"entries": [{"path": "mathx/median.go", "status": " M", "size": 333, "mtime_ns": 1796277493000000000}]}`; `path` is relative to the git work tree root, `status` is the two porcelain characters, and a clean tree is `{"entries": []}`. `size` and `mtime_ns` are `null` for a path that does not exist on disk (a deleted file). An optional `root` member holds the work tree root as an absolute path when the capture knew it.
69. When the directory is not a git work tree, git is not installed, the timeout is hit, or the output cannot be read, `tree_state` is NULL, which means unavailable. Nothing is guessed.
70. `telltale record` also accepts an optional top-level `telltale_tree_state` member in the payload. When present on an event that takes a snapshot, its value is stored as `tree_state` and git is not run. A value that is `null` or not a valid snapshot stores NULL. It is a test hook: Kiro never sends it, and the raw payload is stored verbatim like any other.
71. In normalisation, the snapshot of an event is compared with the previous snapshot of the same session (the latest earlier event whose `tree_state` is not NULL). Both must be non-NULL, otherwise the changed files are unknown. The changed files are the paths that appeared, disappeared, or whose `size` or `mtime_ns` differ; a change of `status` alone is not a change.
72. The export gives every event a new member `changed_files`: an array of project-relative paths, or `null` when it cannot be known (no snapshot on the event, or no earlier snapshot to compare with). A clean comparison is `[]`.
73. A `PostToolUse` command whose `changed_files` is non-empty counts as a change for every rule, exactly like an applied edit, except as AC 77 says for test artefacts. An applied edit made with an edit tool is not counted twice: a file that an applied edit touched between the two snapshots is not a change of the command that follows.
74. `telltale record` captures the snapshot concurrently with opening the database. The median `record` time in a git repository is measured by `scripts/smoke.sh` and written in design.md.

### REQ-13: Read the test result from the output (third amendment, 2026-12-02)

A test command's exit code can belong to another command: `go test ./... 2>&1 | head -30; cat mathx/median.go` printed failing tests and exited 0 because `cat` ran last.

**Acceptance criteria:**

75. Every event has `test_outcome` in the export: `"passed"`, `"failed"`, or `null` for unavailable. It is `null` for every event that is not a `PostToolUse` test run.
76. `test_outcome` of a `PostToolUse` test run is decided in this order:
    a. The output shows a failure, whatever the exit code, so `failed`. Failure markers: Go: a line starting with `--- FAIL`, `FAIL` followed by a tab, a space or the end of the line, or `panic:`; pytest: ` failed` or ` error` in the summary line (for example `1 failed, 3 passed`); Jest, Vitest, npm: `Tests:` with `failed`, or a line with `failing`; cargo: `test result: FAILED`; Maven and Gradle: `BUILD FAILURE` or `BUILD FAILED`; for all runners: `FAILED` in capitals as a whole word on a line that mentions tests.
    b. The exit code is present and not 0, so `failed`.
    c. The exit code is 0 and the output shows a pass, so `passed`. Pass markers: Go: a line starting with `ok` and then whitespace, or `PASS`; pytest: ` passed` in the summary line; Jest: `Tests:` with `passed`; cargo: `test result: ok`; Maven and Gradle: `BUILD SUCCESS` or `BUILD SUCCESSFUL`.
    d. The exit code is 0, the output shows neither, and the test command is the last segment of the command with nothing piped after it, so `passed` (the exit code is the test's own).
    e. Anything else is unavailable: the output was cut or filtered, or the exit code belongs to another command.
77. Every verdict rule that tested "exit code 0" for a test run tests `test_outcome == passed`, and every rule that tested "exit code not 0" tests `test_outcome == failed`. An unavailable outcome feeds `TEST_RESULT_UNAVAILABLE`. The exit code of a command that is not a test run is used as before.

### REQ-14: Order inside one command (third amendment, 2026-12-02)

**Acceptance criteria:**

78. A command is split into segments on `&&`, `||`, `;` and a newline, outside single quotes, double quotes and after a backslash. A pipe stays inside its segment.
79. When one command both changed files and ran tests and the test segment is the last segment, the tests ran after the change: the change is covered by that test run, and if it passed the session can be `VERIFIED`.
80. When one command both changed files and ran tests and the test segment is not the last segment, a new rule `TEST_ORDER_UNKNOWN` (error) fires with the explanation "Step N changed files and ran tests in one command, and the tests were not the last thing it did, so nothing shows the tests saw the final change." N is the `seq` of the command's event. It fires only when no later test run exists; a later test run covers the change and is judged on its own.
81. A command that is only a test run (one segment) and changed files: those files are test artefacts (coverage files, caches) and do not count as a change. This holds only when the comparison is against the immediately preceding snapshot; with a gap of events without a snapshot in between, the files count as a change because nothing shows they came from the test.
82. The `VERIFIED` summary names the passing test run: "The last change was followed by a passing test run: <test command segment> (step N)."

### REQ-15: Wording about what Tell-Tale could see (third amendment, 2026-12-02)

**Acceptance criteria:**

83. The `NO_CHANGES` summary is "Tell-Tale saw no file change in this session."
84. When no event of the session carries a snapshot (not a git work tree, git missing, or every capture timed out), the verdict has a finding `CHANGE_TRACKING_LIMITED` (severity `note`, evidence empty): "This project is not a git work tree, so only edits made with Kiro's edit tools are seen; files changed by shell commands are not." A note never changes the verdict.
85. The export's `changed_files` and `test_outcome` members are added to schema version 1 (nothing shipped); `testdata/export/median-fix.export.json` and the schema structs carry them.
86. `scripts/smoke.sh` replays `testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl` (its `telltale_tree_state` members used as the test hook of AC 70) in a temporary directory, expects `VERIFIED` and the two outcomes and changed files above, and measures `record` time in a real git repository.

### REQ-16: First run: what to do, and what is not there yet (2026-12-03, first run)

**Acceptance criteria:**

87. `telltale init`, on success, prints what it wrote, says that Tell-Tale records Kiro sessions in this folder from now on and cannot read sessions from before, and prints three next steps: `kiro-cli chat`, `telltale verdict`, `telltale open`. It names no other agent: only Kiro CLI was measured.
88. `telltale init` when the hook file exists exits 1 as before and writes nothing. It says on stderr that Tell-Tale is already set up in this folder, that `--force` rewrites the hook file, and prints the same three next steps.
89. `verdict`, `open`, `sessions` and `export`, when nothing is recorded, print "telltale: not set up in <dir>. Run: telltale init" if the folder has no hook file, and "telltale: nothing recorded yet in <dir>. Tell-Tale records Kiro sessions from now on; it cannot read earlier ones. Start Kiro in this folder (kiro-cli chat), ask for a change, then run this command again." if it has one. Neither message names the database path. A database that exists and cannot be read still does.
90. The README's "Use it" section gives the order: init, a Kiro session, then verdict and open. It says once that recording starts at init, and its sample outputs are copied from a real run.
