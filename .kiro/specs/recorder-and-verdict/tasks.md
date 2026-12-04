
# Implementation Plan: recorder-and-verdict

## Overview

35 tasks (tasks 15–20 added in the second 2026-12-02 amendment, tasks 21–22 in the third, tasks 23–27 in the fourth, on evidence quality, tasks 28–30 in the fifth, tasks 31–35 in the sixth, after the viewer branch was merged), each small enough to finish in one sitting. Tests are written before or alongside implementation. Tasks 1–7 build the internal packages; Tasks 8–13 build the CLI commands; Task 14 is the final integration check.

## Tasks

- [x] 1. Define JSON export schema and commit sample export
  - Write `internal/export/schema.go` with Go structs (`Export`, `ToolInfo`, `SessionSummary`, `ExportEvent`, `Pairing`, `Verdict`, `Finding`) and correct JSON tags. The schema includes new fields from the 2026-12-02 amendment: `tool`, `sanitized`, `redactions` on `Export`; `last_seen`, `event_count` on `SessionSummary`; `kind` (`EventKind`), `prompt`, `reason`, `path`, `command`, `payload` on `ExportEvent`; `summary` on `Verdict`; `severity` now also accepts `"note"`. See design.md for the full schema.
  - Write `TestSchemaRoundTrip` in `internal/export/schema_test.go`: marshal a hand-constructed `Export` to JSON, unmarshal, assert equality (covers all new fields). Write `TestFindingSeverities`: three findings with severities error/warning/note round-trip correctly.
  - Hand-build `testdata/export/median-fix.export.json` from `testdata/kiro-3.8.1/median-fix.hooks.jsonl` using the event table in design.md. File must be valid JSON conforming to the schema (includes all new fields; `payload` is null for all events in this hand-built fixture).
  - **Requirements:** REQ-5 (AC 27–30)
  - **Done when:** `go test ./internal/export/` passes; `testdata/export/median-fix.export.json` exists and is valid JSON that round-trips through the Go structs without loss.

- [x] 2. SQLite store — schema and RecordEvent
  - Write `internal/store/schema.go` (DDL constants), `internal/store/migrations.go` (apply-once migration), `internal/store/store.go` (`Store`, `Open`, `Close`, `RecordEvent`, `RecordReject`).
  - Write table-driven tests in `internal/store/store_test.go`: insert valid event (seq=1, arrived_at non-zero, raw payload matches); second event same session (seq=2); two events different sessions (each seq=1); insert reject (error text preserved); missing `.telltale/` dir is created.
  - **Requirements:** REQ-1 (AC 1–7), REQ-9 (AC 48–54)
  - **Done when:** `go test ./internal/store/` passes.

- [x] 3. Concurrent sequence-number property test (P1)
  - Add `pgregory.net/rapid` to `go.mod`.
  - Write `internal/store/seq_prop_test.go` with a `rapid` property test: open one `Store` in a temp dir, concurrently record N events (N drawn 5..50) for one session using N goroutines, wait, query `SELECT seq FROM events ORDER BY seq`, assert result is exactly 1..N (no gaps, no duplicates).
  - Write a second property: two independent sessions concurrently, assert each is 1..N₁ and 1..N₂.
  - **Requirements:** REQ-1 (AC 1), Design property P1
  - **Done when:** `go test -race ./internal/store/` passes.

- [x] 4. Event normalisation — classify, exit code, test pattern, cached
  - Write `internal/norm/classify.go` implementing `ClassifyEvent`, `IsEdit`, `IsApplied`, `IsCommand`, `ExitCode`, `IsTestRun`, `IsCached`, `EventKind`.
  - Write `internal/norm/testpatterns.go` with the default pattern list.
  - Write table-driven tests in `internal/norm/classify_test.go` covering: str_replace PostToolUse "Replaced text in…" → edit, applied; str_replace PostToolUse "The tool call was cancelled before it was approved." → edit, not applied; execute_bash response "Exit Code: 1" → exit code 1; "Exit Code: 0" → exit code 0; command "cd /work && go test ./..." → is_test_run true; "ls -la" → false; response with "(cached)" → is_cached true; read_file → classification "read"; grep_search with a path key → classification "other" (not edit); list_directory with a path key → classification "other" (not edit); unknown tool "custom_writer" → classification "edit"; unknown tool "custom_lister" → classification "other".
  - **Requirements:** REQ-2 (AC 8–12, 14)
  - **Done when:** `go test ./internal/norm/` passes.

- [x] 5. Pairing algorithm and property tests (P7, P8)
  - Write `internal/norm/pair.go` implementing `PairEvents`.
  - Write unit tests in `internal/norm/pair_test.go`: Pre then Post → one pairing; Pre Post Pre Post → two pairings; Post with no Pre → unpaired; two Pres one Post → pairs first, leaves second unpaired; PermissionRequest between Pre and Post → ignored, pairing still formed.
  - Write `internal/norm/pair_prop_test.go` with `rapid` tests for P7 (injectivity) and P8 (causality).
  - **Requirements:** REQ-2 (AC 13), Design properties P7, P8
  - **Done when:** `go test ./internal/norm/` passes.

- [x] 6. Verdict rules and property tests (P5, P6, P9, P11)
  - Write `internal/rules/findings.go` (one function per rule) and `internal/rules/rules.go` (`RunVerdict`).
  - Write table-driven tests in `internal/rules/rules_test.go`: applied edit + passing test after → VERIFIED; applied edit + no test → UNVERIFIED/NO_TEST_RUN; applied edit + failing test → UNVERIFIED/LAST_TEST_FAILED; applied edit + passing test + another edit → UNVERIFIED/EDIT_AFTER_LAST_TEST; no applied edits → NO_CHANGES; cached test after edit → VERIFIED with one CACHED_TEST_RESULT note (not UNVERIFIED); failed command never rerun → FAILED_COMMAND_NOT_RERUN warning, verdict still VERIFIED if test passed; test run with no exit code after last edit → UNVERIFIED/TEST_RESULT_UNAVAILABLE; VERIFIED verdict includes non-empty Summary; UNVERIFIED verdict Summary names the first error finding.
  - Write `internal/rules/rules_prop_test.go` with `rapid` tests for P5, P6, P9, and P11 (verdict is UNVERIFIED iff ≥1 error finding).
  - **Requirements:** REQ-3 (AC 15–17, 17a), Design properties P5, P6, P9, P11
  - **Done when:** `go test ./internal/rules/` passes.

- [x] 7. Export builder, diff, sanitize, and round-trip property tests (P2, P3, P4)
  - Write `internal/export/export.go` (`BuildExport`), `internal/export/diff.go` (`UnifiedDiff` using stdlib `strings` — no external diff library), `internal/export/sanitize.go` (`Sanitize`).
  - Write tests in `internal/export/export_test.go`: `BuildExport` on median-fix events produces JSON equal to `testdata/export/median-fix.export.json` (golden file); `Sanitize` replaces home dir with `$HOME`; Bearer token is redacted with count ≥ 1.
  - Write `internal/export/export_prop_test.go` with `rapid` tests for P2 (round-trip), P3 (home dir absent), P4 (project root absent).
  - **Requirements:** REQ-5 (AC 27–32), Design properties P2, P3, P4
  - **Done when:** `go test ./internal/export/` passes.

- [x] 8. Store read methods — GetEvents, GetSessions, GetStopGuard, UpsertStopGuard
  - Add `GetEvents(sessionID string) ([]Event, error)`, `GetSessions() ([]SessionRow, error)`, `GetStopGuard(sessionID string) (*StopGuardRow, error)`, `UpsertStopGuard(sessionID string, lastEditSeq int) error` to `internal/store/store.go`. Remove `IsWarned` and `MarkWarned` (replaced by `GetStopGuard`/`UpsertStopGuard`). `StopGuardRow` has fields `SessionID`, `WarnedAt`, `LastWarnedEditSeq`, `WarnCount`.
  - Write tests: `GetEvents` returns events ascending by seq; unknown session returns empty slice, no error; `GetStopGuard` returns nil before `UpsertStopGuard`; after first `UpsertStopGuard(id, 10)`: `WarnCount==1`, `LastWarnedEditSeq==10`; after second call with editSeq=20: `WarnCount==2`, `LastWarnedEditSeq==20`; `GetSessions` returns one row per session.
  - **Requirements:** REQ-3 (AC 15), REQ-4 (AC 23–24), REQ-7 (AC 39–40)
  - **Done when:** `go test ./internal/store/` passes.

- [x] 9. `telltale record` and `telltale stop-guard` commands
  - Write `internal/hook/types.go` and `internal/hook/parse.go`.
  - Write `cmd/telltale/record.go`, `cmd/telltale/stopguard.go`, `cmd/telltale/main.go`.
  - Write integration tests in `cmd/telltale/record_test.go`: valid SessionStart payload → exit 0, one event (correct seq); empty input → exit 0, one reject; invalid JSON → exit 0, one reject; two events same session → seqs 1 and 2.
  - Write integration tests in `cmd/telltale/stopguard_test.go`: Stop on unverified session → exit 1, stderr non-empty, stop_guards row (WarnCount=1); same Stop again (no new edit) → exit 0, silent; new edit then Stop → exit 1, warned again (WarnCount=2); fourth warning attempt → exit 0, silent (WarnCount stays at 3); Stop on session with no events → exit 0; Stop on verified session → exit 0.
  - **Requirements:** REQ-1 (AC 1–7), REQ-4 (AC 22–26)
  - **Done when:** `go test ./cmd/telltale/` passes.

- [x] 10. `telltale verdict` command
  - Write `cmd/telltale/verdict.go` with `--session` and `--json` flags.
  - Write integration tests in `cmd/telltale/verdict_test.go`: verified session → exit 0, output contains VERIFIED; unverified session → exit 3, output contains UNVERIFIED and rule ID; `--json` → valid JSON with keys verdict/session_id/findings; `--session MISSING` → exit 1, stderr non-empty.
  - **Requirements:** REQ-3 (AC 15–21)
  - **Done when:** `go test ./cmd/telltale/` passes.

- [x] 11. `telltale export` command
  - Write `cmd/telltale/export.go` with `--session`, `--out`, `--sanitize` flags.
  - Write integration tests in `cmd/telltale/export_test.go`: median-fix session export unmarshals without error with schema_version=1; `--sanitize` output does not contain home dir; `--out` to existing file overwrites atomically; `--session MISSING` exits 1.
  - **Requirements:** REQ-5 (AC 27–33)
  - **Done when:** `go test ./cmd/telltale/` passes.

- [x] 12. `telltale init`, `telltale sessions`, `telltale open`
  - Write `cmd/telltale/init.go`, `cmd/telltale/sessions.go`, `cmd/telltale/open.go`.
  - Write `internal/viewer/index.html` (placeholder HTML5 document) and `internal/viewer/embed.go` with `//go:embed index.html`.
  - Write integration tests: `init` creates `.kiro/hooks/telltale.json` and appends `.telltale/` to `.gitignore`; `init` without `--force` exits 1; `init --force` overwrites; `sessions` on empty db prints nothing; `sessions` after two sessions prints two lines; `open` on a free port returns 200 for `GET /` and valid JSON for `GET /export.json`.
  - **Requirements:** REQ-6 (AC 34–38), REQ-7 (AC 39–41), REQ-8 (AC 42–47)
  - **Done when:** `go test ./cmd/telltale/ ./internal/viewer/` passes.

- [x] 13. End-to-end test across all testdata fixtures
  - Write `cmd/telltale/e2e_test.go`. For each `.hooks.jsonl` file in `testdata/kiro-3.8.1/`, the test: creates a temp dir, rewrites `cwd` in each payload to the temp dir, feeds every payload through the record handler, calls verdict, asserts expected verdict and findings, calls export and asserts `schema_version == 1`.
  - Expected verdicts:
    - `median-fix.hooks.jsonl` → VERIFIED, no findings.
    - `stop-exit1-continues.hooks.jsonl` (full file) → VERIFIED, one note finding CACHED_TEST_RESULT (its first `go test` after the edit is a Go cache hit; the second ran after `go clean -testcache`).
    - `stop-exit1-continues.hooks.jsonl` (truncated to the first 8 lines, through the Stop event at seq 8; the edit is seq 7) → UNVERIFIED, finding NO_TEST_RUN.
    - `stop-exit2-ignored.hooks.jsonl` → UNVERIFIED, finding NO_TEST_RUN.
    - `edit-cancelled.hooks.jsonl` → NO_CHANGES.
  - **Requirements:** REQ-1, REQ-2, REQ-3, REQ-4, REQ-5
  - **Done when:** `go test ./cmd/telltale/ -run TestE2E` passes.

- [x] 14. Final integration check — build, format, test
  - Run `gofmt -l .`; fix any unformatted files.
  - Run `CGO_ENABLED=0 go build ./cmd/telltale/`; fix any build errors.
  - Run `CGO_ENABLED=0 go test ./...`; fix any failing tests.
  - Verify `.telltale/` is in `.gitignore`.
  - Verify `testdata/export/median-fix.export.json` is committed.
  - **Requirements:** REQ-9 (AC 48–54)
  - **Done when:** `CGO_ENABLED=0 go test ./...` exits 0 and `gofmt -l .` produces no output.

- [x] 15. The guard leaves a trace
  - Tests first, in `cmd/telltale/stopguard_test.go`: after a warning the session has exactly one more event than before, with `hook_event_name` `TelltaleGuard`, a payload whose `message` equals the stderr text (trailing newline removed), `findings` listing the error rule IDs, `verdict` `UNVERIFIED`, and the next `seq`; a silent stop-guard records only the Stop payload; the verdict before and after the guard event is identical (same label, summary and findings). In `internal/norm`: `TelltaleGuard` classifies as `other` with kind `guard`, and pairing ignores it. In `internal/export`: kind `guard` and `message` set for the guard event, `message` `null` for every other kind, `Sanitize` covers `message`; update the golden `testdata/export/median-fix.export.json` with `"message": null`.
  - Implement `guard` returning the rule IDs, `recordGuardEvent`, `norm.KindGuard`, `export.KindGuard`, `ExportEvent.Message`, and the `Sanitize` line.
  - **Requirements:** REQ-10 (AC 55–58), REQ-5 (AC 29)
  - **Done when:** `go test ./...` passes.

- [x] 16. `telltale init --no-guard` and the two-line output
  - Tests first, in `cmd/telltale/init_test.go`: `--no-guard` writes valid JSON with five hooks and no `Stop` key; the default still has `Stop`; stdout is exactly two lines (with and without a `.gitignore` change), the second naming `telltale open`.
  - **Requirements:** REQ-11 (AC 59–60), REQ-6 (AC 34, 38)
  - **Done when:** `go test ./...` passes.

- [x] 17. `telltale version`
  - Tests first: `run([]string{"version"}, …)` prints `0.1.0` and exits 0; the export's `tool.version` equals the same variable after it is changed in the test.
  - Change `export.ToolVersion` to a `var`; add the `version` case to `run`.
  - **Requirements:** REQ-11 (AC 61–62)
  - **Done when:** `go test ./...` passes; `go build -ldflags "-X github.com/jacoboi33/telltale/internal/export.ToolVersion=9.9.9"` prints `9.9.9` from `version`.

- [x] 18. Export and open defaults, `--out -`, `--no-browser`
  - Tests first: `export` with no `--session` picks the most recent of two sessions; `--out -` writes JSON to stdout and creates no file named `-`; `open --no-browser` never calls the launcher; `open` without it calls the launcher once with the printed URL; a launcher failure does not change the exit code; flag parsing rejects an unknown flag; `browserCommand` returns `open`, `xdg-open` and `rundll32 url.dll,FileProtocolHandler` for darwin, linux and windows. The launcher is replaced in `TestMain` so no test opens a real browser.
  - **Requirements:** REQ-11 (AC 63–64), REQ-8 (AC 44, 46)
  - **Done when:** `go test ./...` passes.

- [x] 19. Makefile
  - Test first: `TestMakefile` reads `Makefile` and asserts the targets are exactly `build`, `test`, `install` and that each recipe contains the command AC 65 names.
  - **Requirements:** REQ-11 (AC 65)
  - **Done when:** `go test ./...` passes and `make test` exits 0.

- [x] 20. Run it for real
  - Write `scripts/smoke.sh`: build the binary, replay `testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl` one payload at a time into `telltale record` with `cwd` rewritten to a temp directory outside the repo, then check: `verdict` prints UNVERIFIED and exits 3; the Stop payload piped to `stop-guard` exits 1 with the message on stderr; a second `stop-guard` is silent and exits 0; `sessions` lists the session; `export --sanitize --out FILE` has `sanitized` true and a `guard` event with a message. Exit non-zero on any wrong result. Time 20 `record` calls and print the median.
  - Fix what breaks. Write the median in design.md.
  - **Requirements:** REQ-1 (AC 6), REQ-4, REQ-5, REQ-11 (AC 66)
  - **Done when:** `scripts/smoke.sh` exits 0 and `go test ./...` passes.

- [x] 21. `init` writes the hook file shape Kiro loads
  - Tests first: the written file parses (unknown fields rejected) to exactly `{"version":"v1","hooks":[…]}` with one entry per trigger, PascalCase triggers, `"action":{"type":"command",…}`, `"timeout":10`, no matcher, for both the default and `--no-guard` (where `Stop` runs `telltale record`); with `telltale` off PATH the commands use the absolute path of the running executable (single-quoted if it has a space) and the output says so; on PATH the output says nothing about it.
  - Add the "Hook file format" section to `.kiro/steering/kiro-hook-payloads.md`.
  - **Requirements:** REQ-6 (AC 34, 59; amended in design.md)
  - **Done when:** `go test ./...` passes.

- [x] 22. Paths relative to the project in what people read
  - Tests first: with the session's project directory known, `NO_TEST_RUN` and `EDIT_AFTER_LAST_TEST` explanations and the verdict summary show a path inside it as relative (`mathx/median.go`), and a path outside it, a sibling sharing a name prefix, the project itself, an already relative path, and an unknown project directory as recorded; `verdict` and the stop-guard message do the same. The export's event `path` is unchanged and the schema gains nothing. `scripts/smoke.sh` rewrites the fixture paths with the cwd and expects the relative path in the stop-guard message.
  - **Requirements:** REQ-3, REQ-5
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 23. See changes in the working tree, whatever made them
  - Add `testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl` (a real session where Kiro fixed the bug with `sed -i`) and describe it in `testdata/kiro-3.8.1/README.md`; add its `TestE2E` case.
  - Tests first: `internal/tree` against real temporary git repositories (clean, modified, untracked file inside a new directory, deleted file, rename, `.telltale/` left out, a work tree below the repository root, not a git work tree, a 1 ms timeout giving nil); snapshot JSON round trip and rejection of invalid JSON; `Diff` (appeared, disappeared, size differs, time differs, status alone is no change); migration 1 to 2 keeps rows; `RecordEventWithTree` stores and `GetEvents` reads `tree_state`; `record` stores the snapshot on the five event names and none on `PreToolUse`, `PermissionRequest` and `SessionEnd`; the `telltale_tree_state` hook is used instead of git, `null` and garbage store NULL; the guard event carries the Stop's snapshot; `ClassifySession` sets `ChangedFiles` (nil when unknown, `[]` when clean), counts a command that changed files as a change, does not count an applied edit twice, and the rules treat both as changes (`NO_TEST_RUN`, `EDIT_AFTER_LAST_TEST`, label); the stop guard warns for a session whose only change was a shell command; export has `changed_files`.
  - Measure `record` time in a git repository in `scripts/smoke.sh` and write the median in design.md.
  - **Requirements:** REQ-12 (AC 67-74)
  - **Done when:** `go test ./...` passes.

- [x] 24. Read the test result from the output
  - Tests first, table-driven: one row per decision (a, b, c, d, e) and per runner (Go, pytest, Jest, Vitest, mocha, cargo, Maven, Gradle, the generic `FAILED` line), including the two real commands from `live-sed-fix.hooks.jsonl` with their real outputs (`failed` with exit code 0; `passed`). Rules: a masked failure gives `LAST_TEST_FAILED`; an unavailable outcome gives `TEST_RESULT_UNAVAILABLE`; `FAILED_COMMAND_NOT_RERUN` uses the outcome for test runs. Export `test_outcome` is null for non-test events. Rule (d) needs the command splitter, so `SplitSegments`, `PipeStages` and their tests land with this task; task 25 uses them.
  - **Requirements:** REQ-13 (AC 75-77)
  - **Done when:** `go test ./...` passes.

- [x] 25. Order inside one command
  - Tests first: the segment splitter (single and double quotes, backslash, the three operators and newline, pipes stay, `||` against `|`, empty segments dropped, unbalanced quote); a command that changed files and ran tests as its last segment is covered and can be `VERIFIED`; as a non-last segment it gives `TEST_ORDER_UNKNOWN` and `UNVERIFIED`; a later passing test run resolves it; a command that is only a test run and changed files does not count as a change, unless a snapshot gap precedes it.
  - **Requirements:** REQ-14 (AC 78-82)
  - **Done when:** `go test ./...` passes.

- [x] 26. Wording
  - Tests first: the `NO_CHANGES` summary; `CHANGE_TRACKING_LIMITED` fires when no event carries a snapshot and not otherwise, is a note and never changes the label; update `product.md` and design.md (the known limit now applies only outside git).
  - **Requirements:** REQ-15 (AC 83-84)
  - **Done when:** `go test ./...` passes.

- [x] 27. Export schema, golden file and smoke test
  - Tests first: the golden `testdata/export/median-fix.export.json` and the schema structs carry `changed_files` and `test_outcome` with `schema_version` 1; `TestE2E` expects the final results for `live-sed-fix.hooks.jsonl` (first test run `failed`, the `sed` command changed `mathx/median.go` with a last passing test segment, `VERIFIED`, no error findings). Extend `scripts/smoke.sh` to replay that fixture with its `cwd` rewritten and check the same.
  - **Requirements:** REQ-15 (AC 85-86)
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 28. Export event member `counts_as_change`
  - Tests first: every event of the live-sed-fix export has `counts_as_change`, true only on the second command (seq 6, `changed_files` `["mathx/median.go"]`); applied edits stay `applied` and are false here; `Sanitize` keeps the value; every event of the golden `testdata/export/median-fix.export.json` has the member.
  - Update the schema struct, the builder and the golden file. `schema_version` stays 1.
  - **Requirements:** REQ-12 (AC 67-74), extended
  - **Done when:** `go test ./...` passes.

- [x] 29. Export session member `project_name`
  - Tests first: `project_name` is the last segment of `cwd` (trailing slash ignored) and null when `cwd` is empty; a session recorded under `/Users/somebody/Projects/secret-client/app`, exported with `--sanitize` (`HOME=/Users/somebody`), contains neither "somebody" nor "secret-client" and has `project_name` "app"; the unsanitized export has the same `project_name`; a project that is the home directory gets "$HOME" instead of the user name; the golden has the member.
  - **Requirements:** REQ-12 (AC 67-74), extended
  - **Done when:** `go test ./...` passes.

- [x] 30. `telltale verdict --json` prints the export verdict object
  - Tests first: for UNVERIFIED, VERIFIED and NO_CHANGES sessions stdout decodes into `export.Verdict` with unknown fields rejected, holds exactly the members `verdict`, `session_id`, `summary`, `findings`, equals the `verdict` member of `telltale export` for the same session, and the exit codes are 3, 0 and 0; an unknown session prints nothing on stdout and exits 1.
  - The old `exit_code` member is dropped; the process exit code carries it. `TestE2E` and `scripts/smoke.sh` stop reading it.
  - **Requirements:** REQ-5, extended
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 31. Embed the whole viewer and serve it with `telltale open`
  - Tests first: a handler test gets 200 and the right content type for `/`, `/styles.css`, `/js/app.js`, `/favicon.svg`, `/sample/index.json` and `/export.json`; `/export.json` is the selected session's export (`--session`, or the most recent); `js/package.json` and `test/` are not served; a project with no recording answers `/export.json` with an error status and still serves the samples, which is what the viewer's fallback needs.
  - `internal/viewer/embed.go` embeds `index.html styles.css favicon.svg js/*.js sample/*`. `cmd/telltale/open.go` builds its routes in `newOpenHandler(projectDir, selected)`.
  - The bundled `sample/median-fix.export.json` had drifted from the golden `testdata/export/median-fix.export.json` and the viewer test "sample is a byte copy of the Go fixture" failed after the merge. The sample is now a byte copy of the golden again; the viewer unit tests that depended on the older hand-built file read `test/fixtures/legacy-median-fix.export.json`, an unchanged copy of it.
  - **Requirements:** REQ-8, extended
  - **Done when:** `go test ./...` and `node --test internal/viewer/` pass.

- [x] 32. `telltale open` lists every session of the project
  - Tests first (Go): `GET /sessions.json` is an array of exactly `session_id`, `first_seen`, `last_seen`, `event_count`, `verdict`, `project_name`, newest first, with `event_count` equal to the export's event count; `GET /export.json?session=<id>` serves that session, no parameter serves the selected (or most recent) one, an unknown id is 404; a project with no recording lists `[]`.
  - Tests first (viewer): the switcher exists for more than one listed session and reads `<started time> · <VERDICT> · N steps`; `loadProjectSessions` gives `[]` for a 404, a network error, an HTML page or junk (a static copy); `loadServerSession` asks for `/export.json?session=<id>` with the id URL-encoded; a failed load returns an error instead of throwing.
  - **Requirements:** REQ-8, extended
  - **Done when:** `go test ./...` and `node --test internal/viewer/` pass.

- [x] 33. FAILED_COMMAND_NOT_RERUN: a failed test run is answered by a later passing run of the same tests
  - Tests first: `norm.TestCommand` table (pipe tail, `2>&1`, `>`, `>>`, `&>`, quoted `>`, `&&` chains, whitespace, non-test command); rules table (same test with a different pipe, redirection or spacing is an answer; `go test ./a` then `go test ./b`, different flags, a passing run before the failure, a later failing run and a later run with no usable result are not; a failed non-test command is answered only by the same text); `TestE2E` expects `live-sed-fix` to be VERIFIED with no findings.
  - `norm.TestCommand` returns the last test segment of a command, cut at its first pipe, redirections removed, whitespace collapsed. `rules.reran` uses it for failed test runs. `scripts/smoke.sh` expects `findings == []` for the live-sed-fix replay.
  - **Requirements:** REQ-4, extended
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 34. Viewer: the project fact uses `session.project_name`
  - Tests first (`verdict.test.mjs`): `project_name` wins over cwd and the title stays the cwd; a sanitized export (`cwd` `$PROJECT`) with a `project_name` shows the name, not "hidden in this export"; null, empty or non-string `project_name` falls back to the last segment of cwd; "hidden in this export" appears only when cwd is `$PROJECT` and there is no name; no cwd and no name stays unavailable.
  - **Requirements:** REQ-12, extended
  - **Done when:** `node --test internal/viewer/` passes.

- [x] 35. `telltale site --out <dir>` writes a static copy of the viewer
  - Tests first: the written tree has `index.html`, `styles.css`, `favicon.svg`, `js/app.js` and `sample/index.json`; every file listed in `sample/index.json` exists in the tree; the tree is byte-for-byte the embedded files and nothing else; a missing directory is created; a non-empty directory is refused (exit 1, the message names `--force`) and left untouched; `--force` overwrites what it writes and removes nothing; a file given as `--out` fails; `--out` is required; `run` dispatches `site`.
  - The sample index listed `untested.export.json` and `caught.export.json`, which had never been added, so a static site would have probed two missing files. Both are now real recordings: `stop-exit2-ignored.hooks.jsonl` replayed through `telltale record` in a project directory named `toy-go`, exported with `--sanitize`; for "Caught at the door" a `Stop` payload also went through `telltale stop-guard`, which blocked once and left the guard event in the export.
  - **Requirements:** REQ-8, extended
  - **Done when:** `go test ./...` and `node --test internal/viewer/` pass.

- [x] 36. One step numbering, defined in the recorder
  - Tests first: `norm.Steps` table (events in seq order, a paired Pre and Post share a step, every other event is its own step, numbered from 1; an unpaired Pre and an unpaired Post are separate steps); the export gives every event an integer `step`; findings gain `evidence_steps` (sorted, unique) beside `evidence`; the verdict summary, finding explanations, stop-guard message and `telltale verdict` output name steps and never seq numbers; `verdict` prints "(step 4)" or "(steps 4, 7)" where it printed "(events: 6)".
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 37. Verdict member `guard`
  - Tests first: `guard` is null without a guard event; otherwise `{spoke_at_step, times, change_step, answered_by_step}`; `answered_by_step` is the first passing test run after the guard that covers the last change, else null; the summary for an answered session reads "Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step T)."; an unanswered one keeps the finding's sentence and adds "Tell-Tale said so at step N; the agent finished anyway."; the schema test and the golden file know the member.
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 38. `telltale site` marks its copy as static
  - Tests first: the `index.html` that `site` writes has `<meta name="telltale-mode" content="static">` and is otherwise the embedded file; the embedded `index.html` does not have the meta; `open` still serves the embedded one.
  - **Done when:** `go test ./...` passes.

- [x] 39. Test detection: `node --test`, `make test`, `make check`
  - Tests first (table): `node --test` is a test run, passed by "# fail 0" with "# pass N", N > 0, failed by "# fail N" with N > 0 or a line starting "not ok"; `make test` and `make check` are test runs whose outcome follows the exit code only; `go vet` is not a test run.
  - **Done when:** `go test ./...` passes.

- [x] 40. A short name for every command (R1)
  - Tests first: `norm.Label` table with the real commands of the recorded round-three session (a `cd ... &&` prefix, a test line with several test segments and pipe tails, `echo "go test:"` that is not a test segment, `python3 - <<'EOF'`, `cat > f <<'EOF'`, `cat >> f <<'EOF'`, a `sed -i` line cut at 72 characters, "+ N more"); never longer than 72 characters, never a line break; every command event of an export has `label`, every other event has `"label": null`; the sanitizer redacts it; a heredoc body is not read as commands (`StripHeredocs`), so a script that mentions `go test` is no test run; the verdict sentences name a command by its label.
  - **Requirements:** REQ-5, extended
  - **Done when:** `go test ./...` passes.

- [x] 41. Which failures matter: FAILED_CHECK_NOT_RERUN (R2)
  - Tests first: `norm.Checks` and `Check.Answers` tables; a failed `grep`, `sed`, `ls`, `git` or python script gives no finding; a failed `go vet`, `go build`, `gofmt -l` with output, `tsc`, `npm run build`, `node --test` gives one `FAILED_CHECK_NOT_RERUN` warning that lists every unanswered failed check; a later passing check of the same tool with the same or a wider target answers it (no target, `./...`, a directory that contains the target; narrowed runs such as `-run X` answer only the same narrowing); a failed last test run that `LAST_TEST_FAILED` reports is not listed again; `FAILED_COMMAND_NOT_RERUN` is no longer emitted.
  - **Requirements:** REQ-5, extended
  - **Done when:** `go test ./...` passes.

- [x] 42. At most one finding per rule id, errors first (R3)
  - Tests first: for any session each rule id appears at most once; findings are ordered errors, warnings, notes; `CACHED_TEST_RESULT` carries all its evidence steps and its sentence names at most three and "and N more"; `telltale verdict` shortens a long step list the same way.
  - **Done when:** `go test ./...` passes.

- [x] 43. A short verdict summary and `telltale verdict` output (R4)
  - Tests first: the summary of every error rule is one sentence of at most 200 characters, with a 72-character label and with a guard; a session built from long commands prints under 2,000 characters from `telltale verdict`, one line per finding of at most 160 characters; `--json` keeps its shape.
  - **Done when:** `go test ./...` and `scripts/smoke.sh` pass.

- [x] 44. Scale: 5,000 events (R5)
  - Tests first: a synthetic session of 5,000 events in a temp database; `telltale verdict` and `telltale export` each finish in under 2 seconds (skipped under `-short`).
  - **Done when:** `go test ./...` passes.

- [x] 45. Dates in the documents (R6)
  - Tests first: `TestNoDocumentCarriesAFutureDate` reads every `.md` under `.kiro/` and `docs/` and `README.md` and fails on an ISO date after today; `futureDates` has its own test.
  - Then correct the amendment headings dated after 2026-12-03 in this spec's and viewer-design's design.md to 2026-12-03.
  - **Done when:** `go test ./...` passes.

- [x] 46. Steering agrees with the stop guard (G1)
  - Tests first: `TestDocumentsDescribeTheStopGuardAsTheCodeDoes` fails when `product.md` or `docs/brief.md` says the guard never blocks a second time, or lacks "at most three times".
  - Then correct both documents. The code and the guard tests are unchanged.
  - **Done when:** `go test ./...` passes.

- [x] 47. The stop guard claims its right to speak in one transaction (G2)
  - Tests first: `store.ClaimStopGuard` table (first claim wins, the same or an older edit state does not, a newer one does, the fourth is over the limit); twelve callers, each with its own handle on the file, claim one state and exactly one wins; eight concurrent `stop-guard` runs on one unverified session give exactly one exit 1.
  - Then replace `UpsertStopGuard` and the separate `GetStopGuard` check with `ClaimStopGuard`, one `BEGIN IMMEDIATE` transaction that reads, decides and writes.
  - **Done when:** `go test ./...` passes.

- [x] 48. Guard message fallback and the fail-open tests (G3)
  - Tests first: `guardMessage` of an UNVERIFIED verdict with no error finding is the summary plus "Run the tests before you finish.", with no double space; with error findings it is the first one's sentence and lists their ids; a database that cannot be opened, and a `stop_guards` table that cannot be written, each make `stop-guard` exit 0 with a note on stderr, twice in a row.
  - Then extract `guardMessage` with the fallback.
  - **Done when:** `go test ./...` passes.

- [x] 49. `telltale open` answers only its own Host names, with hardening headers (G4)
  - Tests first: a real `open --port 0` server answers `127.0.0.1:<port>`, `localhost:<port>` and `[::1]:<port>` (any letter case) with 200 on `/`, `/sessions.json` and `/export.json`, and any other Host (another name, no port, another port, a look-alike prefix) with 403 and no recording in the body; `allowedHost` table; every response carries `Cross-Origin-Resource-Policy: same-origin`, the two JSON endpoints also `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
  - Then add `allowedHost` and `restrictHosts` and wrap the mux in `runOpen` with the port actually bound.
  - **Done when:** `go test ./...` passes.

- [x] 50. The sanitiser knows more forms of secret (G5)
  - Tests first: one table test with a case per form, each checking the secret is gone and the text around it kept: JSON `"password": "x"` (any letter case, escapes, prefixes such as `client_secret`), YAML `token: x` and `api_key: x` (at the start of a line, in a list, in quotes), AWS key ids (`AKIA`, `ASIA` and 16 capitals or digits), PEM private key blocks (also cut off before the END line), `user:password@` in a URL (scheme and host kept), `github_pat_` and `xox[baprs]-` tokens; ordinary sentences with the word "token" or "password", `tokens` as a member name, a certificate block, a too-short `AKIA123` and an email address in a URL are not changed; a secret held in a structured member of tool input is redacted by its key; the README's Privacy line names every form.
  - Then add the patterns (a table of pattern and replacement template) and the key check in the JSON walk, and update the README.
  - **Done when:** `go test ./...` passes.

- [x] 51. Private files: the export, the recordings directory and the database (G6)
  - Tests first (skipped on Windows): `export --out` writes mode 0600 for a new file and for one it replaces; `store.Open` creates the directory 0700 and the database 0600, the `-wal` and `-shm` files too, and makes an existing database 0600.
  - Then change the modes in `writeFileAtomic` and `store.Open` (the file is created before SQLite opens it, so the side files inherit its mode).
  - **Done when:** `go test ./...` passes.

- [x] 52. A relative cwd names no project (G7)
  - Tests first: a payload (complete, or incomplete but with a `cwd`) whose cwd is relative is stored under the process's working directory, creates no directory named by the relative cwd, and keeps the cwd as sent in the session row.
  - Then use the payload's cwd as the project root only when `filepath.IsAbs`.
  - **Done when:** `go test ./...` passes.

- [x] 53. One pass and one type for the session listing; one verdict helper (G8)
  - Tests first: `telltale sessions --json` and `/sessions.json` are byte for byte the same and carry `session_id`, `start_time`, `first_seen`, `last_seen`, `event_count`, `verdict` and `project_name`; building a listing of two sessions builds two sessions (a counting hook), for the command and for the handler; a session row with no events is `UNKNOWN`; for five session states the stop guard speaks exactly when `telltale verdict` says UNVERIFIED; the guard fails on an unknown session.
  - Then move `loadSession` and `loadedSession` to `cmd/telltale/session.go` with `buildSession` (events to verdict) and `selectSession`, and make `computeVerdict`, export, open, sessions and the stop guard all use them.
  - **Done when:** `go test ./...` passes.

- [x] 54. `init` recognises every form of the ignore line (G9)
  - Tests first: a .gitignore with `.telltale`, `.telltale/`, `/.telltale`, `/.telltale/`, `.telltale/*`, `/.telltale/*`, `.telltale/**` or the line padded with spaces is left unchanged and `init` does not report a change; look-alikes (`.telltale-old/`, a comment, a negation, `src/.telltale`, `.telltale/keep`) still get the line added.
  - Then add `ignoresRecordings`.
  - **Done when:** `go test ./...` passes.

- [x] 55. Missing tests for export, diff and sanitiser edges (G10)
  - Tests first: `export --out` into a directory that does not exist exits 1 naming the directory ("does not exist"), names no temp file, and leaves nothing behind; the diff of two inputs past the LCS cell limit is all removed lines then all added lines, even for a line both sides share; with the project directory equal to the home directory (with and without a trailing slash) the user name is gone from the session, a command, a path, the changed files and the summary; a payload and a tool input that are not valid JSON are redacted and re-encoded as one string.
  - `export --out -` writing to stdout already had a test (`TestExportOutDashWritesToStdout` in `browser_test.go`), and a bare home-directory session had one; no duplicate was added.
  - Then wrap the "no such directory" error of `writeFileAtomic` in a sentence that names the directory.
  - **Done when:** `go test ./...` passes.

- [x] 56. structure.md lists internal/norm and internal/tree (G11)
  - Tests first: `TestStructureSteeringListsEveryInternalPackage` fails for any directory under `internal/` that `structure.md` does not name.
  - Then add one line each for `internal/norm/` and `internal/tree/`.
  - **Done when:** `go test ./...` passes.

- [x] 57. structure.md names only packages that exist
  - Tests first: `TestStructureSteeringListsEveryInternalPackage` also fails for a directory under `cmd/` that `structure.md` does not name, and for any directory in its layout block that does not exist (it failed on `internal/guard/`).
  - Then remove `internal/guard/` and say that the stop guard is `cmd/telltale/stopguard.go`, with the warned state in `internal/store`.
  - **Done when:** `go test ./...` passes.

- [x] 58. The session listing counts steps (G12)
  - Tests first: for three recorded fixture sessions (permission events in all, a guard event in one) the listing's `steps` equals the number of distinct `step` values in that session's export, and is smaller than `event_count`; `telltale sessions` prints `N steps` (`1 step` for one); `sessions --json` and `/sessions.json` carry `steps` and still carry `event_count`; `Export.StepCount` counts distinct steps.
  - Then add `Export.StepCount`, the `steps` member of `sessionListing` taken from it, the text output and the README, and say in design.md which members exist.
  - **Done when:** `go test ./...` passes.

- [x] 59. `telltale init` says recording starts now (first run, R1)
  - Tests first: after a successful init the stdout is, in order, what it wrote (`wrote .kiro/hooks/telltale.json`, with ` and updated .gitignore` only when it did), the absolute-path line when there is one, "Tell-Tale records Kiro sessions in this folder from now on. It cannot read sessions from before.", and the three next steps (`kiro-cli chat`, `telltale verdict`, `telltale open`); it names no other agent.
  - Then print them from `runInit`, and replace the old line "view a session with: telltale open".
  - **Done when:** `go test ./...` passes.

- [x] 60. `telltale init` when the hook file exists (first run, R2)
  - Tests first: a second init exits 1 as before, leaves the hook file alone, prints nothing on stdout, and prints on stderr that Tell-Tale is already set up in this folder, that `telltale init --force` rewrites the hook file, and the same three next steps.
  - Then change the refusal in `runInit`.
  - **Done when:** `go test ./...` passes.

- [x] 61. Nothing recorded yet: two messages (first run, R3)
  - Tests first: with no database, `verdict`, `open`, `sessions` and `export` print "telltale: not set up in <dir>. Run: telltale init" when the folder has no hook file, and "telltale: nothing recorded yet in <dir>. ..." when it has one; neither message contains the database path. A database that exists with no sessions gets the second message. A database that exists and cannot be read still names its path. Exit codes are those of today: 1 for `verdict`, `open` and `export`, 0 for `sessions`. `verdict --json` and `export` print nothing on stdout, `sessions --json` prints `[]`; the message is on stderr in every case.
  - Then add `errNothingRecorded`, use it in `openProject` and `selectSession`, and print the message from `runSessions`.
  - **Done when:** `go test ./...` passes.

- [x] 62. README "Use it" in the order the product works (first run, R4)
  - Tests first: the README's "Use it" section names `telltale init`, then a Kiro session (`kiro-cli chat`), then `telltale verdict` and `telltale open`, in that order; it says once that Tell-Tale records from init onward and cannot import earlier sessions; the init output and the verdict output it shows are the real output of the binary run on this machine; it does not contain "Open export".
  - Then rewrite the section from a real run, and run `gofmt -l .`, `go vet ./...`, `go test ./...`, `make test-viewer` and `bash scripts/smoke.sh`.
  - **Done when:** `go test ./...` passes.

- [x] 63. The sentence about the guard says what happened, in the order it happened (real project, P1)
  - Tests first: one case per row of the table in design.md "Amendments (2026-12-03, a real project)" (guard spoke or not, a test run after or not, passed, failed or unknown, a Stop or session end after or not, a change after or not); "Tell-Tale said so" and "the agent finished anyway" are never in a summary where the recorded order contradicts them; the export's `verdict.guard` carries `last_spoke_step`, `tested_by_step`, `test_result` and `ended`; the recorder replays the order of the real session (invented names: a change at step 19, Stop, guard, a failing run with exit code 0 at step 22) and `verdict` says "Tell-Tale spoke at step 21 and Kiro ran the tests (step 22): they failed."
  - Then replace the fixed clause in `RunVerdictIn` with `guardClause`, add the members to `rules.Guard` and `export.Guard`, and update the older guard tests (their "finished anyway" now needs a Stop after the guard).
  - **Done when:** `go test ./...` passes.

- [x] 64. `telltale open` finds a free port (real project, P2)
  - Tests first: with the default port busy and no `--port`, `open` binds the next free port (up to 20 tried), prints and opens that address, and its Host allowlist is that port; with `--port N` busy it fails with "telltale: port N is already in use (another telltale open?). Try: telltale open --port M" where M is a free port found the same way; with `--port N` free it binds N; a busy default with the next 20 busy too says so.
  - Then change `runOpen` and the README.
  - **Done when:** `go test ./...` passes.

## Amendments (2026-12-03, live and next step)

Tasks 65 to 67 follow the design section "Amendments (2026-12-03, live and next step)". Each writes its tests first, is done when `gofmt -l .`, `go vet ./...` and `go test ./...` pass after its last edit, and is one commit with a message that starts "kiro: recorder-and-verdict task N:".

- [x] 65. `/state.json`: a cheap answer for a page that polls (live, L1)
  - Tests first: `store.GetSessionStates` gives the newest sessions with their event counts in `GetSessions` order and honours its limit; `/state.json` names the newest id and counts events, lists at most 5 sessions, builds no session, is empty (and creates nothing) for a project with no database, refuses a foreign Host with 403 and no data, sends the JSON headers; a client that reads `/state.json`, `/export.json` and `/sessions.json` while `telltale record` writes sees a new event and a new session.
  - Then add `GetSessionStates`, `cmd/telltale/state.go` and the route in `newOpenHandler`.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 66. `telltale open` waits for the first event (live, L2)
  - Tests first: in a set-up folder with no database or an empty one, `open` serves the page, `/state.json` empty, `/sessions.json` `[]` and `/export.json` 404, prints only the URL, writes nothing to stderr, exits 0 when stopped and creates no database; an event recorded while it runs appears in state and export; a folder that is not set up and `--session ID` with nothing recorded keep their messages and exit 1; without `--session` `/export.json` follows the newest session, with it the named one. The `open` row of `emptystate_test.go` moves here.
  - Then change `runOpen` (`waitsForFirstEvent`), serve the newest session without `--session`, answer 404 for nothing recorded, and update the table of task 61 in design.md.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 67. README: `open` follows the session and shows a prompt (live, L3)
  - Tests first: step 4 of "Use it" says `open` can stay open beside Kiro and follows the session as Kiro records it, that it says "Nothing recorded yet" before the first event, that an UNVERIFIED verdict shows a prompt to paste into Kiro, and that Tell-Tale never runs anything itself; the README no longer says to run `open` again after starting Kiro.
  - Then edit the README after running the binary as described, and run `gofmt -l .`, `go vet ./...`, `go test ./...`, `make test-viewer` and `bash scripts/smoke.sh`.
  - **Done when:** `go test ./...` passes.

## Amendments (2026-12-03, cold run)

Task 68 follows the design section "Amendments (2026-12-03, cold run)". It writes its tests first, is done when `gofmt -l .`, `go vet ./...` and `go test ./...` pass after its last edit (and `make test-viewer` and `bash scripts/smoke.sh` for the viewer check), and is one commit with a message that starts "kiro: recorder-and-verdict task 68:".

- [x] 68. The guard's answer is the first run after it spoke, before a new prompt (cold run, C3)
  - Tests first: the order of the cold run (step 9 change, Stop, guard 11, failing runs 12 and 13, session end, prompt 15, passes at 22 and 26) gives VERIFIED, no "caught at the door", `answered_by_step` null, `tested_by_step` 12 with `failed`, and the summary "The last change was followed by a passing test run: go test ./... (step 26). Tell-Tale spoke at step 11; the tests Kiro ran then failed."; no run before the prompt; a passing answer with a later last run; a passing answer that a later change left behind; every VERIFIED summary names the last test run; an UNVERIFIED session does not count a run after the prompt as the guard's; the replay through `record`, `stop-guard` and `verdict`; a viewer test that a VERIFIED export with a failed answer has no badge and a story of change, guard and the failed run. Row 10 is added to the table of "a real project".
  - Then change `guardStory` (the window ends at the person's next prompt; `TestedByStep` is the first run in it; `AnsweredByStep` is that run when it passed in a VERIFIED session), add `verifiedGuardSummary`, update the comments of `rules.Guard` and `export.Guard`, and write what each `verdict.guard` member means in design.md.
  - **Done when:** `gofmt -l .`, `go vet ./...`, `go test ./...`, `make test-viewer` and `bash scripts/smoke.sh` pass.

## Amendments (2026-12-03, second review)

Tasks 69 to 75 follow the second Squadron review of the Go code behind `telltale open` (`20261204T022936Z-main.md` in the Swarm audit folder; items PEER-1, PERF-1, PERF-2, ARCH-1 to ARCH-6, BUG-1, BUG-2 and TEST-3 to TEST-9). Each item was read against the code before it was fixed. Every task writes its tests first, is done when `gofmt -l .`, `go vet ./...`, `go test ./...`, `make test-viewer` and `bash scripts/smoke.sh` pass after its last edit, and is one commit with a message that starts "kiro: recorder-and-verdict task N:". TEST-1 is in the release spec and the coverage of the viewer is viewer-design task 67. TEST-2 (Go coverage of the new code) was measured after task 75 with `CGO_ENABLED=0 go test -count=1 -coverprofile=/tmp/cover.out ./...` (the profile is not committed): total 93.0% of statements, `cmd/telltale` 88.0%, `internal/store` 87.5%, every other package 95.5% or more. The functions this amendment added are at 100% (`locateDB`, `unreadable`, `isNothingRecorded`, `openProject`, `openProjectReadOnly`, `serverError`, `scanPorts`, `bindOpen`, `addrInUse`, `addSessionsFirstSeenIndex`) except `OpenReadOnly` (94.7%) and `stateOf` (93.3%), whose missing lines are wrapped errors of a query that fails after the file opened.

- [x] 69. Only a missing file is "nothing recorded"; anything else is "cannot read" (PEER-1, ARCH-1, ARCH-2, ARCH-3, TEST-5)
  - Checked first: `openProject` and `listSessions` called `os.Stat` and took every error, permission denied and I/O faults included, for "no database", so `verdict`, `sessions` and `/state.json` said "nothing recorded" (or listed nothing) for a database they could not look at. The doc comment of `openProject` said otherwise.
  - Tests first (`readerror_test.go`): with `.telltale` a file (ENOTDIR) and with `.telltale` a directory made unreadable (`chmod 000`; skipped on Windows, and that case when running as root), `verdict`, `verdict --json`, `export`, `open`, `sessions` and `sessions --json` exit 1, print `telltale: cannot read <database path>: <cause>` on stderr and nothing on stdout (`sessions --json` prints no `[]`), and never say "nothing recorded" or "not set up"; `/state.json`, `/sessions.json` and `/export.json` answer 500; a missing database is still nothing recorded (200, 200, 404); `locateDB` and `isNothingRecorded` decide it (a permission error, an I/O error and nil are not nothing recorded; a wrapped one is found); `unreadable` names the path and keeps the cause; a database whose `sessions` table has the wrong columns makes `loadSession` (with and without an id) and `listSessions` report "cannot read <path>" and not nothing recorded.
  - Then add `locateDB` (the one place that decides "no database": only `fs.ErrNotExist` is nothing recorded), `unreadable` (the one wording of "cannot read <path>: <err>") and `isNothingRecorded` (one way to ask, replacing the sentinel with its custom `Is`); `openProject` uses them; `listSessions` and `stateOf` no longer stat again and treat a nothing-recorded error as empty.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 70. `/state.json` takes no write lock (PERF-1)
  - Checked first: `stateOf` called `openProject`, so `store.Open` ran `migrate` inside `BEGIN IMMEDIATE` on every poll (every 2 s per open page), a write transaction that competes with `telltale record`. Confirmed with a test that holds the write lock: the old open waits past 3 s.
  - Tests first: `internal/store/readonly_test.go` (`OpenReadOnly` reads what the writer recorded and sees later events; a poll made while the writer holds `BEGIN IMMEDIATE` is not blocked; a record made while a read transaction is open is not blocked and the reader keeps its snapshot; nothing is created for a missing file; a version 1 database is read without migrating it; writes fail; a file with no tables is `ErrNoSchema`; junk is another error) and `cmd/telltale/state_test.go` (the handler answers while a record holds the write lock; it does not run the migration; a file with no tables yet is an empty state, not a 500, and is left alone; records go through between polls).
  - Then add `store.OpenReadOnly` and `ErrNoSchema`, `openProjectReadOnly` in `session.go`, and use it in `stateOf`. `/sessions.json` and `/export.json` keep `openProject`.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 71. An index for the newest-first session lookup (PERF-2)
  - Checked first: `EXPLAIN QUERY PLAN` of the lookup `/state.json` makes on every poll showed `SCAN sessions` and `USE TEMP B-TREE FOR ORDER BY`: the whole table, sorted, to read five rows.
  - Tests first (`internal/store/index_test.go`, `tree_test.go`): a new database has `idx_sessions_first_seen` and is at version 3; the plan of the lookup uses the index and has no temp b-tree; a version 2 database gets the index, keeps its rows and ends with one `schema_version` row at 3; a database already at the current version is not migrated again; the old version tests name `currentVersion`.
  - Then make `migrate` a versioned list of steps (2: `tree_state`, 3: the index), set `currentVersion` to 3, and share the lookup's SQL (`newestSessionsSQL`) between the query and the plan test.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 72. A server error has a generic body, and the cause goes to stderr (BUG-2, TEST-4)
  - Checked first: the three database routes answered 500 with `err.Error()`, which for an unreadable database is `cannot read <db path>: <cause>`. The server is loopback only with a Host check, so the exposure is small, but nothing needs the text in the body. No test reached the 500.
  - Tests first (`servererror_test.go`): for a file that is not a database and for a file where `.telltale` should be, `/state.json`, `/sessions.json` and `/export.json` answer 500 with the body `internal error`, holding none of the path, "cannot read" or the cause; the log has one line `telltale: <route>: ... cannot read <database>`; nothing recorded (200, 200, 404) and an unknown session id (404) write nothing to the log; through `runOpen` the line is on the command's stderr and the exit code is 0 when stopped.
  - Then add `serverError`, give `newOpenHandler` a log writer (`runOpen` passes its stderr; tests use `quietHandler`), and handle the JSON encoding failure the same way.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 73. One port scan; the busy-port message does not overpromise; the errno decides "in use" (ARCH-4, BUG-1, ARCH-5, TEST-3)
  - Checked first: `firstFreePort` and the default loop of `listenForOpen` repeated one scan; the suggestion was bound and released, so "Try: telltale open --port M" could name a port that was taken in between; `addrInUse` did match `syscall.EADDRINUSE` first and the words second, and the words had no test; no test reached the branches where the bind error is not "in use", with or without `--port`. Also found: when the default scan reached the end of the range the message named `port+20`, which can be above 65535.
  - Tests first (`portscan_test.go`, with a fake listen function and no real port): `scanPorts` returns the first port that binds and stops there, tries all 21 of a range and says `errNoFreePort`, stops at 65535, stops at an error that is not a busy port, and tries nothing for an empty range; `bindOpen` without a port takes the 21st port, gives the all-in-use message with the real last port, and fails at once on another error; with a port it binds it, or names a free one with "(it looked free a moment ago)" and releases it, or names `--port 0` (without those words) when none is free or the scan failed another way, and returns another bind error as it is; `addrInUse` for the errno, in a `net.OpError`, wrapped, the two word forms, permission denied, an unrelated error and nil; a really busy port is known by its errno. `open_test.go` expects the new message.
  - Then add `scanPorts`, `errNoFreePort` and `bindOpen`, make `listenForOpen` call it, delete `firstFreePort`, comment why the words stay in `addrInUse`, and change the README sentence.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 74. Tests that do not wait for the clock or race for a port; one pin for the next steps; a home-path guard that fails in CI (TEST-6, TEST-7, ARCH-6, TEST-8; TEST-9 checked)
  - Checked first: the sleeps in the tests were not needed for correctness (ties on `first_seen` are ordered by row), but they hid what the test meant; the probe in `holdPorts` leaves a gap that only an outside program can use; `readme_test.go` compared the README with the constant `nextSteps` while `init_test.go` pinned a literal; the home-path guard skipped without git even in CI. TEST-9 is already covered: `TestSessionsPrintsOneLinePerSessionNewestFirst` asserts `1 step` and `2 steps`, so no test was added for it.
  - Tests first: `stampFirstSeen` and `stampSession` replace every `time.Sleep` (none is left in the repository); new tests that the newest session follows `first_seen` and not the order of the rows (store and `/state.json`), and that a tie keeps the order of the rows; the port tests that use real ports assert the wiring and a port in range, are one at a time through `portTests`, and the one that needed exactly one port is gone (the fake-listener tests of task 73 cover it); `TestAGuardThatCannotRunFailsInCIAndSkipsAtADesk` for `guardMustRun`; `readme_test.go` compares the README with `wantNextSteps`.
  - Then change the tests as above and `TestTrackedFilesHoldNoRealHomePath` to call `cannotRun`; fix the test that read the browser calls while the server wrote them. `go test -race -count=20 -run 'Open|Wait|Port'` passes.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

- [x] 75. The "cannot read" line names the database once (found while running task 69's case with the real binary)
  - Checked first: with `.telltale` made unreadable (`chmod 000`) the real binary printed `telltale: cannot read <path>: stat <path>: permission denied`. The cause of a failed `os.Stat` carries the path, so the line said it twice.
  - Tests first (`readerror_test.go`): every command's stderr names the database path exactly once; the cause is no longer a `*fs.PathError` and ends with the system's words ("not a directory"), and `errors.Is(err, fs.ErrPermission)` still holds.
  - Then keep only the cause (`pe.Err`) of the path error in `locateDB`.
  - **Done when:** `gofmt -l .`, `go vet ./...` and `go test ./...` pass.

## Task Dependency Graph

```json
{
  "waves": [
    {
      "id": 1,
      "tasks": ["1", "2", "4"],
      "description": "Foundation: export schema, SQLite store schema+write, norm classify"
    },
    {
      "id": 2,
      "tasks": ["3", "5", "6", "8"],
      "description": "Seq property test (needs 2), pairing (needs 4), verdict rules (needs 4+5), store read methods (needs 2)"
    },
    {
      "id": 3,
      "tasks": ["7"],
      "description": "Export builder (needs 1+6)"
    },
    {
      "id": 4,
      "tasks": ["9", "10", "11", "12"],
      "description": "CLI commands: record+stop-guard, verdict, export, init+sessions+open"
    },
    {
      "id": 5,
      "tasks": ["13"],
      "description": "End-to-end test (needs 9+10+11)"
    },
    {
      "id": 6,
      "tasks": ["14"],
      "description": "Final integration check (needs all)"
    },
    {
      "id": 7,
      "tasks": ["15", "16", "17", "18", "19"],
      "description": "Second amendment: guard trace, init flags, version, export/open defaults, Makefile (independent of each other)"
    },
    {
      "id": 8,
      "tasks": ["20"],
      "description": "Real run and timing (needs 15-19)"
    },
    {
      "id": 9,
      "tasks": ["21", "22"],
      "description": "Third amendment: hook file shape, project-relative paths (independent of each other)"
    },
    {
      "id": 10,
      "tasks": ["23", "24", "25", "26", "27"],
      "description": "Fourth round (evidence quality): snapshots (23), then test outcome (24), then order inside a command (25, needs 23 and 24), wording (26), export, golden and smoke (27)"
    },
    {
      "id": 11,
      "tasks": ["28", "29", "30"],
      "description": "Fifth round (viewer data): counts_as_change (28), project_name (29), verdict --json shape (30); independent of each other"
    },
    {
      "id": 12,
      "tasks": ["31", "32", "33", "34", "35"],
      "description": "Sixth round (recorder and viewer together): embed the viewer (31), then the session list (32, needs 31), the rerun rule (33), the project fact (34, needs 29), the static site (35, needs 31); 33 and 34 are independent of the rest"
    },
    {
      "id": 13,
      "tasks": ["36", "38", "39"],
      "description": "Seventh round (live recordings): step numbering (36), static marker (38), test detection (39); independent of each other"
    },
    {
      "id": 14,
      "tasks": ["37"],
      "description": "Guard member (37, needs 36)"
    },
    {
      "id": 15,
      "tasks": ["40", "41", "42", "43", "44"],
      "description": "Eighth round (a long real session): labels (40), then the check rule (41, needs 40), one finding per rule (42), short summary and output (43, needs 41 and 42), scale (44, needs 41)"
    },
    { "id": 16, "tasks": ["45"], "description": "Ninth round: dates" },
    { "id": 17, "tasks": ["46", "47", "48", "49", "50", "51", "52", "53", "54", "55", "56", "57"], "description": "Review round: independent of each other except 53 (listing and guard share one helper)" },
    { "id": 18, "tasks": ["58"], "description": "Session list counts: the listing's steps member (viewer-design task 50 reads it)" },
    { "id": 19, "tasks": ["59", "60", "61"], "description": "First run: the words of init and of the empty state; 60 needs 59" },
    { "id": 20, "tasks": ["62"], "description": "README; needs 59 and 61, and viewer-design task 51 for the button name" },
    { "id": 21, "tasks": ["63", "64"], "description": "Real project: the guard sentence (63; viewer-design task 54 needs it) and the open port (64); independent of each other" },
    { "id": 22, "tasks": ["65"], "description": "Live and next step: /state.json (viewer-design tasks 56 to 58 need it)" },
    { "id": 23, "tasks": ["66"], "description": "Needs 65: open waits for the first event" },
    { "id": 24, "tasks": ["67"], "description": "README; needs 66 and viewer-design tasks 55 and 58" },
    { "id": 25, "tasks": ["68"], "description": "Cold run: the guard's answer (independent; viewer-design task 54 reads the members)" },
    { "id": 26, "tasks": ["69"], "description": "Second review: only a missing file is nothing recorded" },
    { "id": 27, "tasks": ["70", "71", "73"], "description": "70 needs 69 (the one locateDB); 71 and 73 are independent" },
    { "id": 28, "tasks": ["72"], "description": "Needs 69 (the 500 the handlers send)" },
    { "id": 29, "tasks": ["74", "75"], "description": "74 needs 73 (the port tests it makes serial); 75 needs 69" }
  ]
}
```

