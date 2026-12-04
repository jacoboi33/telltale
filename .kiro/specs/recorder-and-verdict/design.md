# Design Document

## Overview

Tell-Tale is a local-first CLI that records Kiro hook events into a per-project SQLite database, applies deterministic verdict rules, and exports a JSON file the browser viewer reads. This document covers the Go CLI only; the browser viewer is a separate spec.

The binary is a single `telltale` command with subcommands: `record`, `verdict`, `stop-guard`, `export`, `init`, `sessions`, `open`. All subcommands build with `CGO_ENABLED=0` using `modernc.org/sqlite`.

## Architecture

```
┌────────────────────────────────────────────────────────┐
│  cmd/telltale  (main, record, verdict, stopguard,      │
│                export, init, sessions, open)           │
│  owns os.Exit, os.Stdin, os.Stdout, os.Stderr          │
└────────┬───────────────────────────────────────────────┘
         │ calls
         ▼
┌────────────────────────────────────────────────────────┐
│  internal/hook   — payload parsing, Go types           │
│  internal/store  — SQLite open/read/write              │
│  internal/norm   — classify, pair (pure)               │
│  internal/rules  — verdict (pure, no I/O)              │
│  internal/export — build, diff, sanitize (pure)        │
│  internal/viewer — embedded static files               │
└────────────────────────────────────────────────────────┘
         │ SQLite
         ▼
  <project_root>/.telltale/telltale.db
```

Data flows in one direction: `cmd` → `store` for writes; `store` → `norm` → `rules` → `export` for reads. Internal packages do not call `os.Exit` or read from `os.Stdin`. No internal package imports another internal package except `export` importing `norm` and `rules` (for pre-normalised data).

## Components and Interfaces

### `internal/hook`

```go
// ParsePayload parses raw stdin bytes into a Payload.
// Returns an error if the bytes are not valid JSON or are empty.
func ParsePayload(raw []byte) (Payload, error)

type Payload struct {
    SessionID     string          `json:"session_id"`
    HookEventName string          `json:"hook_event_name"`
    Cwd           string          `json:"cwd"`
    ToolName      *string         `json:"tool_name"`
    ToolInput     json.RawMessage `json:"tool_input"`
    ToolResponse  *string         `json:"tool_response"`
    Prompt        *string         `json:"prompt"`
    Reason        *string         `json:"reason"`
    Permission    json.RawMessage `json:"permission"`
}
```

### `internal/store`

```go
type Store struct { /* unexported */ }

func Open(dbPath string) (*Store, error)
func (s *Store) Close() error
func (s *Store) RecordEvent(p hook.Payload, raw []byte) (seq int, err error)
func (s *Store) RecordReject(raw []byte, errMsg string) error
func (s *Store) GetEvents(sessionID string) ([]Event, error)
func (s *Store) GetSessions() ([]SessionRow, error)
// StopGuardRow holds the stop-guard state for one session.
type StopGuardRow struct {
    SessionID          string
    WarnedAt           time.Time
    LastWarnedEditSeq  int
    WarnCount          int
}

func (s *Store) GetStopGuard(sessionID string) (*StopGuardRow, error)
func (s *Store) UpsertStopGuard(sessionID string, lastEditSeq int) error
type Event struct {
    ID             int64
    SessionID      string
    Seq            int
    ArrivedAt      time.Time
    HookEventName  string
    ToolName       *string
    ToolInputJSON  *string
    ToolResponse   *string
    RawPayload     []byte
}

type SessionRow struct {
    SessionID  string
    FirstSeen  time.Time
    Cwd        string
    EventCount int
}
```

### `internal/norm`

```go
type Classification string
const (
    ClassEdit    Classification = "edit"
    ClassCommand Classification = "command"
    ClassRead    Classification = "read"
    ClassOther   Classification = "other"
)

// knownEditTools is the set of tool names that are always edits.
// knownNonEditTools is the set of tool names that are never edits.
// An unknown tool is an edit only when its name matches a write-pattern
// substring (write, append, replace, delete, remove, create, edit, patch,
// move, rename); otherwise it is "other" regardless of its tool_input keys.
var knownEditTools = map[string]bool{
    "str_replace": true, "fs_write": true,
    "fs_append": true, "delete_file": true,
}
var knownNonEditTools = map[string]bool{
    "read_file": true, "execute_bash": true,
    "run_command": true, "shell": true,
}

type Kind string // prompt, session_start, session_end, stop, guard, permission, command, test_run, edit, read, other

type NormEvent struct {
    store.Event
    Classification Classification
    Kind           Kind // same values as export.EventKind; defined here because export imports norm
    Applied        bool
    IsTestRun      bool
    ExitCode       *int
    IsCached       bool
    Path           *string  // edit and read events only; nil when unavailable
    Command        *string  // nil when unavailable
}

type Pairing struct {
    PreSeq  int
    PostSeq int
}

func ClassifyEvent(e store.Event) NormEvent
func PairEvents(events []store.Event) []Pairing
```

### `internal/rules`

```go
type VerdictLabel string
const (
    Verified   VerdictLabel = "VERIFIED"
    NoChanges  VerdictLabel = "NO_CHANGES"
    Unverified VerdictLabel = "UNVERIFIED"
)

type Severity string
const (
    SeverityError   Severity = "error"
    SeverityWarning Severity = "warning"
    SeverityNote    Severity = "note"
)

type Finding struct {
    RuleID      string
    Explanation string
    Severity    Severity
    Evidence    []int
}

type Verdict struct {
    Label     VerdictLabel
    SessionID string
    Summary   string
    Findings  []Finding
}

// RunVerdict is a pure function: no I/O, no side effects.
// A session is UNVERIFIED if and only if at least one error finding is present.
// Warnings and notes are included in Findings but do not change the verdict.
func RunVerdict(sessionID string, events []norm.NormEvent, pairings []norm.Pairing) Verdict
```

### `internal/export`

```go
// BuildExport assembles the full export struct from pre-normalised data.
func BuildExport(session store.SessionRow, events []norm.NormEvent, pairings []norm.Pairing, verdict rules.Verdict) Export

// UnifiedDiff produces a unified diff string from oldStr and newStr.
// Returns an empty string if both are empty.
func UnifiedDiff(path, oldStr, newStr string) string

// Sanitize replaces homeDir with $HOME and projectRoot with $PROJECT
// in all string fields, and redacts secrets. Returns the sanitised
// export and the number of redactions made.
func Sanitize(e Export, homeDir, projectRoot string) (Export, int)
```

### `internal/viewer`

```go
//go:embed index.html
var FS embed.FS
```

## Data Models

### SQLite schema

```sql
-- Schema version sentinel; bump when DDL changes
CREATE TABLE IF NOT EXISTS schema_version (
    version    INTEGER NOT NULL,
    applied_at TEXT    NOT NULL  -- ISO 8601 UTC
);

-- One row per session encountered
CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    first_seen TEXT NOT NULL,  -- ISO 8601 UTC, set on first event insert
    cwd        TEXT NOT NULL
);

-- One row per hook event received
CREATE TABLE IF NOT EXISTS events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id      TEXT    NOT NULL REFERENCES sessions(session_id),
    seq             INTEGER NOT NULL,
    arrived_at      TEXT    NOT NULL,  -- ISO 8601 UTC, microsecond precision
    hook_event_name TEXT    NOT NULL,
    tool_name       TEXT,              -- NULL if absent
    tool_input_json TEXT,              -- raw JSON object string, NULL if absent
    tool_response   TEXT,              -- NULL if absent
    raw_payload     BLOB    NOT NULL,  -- verbatim stdin bytes
    tree_state      TEXT,              -- schema 2: working-tree snapshot JSON, NULL if unavailable
    UNIQUE(session_id, seq)
);

-- Records for inputs that could not be parsed
CREATE TABLE IF NOT EXISTS rejects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at TEXT    NOT NULL,  -- ISO 8601 UTC
    raw_input   BLOB    NOT NULL,
    error       TEXT    NOT NULL
);

-- Tracks which sessions have been warned by stop-guard.
-- last_warned_edit_seq: the highest applied-edit seq at the time of the last warning.
-- warn_count: number of warnings issued for this session (capped at 3).
CREATE TABLE IF NOT EXISTS stop_guards (
    session_id           TEXT    PRIMARY KEY,
    warned_at            TEXT    NOT NULL,  -- ISO 8601 UTC, time of last warning
    last_warned_edit_seq INTEGER NOT NULL,  -- applied-edit seq at last warning
    warn_count           INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_events_session_seq
    ON events(session_id, seq);
```

**Sequence number assignment** is done inside a `BEGIN IMMEDIATE` transaction:

```sql
BEGIN IMMEDIATE;
SELECT COALESCE(MAX(seq), 0) + 1 FROM events WHERE session_id = ?;
INSERT INTO events (session_id, seq, arrived_at, ...) VALUES (?, ?, ?, ...);
COMMIT;
```

`BEGIN IMMEDIATE` acquires a write lock at transaction start, so two concurrent `record` processes cannot both read the same `MAX(seq)` before either has committed.

### JSON export schema

A `null` value means "Kiro did not send this field"; the viewer shows it as "unavailable". A `null` is never a guessed or defaulted value.

```json
{
  "schema_version": 1,
  "exported_at": "<ISO 8601 UTC>",
  "tool": {"name": "telltale", "version": "<semver>"},
  "sanitized": false,
  "redactions": 0,
  "session": {
    "session_id": "<string>",
    "cwd": "<string>",
    "first_seen": "<ISO 8601 UTC>",
    "last_seen": "<ISO 8601 UTC>",
    "event_count": 15
  },
  "events": [
    {
      "seq": 1,
      "arrived_at": "<ISO 8601 UTC>",
      "hook_event_name": "<string>",
      "kind": "<prompt|session_start|session_end|stop|guard|permission|command|test_run|edit|read|other>",
      "tool_name": "<string | null>",
      "tool_input": "<object | null>",
      "tool_response": "<string | null>",
      "classification": "<edit|command|read|other>",
      "applied": false,
      "is_test_run": false,
      "exit_code": "<integer | null>",
      "is_cached": false,
      "diff": "<unified diff string | null>",
      "prompt": "<string | null>",
      "reason": "<string | null>",
      "path": "<string | null>",
      "command": "<string | null>",
      "message": "<string | null; only the guard kind has one>",
      "payload": "<object | null>"
    }
  ],
  "pairings": [
    { "pre_seq": 1, "post_seq": 2 }
  ],
  "verdict": {
    "verdict": "<VERIFIED|NO_CHANGES|UNVERIFIED>",
    "session_id": "<string>",
    "summary": "<one plain-English sentence>",
    "findings": [
      {
        "rule_id": "<string>",
        "explanation": "<string>",
        "severity": "<error|warning|note>",
        "evidence": [1, 2]
      }
    ]
  }
}
```

**`kind` values** — the viewer switches on this; it never re-derives it:
- `prompt` — UserPromptSubmit
- `session_start` — SessionStart
- `session_end` — SessionEnd
- `stop` — Stop
- `permission` — PermissionRequest
- `test_run` — command event that is a test run (PostToolUse or PreToolUse)
- `command` — non-test-run command event
- `edit` — edit event (PostToolUse or PreToolUse for an edit tool)
- `read` — read_file event
- `other` — everything else

#### Full example — `testdata/kiro-3.8.1/median-fix.hooks.jsonl`

The session `sess_bb0504ed-2ad3-411d-8b1f-5a0d25ba9221` from `median-fix.hooks.jsonl` contains (in received order):

| seq | hook_event_name | tool_name | kind | classification | applied | is_test_run | exit_code |
|---|---|---|---|---|---|---|---|
| 1 | UserPromptSubmit | — | prompt | other | false | false | null |
| 2 | SessionStart | — | session_start | other | false | false | null |
| 3 | PreToolUse | execute_bash | test_run | command | false | true | null |
| 4 | PermissionRequest | execute_bash | permission | other | false | false | null |
| 5 | PostToolUse | execute_bash | test_run | command | false | true | 1 |
| 6 | PreToolUse | read_file | read | read | false | false | null |
| 7 | PostToolUse | read_file | read | read | false | false | null |
| 8 | PreToolUse | str_replace | edit | edit | false | false | null |
| 9 | PermissionRequest | str_replace | permission | other | false | false | null |
| 10 | PostToolUse | str_replace | edit | edit | true | false | null |
| 11 | PreToolUse | execute_bash | test_run | command | false | true | null |
| 12 | PermissionRequest | execute_bash | permission | other | false | false | null |
| 13 | PostToolUse | execute_bash | test_run | command | false | true | 0 |
| 14 | Stop | — | stop | other | false | false | null |
| 15 | SessionEnd | — | session_end | other | false | false | null |

Pairings: (3,5), (6,7), (8,10), (11,13).

Verdict: `VERIFIED` — applied edit at seq 10, last test run (seq 13) passed with exit code 0 after the edit.

The full JSON export for this session is committed at `testdata/export/median-fix.export.json`.

## Package layout

```
cmd/telltale/
    main.go            — os.Exit wrapper; routes to subcommand handlers
    record.go          — telltale record
    verdict.go         — telltale verdict
    stopguard.go       — telltale stop-guard
    export.go          — telltale export
    init.go            — telltale init
    sessions.go        — telltale sessions
    open.go            — telltale open

internal/hook/
    types.go           — Go structs for every payload shape; JSON tags
    parse.go           — ParsePayload([]byte) → (Payload, error)

internal/store/
    event.go           — Event type (read model)
    store.go           — Store type; Open, Close, RecordEvent, GetEvents,
                         GetSessions, RecordReject, GetStopGuard, UpsertStopGuard
    schema.go          — CREATE TABLE statements; schema migration sentinel
    migrations.go      — versioned DDL applied on first open

internal/norm/
    classify.go        — ClassifyEvent, IsEdit, IsCommand, IsTestRun,
                         IsApplied, ExitCode, IsCached
    testpatterns.go    — DefaultTestPatterns
    pair.go            — PairEvents([]store.Event) → []Pairing

internal/rules/
    rules.go           — RunVerdict([]store.Event, []norm.Pairing) → Verdict
    findings.go        — one function per rule, returning []Finding

internal/export/
    export.go          — BuildExport(session, events, pairings, verdict) → Export
    diff.go            — UnifiedDiff(oldStr, newStr string) → string
    sanitize.go        — Sanitize(export, homeDir, projectRoot) → (Export, int)
    schema.go          — Export, Event, Pairing, Verdict, Finding structs + JSON tags

internal/viewer/
    index.html         — placeholder; real viewer from browser-viewer spec
    embed.go           — //go:embed index.html; var FS embed.FS

testdata/
    kiro-3.8.1/        — real payloads (read-only)
    export/
        median-fix.export.json  — hand-verified sample export (committed in Task 1)
```

## Event normalisation rules

### Edit classification (REQ-2 AC 8)

A `PostToolUse` or `PreToolUse` event is classified as an **edit** when:

1. `tool_name` is in the **known edit set**: `str_replace`, `fs_write`, `fs_append`, `delete_file`, **or**
2. `tool_name` is not in the known edit set and not in the **known non-edit set** (`read_file`, `execute_bash`, `run_command`, `shell`) and `tool_name` itself matches a **write-pattern substring** (case-insensitive): `write`, `append`, `replace`, `delete`, `remove`, `create`, `edit`, `patch`, `move`, `rename`.

An unknown tool whose name does **not** match any write-pattern is classified as `"other"`, **even if its `tool_input` contains a `path` key**. Read-only tools such as `grep_search`, `glob`, and `list_directory` take a `path` argument and must not be counted as edits.

**Known limit** (amended in the fourth round, task 26): files changed by a shell command (`sed -i`, a code generator, `git checkout`) are not *edits*, but inside a git work tree they are seen as changes through working-tree snapshots (task 23). The limit that remains applies only outside git, when git is missing, or when every capture timed out: there Tell-Tale sees only edits made through Kiro's edit tools, and the verdict says so with `CHANGE_TRACKING_LIMITED`.

### Applied edit (REQ-2 AC 9)

An edit is applied when `hook_event_name == "PostToolUse"` and `strings.Contains(strings.ToLower(tool_response), "cancelled")` is false and `strings.HasPrefix(strings.ToLower(strings.TrimSpace(tool_response)), "error")` is false.

### Command classification (REQ-2 AC 10–11)

`tool_name` ∈ `{execute_bash, run_command, shell}`.

Exit code: scan `tool_response` for the last match of the regular expression `Exit Code: (-?\d+)` and parse the captured group as an integer.

### Test-run classification (REQ-2 AC 12)

The command string is `tool_input["command"]` (or `tool_input["cmd"]` if `command` is absent). A command is a test run when that string contains, case-insensitively, any element of the configurable patterns list. The default list (stored in `internal/norm/testpatterns.go`) is:

```
go test, npm test, pnpm test, yarn test, pytest, cargo test, mvn test, gradle test, make test
```

The list is overridable via a `.telltale/config.json` file in the project root with key `"test_patterns": [...]`. If the config file is absent or malformed, the default list is used silently.

### Pairing algorithm (REQ-2 AC 13)

```
Input: events []Event sorted ascending by seq
Output: pairings []Pairing

pending := map[(tool_name, tool_input_json)][]seq{}

for each event e in order:
    key := (e.tool_name, e.tool_input_json)
    if e.hook_event_name == "PreToolUse":
        pending[key] = append(pending[key], e.seq)
    if e.hook_event_name == "PostToolUse":
        if len(pending[key]) > 0:
            pre_seq := pending[key][0]
            pending[key] = pending[key][1:]  // consume oldest
            emit Pairing{PreSeq: pre_seq, PostSeq: e.seq}
        // else: PostToolUse with no matching Pre; left unpaired
```

`tool_input_json` is the canonical JSON string stored in the database (key-sorted, no whitespace). Two `tool_input` objects are equal when their canonical JSON representations are equal.

`PermissionRequest` events are stored but not considered for pairing; they are neither `PreToolUse` nor `PostToolUse`.

An event with no `tool_name` or no `tool_input` is never paired: equality cannot be shown, and nothing is guessed. Input is sorted by `seq` before pairing, and a `PostToolUse` pairs with the *oldest* unpaired match (FIFO), as in the pseudocode above.

## Verdict rules

| Rule ID | Severity | Fires when |
|---|---|---|
| `EDIT_AFTER_LAST_TEST` | error | A change (applied edit, or command that changed files; fourth round) comes after the last test-run `PostToolUse`, and at least one test run exists. A change inside a command whose tests ran last is covered by that run. |
| `NO_TEST_RUN` | error | At least one change exists and no test-run `PostToolUse` exists. |
| `LAST_TEST_FAILED` | error | At least one applied edit exists, and the test-run `PostToolUse` with the highest `seq` has `test_outcome` failed (its output shows a failure, or its exit code is not 0; fourth round). With no change there is nothing to verify, so the session is `NO_CHANGES` and the failure shows only as `FAILED_CHECK_NOT_RERUN`. |
| `TEST_RESULT_UNAVAILABLE` | error | The last test-run `PostToolUse` after the last change has `test_outcome` unavailable: no readable pass or failure, and an exit code that is missing or may belong to another command. |
| `TEST_ORDER_UNKNOWN` | error | The last change made by a command that also ran tests, where the tests were not the command's last segment, and no test run follows it (fourth round). |
| `FAILED_CHECK_NOT_RERUN` | warning | Eighth round, replaces `FAILED_COMMAND_NOT_RERUN` (which the recorder no longer emits; the viewer still renders it in old exports). One finding. A check (a test run, or a build, lint or type-check command; `norm.Checks`) failed and no later passing check of the same tool has the same or a wider target (task 41). Shown; does not affect the verdict. |
| `CACHED_TEST_RESULT` | note | A test-run `PostToolUse` contains `(cached)` and at least one applied edit has `seq` < that test run's `seq`. A cached pass is valid evidence the same code passed before. Never changes the verdict; shown with the explanation "This pass came from Go's test cache: the same code and tests passed in an earlier run." |
| `CHANGE_TRACKING_LIMITED` | note | No event of the session carries a working-tree snapshot (fourth round). Never changes the verdict. |

Overall verdict:
- `VERIFIED`: at least one change exists, no findings of severity `"error"`, last test run passed (`test_outcome`), not before the last change.
- `NO_CHANGES`: no changes (applied edits or commands that changed files).
- `UNVERIFIED`: at least one finding of severity `"error"` exists.

**Verdict iff property**: a session is `UNVERIFIED` if and only if at least one error finding is present. Findings of severity `"warning"` or `"note"` are shown but do not change the verdict.

The verdict object includes a `summary` string: one plain-English sentence. Defaults:
- `VERIFIED`: "The last change was followed by a passing test run: go test ./... (step 13)." (names the run; fourth round)
- `NO_CHANGES`: "Tell-Tale saw no file change in this session." (was "No file was changed in this session.")
- `UNVERIFIED`: built from the first error finding, naming the file/command if known. Example: "mathx/median.go was edited after the last test run, so nothing shows the change works."

`internal/rules` has no I/O. `RunVerdict(sessionID string, events []norm.NormEvent, pairings []norm.Pairing) Verdict` takes pre-fetched data and returns a pure result.

## Concurrency and sequence ordering

Two concurrent `telltale record` calls for the same session race to assign the next sequence number. The design uses `BEGIN IMMEDIATE` (which acquires a write lock at transaction start in SQLite WAL mode) to ensure the `SELECT MAX(seq)` and the `INSERT` are atomic. The loser blocks until the winner commits, then observes the winner's row and uses `MAX(seq)+1` correctly.

For different sessions, no serialisation is needed; each session's sequence is independent.

Within one process, a `Store` holds a single SQLite connection (`db.SetMaxOpenConns(1)`). Goroutines sharing a `Store` queue in `database/sql`, which has no deadline. Across processes, `BEGIN IMMEDIATE` plus `busy_timeout(5000)` serialise writers, so a `record` process gives up with `SQLITE_BUSY` only after waiting 5 s for the lock. (Amended in task 3: with the default unbounded pool, the P1 property test with about 100 goroutines on one `Store` failed with `SQLITE_BUSY` at exactly the 5 s timeout under `-race`, because every connection contended for the file lock. Sequence numbers were never wrong; late writers timed out.)

SQLite in WAL mode allows concurrent readers and one writer. `record` is a writer; `verdict`, `export`, `sessions`, and `open` are readers and do not need transactions.

## Property-based testing library

This spec uses **`pgregory.net/rapid`** (not `testing/quick`).

Rationale: `rapid` supports stateful machine testing (needed for the concurrent sequence-number property), generates shrinkable counterexamples (makes failures actionable), has explicit support for custom generators (needed to generate arbitrary-but-valid event sequences), and is maintained actively. `testing/quick` has no shrinking, no stateful testing, and limited generator control.

## Correctness properties

The following properties are encoded as `rapid` tests in `internal/store/`, `internal/norm/`, `internal/rules/`, and `internal/export/`.

| # | Property | Package | Key invariant |
|---|---|---|---|
| P1 | Sequence numbers are strictly increasing and gapless within a session for any interleaving of concurrent `record` calls. | `internal/store` | For N events recorded in any order: `seq` values are a permutation of 1..N with no gaps and no duplicates. |
| P2 | Export round-trip: `BuildExport` → marshal to JSON → unmarshal → compare equals the original struct. | `internal/export` | Lossless serialisation. |
| P3 | Sanitize never leaves the literal home directory string in any string field of the output. | `internal/export` | After `Sanitize`, no string field contains the original `homeDir` value. |
| P4 | Sanitize never leaves the literal project root string in any string field of the output. | `internal/export` | After `Sanitize`, no string field contains the original `projectRoot` value. |
| P5 | The verdict is `VERIFIED` if and only if: at least one applied edit exists, no error findings are present, the last test-run `PostToolUse` exit code is 0, and its `seq` is greater than the `seq` of every applied edit. | `internal/rules` | Verdict ↔ definition. |
| P6 | The verdict is `NO_CHANGES` if and only if no applied edits exist. | `internal/rules` | Verdict ↔ definition. |
| P7 | Pairing is injective: each `PreToolUse` seq appears in at most one pairing, and each `PostToolUse` seq appears in at most one pairing. | `internal/norm` | No event is paired twice. |
| P8 | A `PostToolUse` is never paired with a `PreToolUse` that comes after it in sequence order. | `internal/norm` | Causality: post cannot precede pre. |
| P9 | For any sequence of events, `NO_TEST_RUN` fires if and only if at least one applied edit exists and there is no test-run `PostToolUse`. | `internal/rules` | Rule definition. |
| P10 | `record` on empty input exits 0 and inserts exactly one row into `rejects` with no row in `events`. | `internal/store` | Reject path correctness. |
| P11 | The verdict is `UNVERIFIED` if and only if at least one finding of severity `"error"` is present. | `internal/rules` | Verdict iff property; warnings and notes never change the verdict. |
| P12 | A `grep_search`, `glob`, or `list_directory` tool event (or any tool whose name does not match a write-pattern) is never classified as an edit, even when its `tool_input` contains a `path` key. | `internal/norm` | Edit classification safety: a false positive (read classified as edit) produces a wrong UNVERIFIED; a false negative (edit classified as read) produces a wrong VERIFIED. When unsure, do not classify as edit. |

## Error Handling

- `record` and `stop-guard` never exit non-zero on bad input from the agent; they write to `rejects` and exit 0. This prevents hook errors from breaking the agent.
- `record` exits non-zero only when the SQLite database cannot be opened or written (filesystem error, permissions).
- `stop-guard` stderr message format: one or two plain-English sentences starting with `telltale:`, naming the finding and the exact next step. Example: `telltale: mathx/median.go was edited after the last test run, so nothing shows the change works. Run the tests before you finish.`
- `stop-guard` warns at most 3 times per session and never twice for the same edit state. It checks `last_warned_edit_seq`: if the highest applied-edit seq has not advanced since the last warning, it exits 0 silently.
- `verdict`, `export`, `sessions`: non-zero exit with stderr message on unknown session ID or I/O error.
- `init`: non-zero exit if hook file exists and `--force` is not set.
- `open`: non-zero exit if the port is in use.
- All subcommands log errors to stderr only; stdout is reserved for structured output.

## Testing Strategy

- Unit tests for every pure function in `internal/norm`, `internal/rules`, `internal/export`.
- Table-driven tests with cases drawn directly from `testdata/kiro-3.8.1/` fixtures.
- Property-based tests using `pgregory.net/rapid` for P1–P10 (see Correctness properties above).
- Integration tests in `cmd/telltale/` that drive subcommand handler functions directly (no subprocess).
- End-to-end test (`TestE2E`) that feeds every `.hooks.jsonl` fixture through record → verdict → export and asserts the expected verdict for each file.
- All tests run with `CGO_ENABLED=0 go test ./...`; no build tags skip tests.

## Assumptions

1. **Kiro sends `cwd` on every payload.** The design derives the project root from `cwd`. If `cwd` is absent or empty, `record` falls back to the process working directory and records the event with `cwd` stored as `"unavailable"`. This is a best-effort fallback; the steering file lists `cwd` as present on every payload.

2. **SQLite WAL mode is sufficient for concurrent writers.** The `BEGIN IMMEDIATE` strategy prevents sequence-number collisions. If more than one writer is active at a time (unlikely: hooks fire sequentially per Kiro turn), the loser retries on `SQLITE_BUSY` with a 50 ms timeout, up to 5 retries. If retries are exhausted, the event is written to `rejects`.

3. **`PermissionRequest` is treated as a non-pairable metadata event.** It fires between `PreToolUse` and `PostToolUse` but carries no unique tool-call identity. Including it in pairing would require a tool-call ID, which Kiro does not provide. It is stored and exported as `classification: "other"`.

4. **Unknown write tools are classified by tool name, not by input key pattern.** Since Kiro may add tools without notice, the write-pattern tool-name heuristic (REQ-2 AC 8) covers common verb-based names. Using tool-name matching instead of input-key matching prevents read-only tools such as `grep_search`, `glob`, and `list_directory` from being misclassified as edits (they all have `path` keys). The known limit (now only outside git): files changed by shell commands are not seen as edits. A false positive (read classified as edit) produces a wrong UNVERIFIED; a false negative (edit classified as other) produces a wrong VERIFIED. When uncertain, do not classify as edit.

5. **Test-pattern matching is substring, case-insensitive.** A command `cd /work && go test ./...` matches `go test`. This is intentionally broad to avoid false negatives from path prefixes.

6. **Exit code parsing uses the last `Exit Code: N` occurrence.** Some commands chain multiple sub-commands; the last exit code reflects the final outcome. This matches observed Kiro behaviour.

7. **`--sanitize` redaction uses fixed regex patterns.** The pattern list in REQ-5 AC 31 is not exhaustive for all possible secret formats; it covers the common cases observed in Kiro sessions (GitHub tokens, OpenAI keys, Bearer tokens, `.env` style assignments). Users who need stronger redaction should post-process the export.

8. **`telltale open` generates export in memory without `--sanitize`.** The in-memory export for the viewer is not sanitised by default. If the user wants a sanitised viewer, they should use `telltale export --sanitize` and serve the file separately.

9. **The browser viewer placeholder is a minimal valid HTML file.** `internal/viewer/index.html` contains a valid HTML5 document with a "viewer placeholder" message. It will be replaced wholesale by the browser-viewer spec; no logic from it carries forward.

10. **Config file (`.telltale/config.json`) absence is silent.** Missing or malformed config silently uses defaults. No error is printed; this avoids noise in hook output.

11. **`seq` starts at 1.** The first event of a session has `seq = 1`. This is a 1-based index. Property P1 is defined over 1..N.

12. **`arrived_at` uses Go's `time.Now().UTC()` with microsecond truncation.** Sub-microsecond precision is discarded to keep SQLite text format compact. ISO 8601 format: `2006-01-02T15:04:05.000000Z`.

13. **`FAILED_COMMAND_NOT_RERUN` checks the exact `tool_input.command` string.** If the user reruns a command with a slightly different invocation (e.g., added a flag), it is not considered a rerun of the original. This is intentionally strict.

14. **`CACHED_TEST_RESULT` is a note, not an error or warning.** Go's test cache is keyed on content, so a cached pass is valid evidence that the exact code passed before. The finding is shown so the developer is informed, but it never changes the verdict from `VERIFIED` to `UNVERIFIED`. A session with a cached pass after the last edit is `VERIFIED` with one note.

15. **The export diff for `str_replace` is computed from `oldStr`/`newStr` only.** No file I/O is performed during export. The diff is a synthetic unified diff with no filename context lines beyond `--- a/path` and `+++ b/path` derived from `tool_input.path`.

---

## Amendments (2026-12-02)

Six problems were identified in a spec review. All three documents (requirements.md, design.md, tasks.md) and Task 1's produced files (internal/export/schema.go, its test, testdata/export/median-fix.export.json, go.mod) were updated in one commit.

### 1. Edit classification fixed (issue: read-only tools misclassified as edits)

**Problem:** The original rule classified any unknown tool as an edit when its `tool_input` contained a `path` key. Tools like `grep_search`, `glob`, and `list_directory` all carry `path` and would trigger UNVERIFIED on sessions that only looked around.

**Fix:** Classification now uses tool-name matching only. Known edit tools (`str_replace`, `fs_write`, `fs_append`, `delete_file`) are always edits. Unknown tools are edits only when their *name* matches a write-pattern substring (write, append, replace, delete, remove, create, edit, patch, move, rename). A tool whose name does not match — including `grep_search`, `glob`, `list_directory` — is `"other"` regardless of its input keys.

**Known limit added** to both design.md and product steering: files changed by shell commands (`sed -i`, generators, `git checkout`) are not seen as edits; Tell-Tale sees only edits made through Kiro's edit tools.

**New test cases required:** `grep_search` with a `path` key → `"other"`; `list_directory` with a `path` key → `"other"`; `custom_writer` → `"edit"`; `custom_lister` → `"other"`. Added to task 4.

**New property added:** P12 — a tool not matching a write-pattern is never classified as an edit, even with a `path` key.

### 2. CACHED_TEST_RESULT demoted to note (issue: valid evidence caused UNVERIFIED)

**Problem:** `CACHED_TEST_RESULT` was severity `"warning"`, and "UNVERIFIED = anything else" meant it contributed to UNVERIFIED. Go's test cache is content-keyed, so a cached pass is genuine evidence the code passed.

**Fix:** `CACHED_TEST_RESULT` is now severity `"note"` with explanation "This pass came from Go's test cache: the same code and tests passed in an earlier run." A note never changes the verdict. Verdict logic: `UNVERIFIED` iff at least one `"error"` finding exists. Warnings and notes are shown but do not affect the verdict.

**Updated:** rule table, verdict definition (REQ-3 AC 17), correctness properties (P5 and new P11), task 6 test cases (cached pass after last edit → VERIFIED with one note).

### 3. TEST_RESULT_UNAVAILABLE added (issue: missing exit code gave UNVERIFIED with no finding)

**Problem:** A test run with no `Exit Code:` tail (e.g., a background command) produced UNVERIFIED but no finding, so the agent had no explanation.

**Fix:** New rule `TEST_RESULT_UNAVAILABLE` (severity `"error"`): the last test-run PostToolUse after the last applied edit has no readable exit code. Added to rule table, REQ-3 AC 15, and task 6 test cases.

**New property added:** P11 — verdict is UNVERIFIED if and only if at least one error finding is present (closing the gap where UNVERIFIED could have zero findings). Added to correctness properties and task 6 property tests.

### 4. Stop guard revised: per-edit-seq, max 3 times (issue: once-per-session too coarse)

**Problem:** A session with multiple turns would only get one warning, then every subsequent Stop would be silent even after new unverified edits. Conversely, re-warning for the same edit state wastes a turn.

**Fix:** The stop guard records `last_warned_edit_seq` and `warn_count` in `stop_guards`. It warns when: verdict is UNVERIFIED AND the highest applied-edit seq has advanced past `last_warned_edit_seq` AND `warn_count < 3`. Never warns twice for the same edit state; never more than 3 times total.

**Updated:** REQ-4 AC 23–26, SQLite schema (`stop_guards` table gains `last_warned_edit_seq` and `warn_count`), store interface (`IsWarned`/`MarkWarned` replaced by `GetStopGuard`/`UpsertStopGuard`), task 8 and task 9 test cases.

### 5. Export schema extended with viewer convenience fields (issue: viewer had to re-derive classification)

**Problem:** The export lacked fields the viewer needs to display events meaningfully without re-implementing classification logic.

**Fix:** Added to `ExportEvent`: `kind` (one of `prompt`, `session_start`, `session_end`, `stop`, `permission`, `command`, `test_run`, `edit`, `read`, `other`), `prompt` (string or null), `reason` (string or null), `path` (string or null), `command` (string or null), `payload` (full payload object or null). Added to `SessionSummary`: `last_seen`, `event_count`. Added top-level `tool` (`{name, version}`), `sanitized` (bool), `redactions` (int). Added `summary` to `Verdict`. `null` means "Kiro did not send this"; the README in design.md says the viewer shows null as "unavailable". Schema version stays 1 (nothing shipped).

**Updated:** schema.go, schema_test.go, median-fix.export.json, REQ-5 AC 28–29, the JSON schema block in design.md, `internal/norm` and `internal/export` interfaces.

### 6. Verdict summary field added (issue: verdict text was machine-only)

**Problem:** The verdict object had no human-readable summary; callers had to build one from findings.

**Fix:** `Verdict` gains a `summary` string: one plain-English sentence. `VERIFIED`: "The last change was followed by a passing test run." `NO_CHANGES`: "No file was changed in this session." `UNVERIFIED`: built from the first error finding, naming file/command when known. Added to REQ-3 AC 17a, design.md `internal/rules` interface, task 6, and the fixture.

### 7. Housekeeping

- Module path corrected from `github.com/telltale/telltale` to `github.com/jacoboi33/telltale` in go.mod and all import paths.
- Task 1 ticked as done in tasks.md.
- Full spec cross-checked; no further verdict-correctness issues found.

### 6. `norm` owns `Kind`; `store.Event` added in task 4 (task 4)

**Problem:** `norm.NormEvent` used `export.EventKind`, but `export.BuildExport` takes `norm.NormEvent`. That is an import cycle. Also `store.Event`, which `ClassifyEvent` takes, did not exist yet (task 8 adds only the read methods).

**Fix:** `norm` defines its own `Kind` with the same string values; `BuildExport` converts with `export.EventKind(n.Kind)`. The `store.Event` type moved into `internal/store/event.go`, added in task 4. Task 8 adds `GetEvents` and the other read methods. `Path` is now set only for edit and read events, matching the export schema ("the file an edit or read event touched"), so a `grep_search` path is not reported as a touched file.

### 7. Task 6: LAST_TEST_FAILED needs an applied edit (issue: P6 and P11 contradicted each other)

**Problem:** P6 says `NO_CHANGES` iff no applied edits. P11 says `UNVERIFIED` iff an error finding exists. A session with no edits and a failing test run satisfied both conditions' premises: `LAST_TEST_FAILED` as written (no edit condition) would be an error, forcing `UNVERIFIED` and breaking P6.

**Fix:** `LAST_TEST_FAILED` fires only when an applied edit exists. A failing test with no edits still appears as the `FAILED_COMMAND_NOT_RERUN` warning. The `RunVerdict` signature in the rules section now matches the interface block (`sessionID`, `[]norm.NormEvent`). `pairings` is accepted but unused by v1 rules. `CACHED_TEST_RESULT` is emitted as one finding listing every cached test run that follows an applied edit.

### 8. Task 7: golden export corrected; permission requests carry no tool class (task 7)

**Problem:** `testdata/export/median-fix.export.json` did not match the fixture it claims to export. Its first prompt was invented text, `payload` was `null` on every event although the schema says it holds the recorded payload, and the SessionEnd `reason` was `null` although the fixture sends `client_disconnect`. The golden also showed PermissionRequest events as `other` with no command, while `norm.ClassifyEvent` still classified them by tool name (`command`, `is_test_run` true, a command string; `edit` for `str_replace`).

**Fix:** The golden now carries the real prompt, payloads and reason. `ClassifyEvent` returns classification `other` and kind `permission` for every PermissionRequest and sets no derived fields, since a permission request asks to run a tool and is not the run. No verdict rule depended on the old behaviour (all tests pass). `BuildExport` stamps `exported_at` with the current time and the golden test overwrites it. Diffs are built only for applied edits whose input has both `oldStr` and `newStr`, with the path made relative to the session `cwd`; `fs_write` and `fs_append` get `diff: null` because the recording holds no "before" content. `SessionRow` is added to `internal/store/event.go` now, since `BuildExport` needs it; task 8 adds the read methods.

### 9. Task 9: record/stop-guard behaviour the design left open; empty-command crash (task 9)

**Problem:** (a) The design did not say what `record` does with valid JSON that lacks `session_id` or `hook_event_name`, nor which database receives a reject when stdin is not JSON (there is no `cwd` to read). (b) It did not say what `stop-guard` does when the database fails. (c) `failedCommandNotRerun` in `internal/rules` indexed `key[0]` on the command string, so a failed command whose `command` field is `""` panicked. Task 9 made it reachable through `record`; the export property test found it.

**Fix:** (a) `hook.ParsePayload` rejects a payload with no `session_id` or `hook_event_name`, since it cannot be filed under a session. A reject goes to the database under the payload's `cwd` when the JSON has one, otherwise under the process working directory. (b) `stop-guard` exits 0 with the error on stderr when the database fails. Exit 1 would send Kiro back to work with no `stop_guards` row to ever end the loop. `record` still exits 1 on a database failure, as REQ-1 says. (c) The rule treats an empty command as a known command. A regression test covers it. The stop-guard "highest applied-edit seq" is the maximum `seq` of events that are edits and applied; the Stop event is recorded first, so the verdict sees it.

### Task 10: `verdict` finds its database from the working directory

`verdict` has no payload, so REQ-9 AC 54 (project root from `cwd`) cannot apply. It reads `<working directory>/.telltale/telltale.db` and exits 1 with a message if that file does not exist, rather than creating an empty database. Its `--json` object has the four keys REQ-3 AC 20 names plus `summary`, matching the export's verdict object. `findings` is always an array, never `null`.

### Task 11: `export` defaults the session and the output

REQ-5 shows `--session` and `--out` as required. `export` follows `verdict` instead: without `--session` it uses the most recent session, and without `--out` it writes the JSON to stdout. An unknown session exits 1 before any file is touched. With `--sanitize` the home directory comes from `os.UserHomeDir()` and the project root from the session's stored `cwd` (not the process working directory); the redaction count goes to stderr as `telltale: N redactions made`. Without `--sanitize` stderr is silent. `verdict` and `export` share one `loadSession` helper in `cmd/telltale`.

### Task 12: `init`, `sessions` and `open` details the design left open

- **Hook file format.** No Kiro hook-file schema is documented in the spec or the fixtures, so `init` writes `{"name": "telltale", "hooks": {"<Event>": [{"command": "telltale record"}]}}` with `Stop` mapped to `telltale stop-guard`. This shape is an assumption, not measured against Kiro; check it against Kiro's loader before relying on it.
- **`init` output.** It prints `wrote .kiro/hooks/telltale.json`, and `updated .gitignore` only when it changed that file. A refused `init` (file exists, no `--force`) touches nothing, including `.gitignore`.
- **`sessions` without a database** prints nothing and exits 0, the same as an empty database. Like `verdict` it reads `<working directory>/.telltale/telltale.db` and never creates it. Start time is UTC with microseconds. A session with no events shows `UNKNOWN`. `--json` prints `[]` when there are none.
- **`open`** resolves the session once at start (unknown session or missing database exits 1 before listening), then rebuilds `/export.json` on each request so a live session shows new events. `--port 0` picks a free port and the printed URL shows the real one. It accepts only GET and HEAD, serves only the embedded files, and shuts down on Ctrl-C. A port already in use exits 1 with the error on stderr.
- **Viewer package.** `internal/viewer` exports `Files` (`embed.FS`) holding `index.html`, a placeholder. The task needs no `node --test` since the placeholder has no script.

## Amendments (2026-12-02, second round)

Tasks 15–20. The first six items below were decisions this round left open; each names what was chosen.

### 15. The guard leaves a trace (task 15)

- **Where.** `runStopGuard` records the event after `guard` has updated `stop_guards`, by calling `Store.RecordEvent` with a `hook.Payload` parsed from the JSON below. No new store method. The event gets the next `seq` and `arrived_at` like any other event.
- **Payload.** `{"hook_event_name":"TelltaleGuard","session_id":…,"cwd":…,"message":…,"findings":[…],"verdict":"UNVERIFIED"}`. `message` is the stderr text without its trailing newline. `findings` is the list of rule IDs of the error findings, because only those make a session `UNVERIFIED`; warnings and notes the verdict also lists are not what the guard warned about. `cwd` is the Stop payload's `cwd`, which is the string `unavailable` when Kiro sent none.
- **Failure.** If the guard event cannot be written, the warning still goes to stderr and the exit code is still 1, with the write error added on a second stderr line. The agent hearing the warning matters more than the trace.
- **Rules and pairing.** `norm.ClassifyEvent` gives `TelltaleGuard` classification `other` and kind `guard`, with no tool name, so no rule sees an edit, command or test run. `PairEvents` only looks at `PreToolUse` and `PostToolUse`.
- **Export.** `norm.Kind` and `export.EventKind` gain `guard`. `ExportEvent` gains `message` (`*string`). `convertEvent` reads it from the payload only when the hook event is `TelltaleGuard`; it is `null` otherwise. The JSON schema block above and the golden `testdata/export/median-fix.export.json` gain `"message": null` on every event. `Sanitize` covers `message`.
- **Side effect on counts.** `session.event_count` and the `sessions` listing count the guard event, since it is a stored event. The product rule "a field Kiro did not send is stored as unavailable" is unaffected: the guard event is Tell-Tale's own, and the viewer can tell it apart by `kind`.

### 16. `init --no-guard`; two-line output (task 16)

`init` builds the hook file from one template with the `Stop` line included or not. With `--no-guard` there is no `Stop` key at all, so the `Stop` event is not recorded either. That is what "without the Stop entry" says; a record-only `Stop` entry would be a different feature. Output is always two lines: `wrote .kiro/hooks/telltale.json` (followed by ` and updated .gitignore` when it changed that file), then `view a session with: telltale open`.

### 17. Version (task 17)

`export.ToolVersion` changes from a constant to a `var` set to `"0.1.0"` so `-ldflags "-X github.com/jacoboi33/telltale/internal/export.ToolVersion=…"` works. `telltale version` prints that variable and a newline.

### 18. Export and open defaults (task 18)

`export` already defaulted to the most recent session and to stdout (task 11). `--out -` is new and means stdout. `open` already defaulted to the most recent session and printed its URL (task 12). `--no-browser` is new. The launcher is a package variable in `cmd/telltale` (`openBrowser`) so tests replace it; `browserCommand(goos, url)` returns the command for each OS and is tested as a pure function. The launcher runs after the listener is up and the URL is printed, starts the command without waiting for it, and ignores errors.

### 19. Makefile (task 19)

Three targets and no `.PHONY` line, since the spec asks for nothing else. No file or directory at the repository root is named `build`, `test` or `install`, so make does not treat the targets as up to date. `make test` sets `CGO_ENABLED=0` for `go test`, as tech.md requires.

### 20. Real run and timing (task 20)

`scripts/smoke.sh` builds the binary into a temp directory, replays the fixture, and checks each result. It needs `jq` to rewrite `cwd`. Results are recorded in the section "Measured `record` time" below.

### Measured `record` time (REQ-1 AC 6, non-functional requirement: under 50 ms)

Median wall time of `telltale record` is **10.2 ms**, under the 50 ms target. Four runs of `scripts/smoke.sh` gave medians of 10.6, 10.2, 10.0 and 10.4 ms.

Method: the script forks and execs the binary built with `CGO_ENABLED=0`, with one PostToolUse payload from `stop-exit2-ignored.hooks.jsonl` on stdin, and times the process from fork to exit. One untimed call comes first and creates `.telltale/telltale.db`, because AC 6 excludes the first run. The median is taken over the next 20 calls, which all append to the same session. Machine: macOS, darwin/arm64, Go 1.27.1, local SSD, no other load. The number says nothing about slower disks or a database with many thousands of events.

### Result of the real run (task 20)

`scripts/smoke.sh` passed on its first run, so no fix was needed. With the script's verdict check changed to expect exit 0, it failed with exit 1 and named the check, which shows it does not pass by default. The recorded session ends with 11 events: the 8 fixture payloads, the Stop that `stop-guard` recorded, the `TelltaleGuard` event, and the second Stop.

## Amendments (2026-12-02, third round)

Two defects found by running the built binary.

### 21. Hook file shape (task 21)

The first `init` wrote `{"name": "telltale", "hooks": {"SessionStart": [{"command": …}]}}`, which Kiro CLI 3.8.1 (V3) is not documented to load. `init` now writes the shape measured to work here (it produced every capture in `testdata/kiro-3.8.1/`) and given in Kiro's docs for standalone files: `{"version": "v1", "hooks": [{"name", "trigger", "action": {"type": "command", "command"}, "timeout": 10}]}`. The shape is recorded in `.kiro/steering/kiro-hook-payloads.md`.

- **Entries.** One per trigger, in the order `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SessionEnd`, `Stop`. Names are `telltale-record-<trigger in kebab case>`, and `telltale-stop-guard` for the guard. No matcher.
- **`--no-guard` supersedes AC 59 and task 16.** The `Stop` entry is no longer left out: it runs `telltale record` (named `telltale-record-stop`), so the Stop is still recorded and the agent is still never told. The old reading ("no `Stop` key at all") came from a shape where an entry meant a command; in the new shape a record-only Stop is the same feature minus the guard.
- **Binary not on PATH.** `init` looks up `telltale` with `exec.LookPath`. If it is missing, the commands use the absolute path from `os.Executable`, single-quoted when it contains a space or quote, because a bare name would fail inside Kiro. The path is not resolved through symlinks. If `os.Executable` fails, `init` exits 1 without writing.
- **Output supersedes AC 60 in one case.** The two lines stay as they were. When the absolute path is used, a third stdout line says `telltale is not on PATH, so the hook file runs <path>`. Nothing is added when the bare name is used.
- **Test seam.** `lookPath` and `executablePath` are package variables in `cmd/telltale`. `TestMain` makes the lookup succeed so the output tests do not depend on the machine.
- **Not verified here.** The tests check the file's structure. Whether this Kiro loads a file with an absolute-path command was not run.
- **Stop exit codes.** Exit 1 from a Stop hook made Kiro continue; exit 2 did not. That is already why `stop-guard` returns 1 (task 9).


### 22. Paths relative to the project in what people read (task 22)

Finding explanations, the verdict summary and the stop-guard message named the edited file as recorded, an absolute path such as `/work/toy-go/mathx/median.go`. They now show `mathx/median.go` when the file lies inside the session's project directory, and the recorded path otherwise.

- **Project directory.** The session's `cwd` as stored (`SessionRow.Cwd`, the first event's `cwd`). `loadSession` passes it; `guard` looks it up the same way, so `verdict` and the stop guard agree.
- **API.** `rules.RunVerdictIn(sessionID, project, events, pairings)` is new. `RunVerdict` stays and calls it with an empty project, so `rules` keeps no I/O and existing callers and tests are unchanged. Only the `NO_TEST_RUN` and `EDIT_AFTER_LAST_TEST` explanations name a file, so only they change.
- **When the path stays as recorded.** The project directory is unknown or not absolute (`unavailable`), the path is already relative, the path is outside the project (including a sibling that shares a name prefix, such as `/work/toy-go` against `/work/toy`), or the path is the project directory itself. The check is `filepath.Rel` on the strings, with no file system access and no symlink resolution.
- **Export.** The event `path` member is untouched and the schema has no new member. The export's `verdict.summary` and finding explanations are the same strings `verdict` prints, so they are relative too.
- **Smoke test.** `scripts/smoke.sh` now rewrites `/work/toy-go` in every string of each fixture payload, not just `cwd`, so the edited path lies inside the temp project. It expects the exact stop-guard message `telltale: mathx/median.go was edited and no test command was run, so nothing shows the change works. Run the tests before you finish.` and checks that `verdict` output does not contain the temp directory.

## Amendments (2026-12-02, fourth round: evidence quality)

Requested as the "third amendment" on evidence quality; this file already has a "third round" section (tasks 21-22), so this one is numbered fourth. Tasks 23-27, REQ-12 to REQ-15.

Three live sessions recorded with the real binary showed two wrong answers. Kiro fixed a bug with `sed -i ... && go test ./... 2>&1`, and Tell-Tale said `NO_CHANGES`, "No file was changed in this session". Earlier in the same session `go test ./... 2>&1 | head -30; cat mathx/median.go` printed failing tests and exited 0, because the exit code was `cat`'s, and Tell-Tale would have counted it as a passing test run. The payloads are in `testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl`.

### 23. Working-tree snapshots (task 23)

- **Package.** New `internal/tree`: the `Snapshot` and `Entry` types, `Parse`, `Diff`, and `Capture`. It is the only code that runs `git`. `Diff` and `Parse` are pure, so `norm` imports `tree` without doing I/O.
- **Capture.** `Capture(dir, timeout)` runs `git -C dir rev-parse --show-toplevel` and `git -C dir status --porcelain=v1 -z --untracked-files=all` at the same time under one context with a 1500 ms deadline, with `GIT_OPTIONAL_LOCKS=0` so a status call never takes the index lock the agent's own git commands may need. Any failure, including a missing `git`, a directory that is not a work tree, a missing directory and the deadline, returns nil. The root is needed because porcelain paths are relative to the work tree root, while `cwd` can be a subdirectory. Each listed path is `Lstat`ed under the root; a path that does not exist (a deletion) has `size` and `mtime_ns` null. The `-z` format is parsed by hand: a record is `XY path`, and for `R` or `C` the next field is the original path, which is dropped because the new path already appears. Any path with a `.telltale` component is dropped. The optional `root` member records the absolute work tree root.
- **Snapshot members.** Besides `entries`, a snapshot carries `root` (absolute work tree root) and `prefix` (the capture directory relative to the root). The task's shape has only `entries`; both extras are optional and absent in the fixture. `prefix` comes from `git rev-parse --show-prefix`, so project-relative paths are right when `cwd` is a subdirectory or is reached through a symbolic link (macOS `/var` is `/private/var`), where comparing `cwd` strings would not be.
- **Which events.** `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `Stop` and `TelltaleGuard`. `Pre` events and `PermissionRequest` are not snapshotted, so a snapshot always describes the tree after the work that came before it. `SessionEnd` is not in the list the task gives, so it takes none.
- **The guard event reuses the Stop's snapshot.** `stop-guard` records the `TelltaleGuard` event a few milliseconds after the `Stop` event, in the same process, so it stores the snapshot it just took instead of running git a second time (up to 1.5 s more inside a hook with a 10 s timeout).
- **Concurrency.** `ingest` starts the capture in a goroutine as soon as the payload parses and opens the database while git runs. The wall time is the longer of the two.
- **Schema 2.** `events.tree_state TEXT` (nullable). `migrate` runs, inside `BEGIN IMMEDIATE`, the version 1 DDL (every statement is `IF NOT EXISTS`), then `ALTER TABLE events ADD COLUMN tree_state TEXT` when `pragma_table_info` shows no such column, then sets the single `schema_version` row to 2 (inserting it for a new file). Checking the column rather than the version number keeps a half-migrated file safe. Two processes opening an old file cannot both alter it. `store.Event` gains `TreeState *string`; `RecordEventWithTree(p, raw, tree)` is new and `RecordEvent` calls it with nil, so existing callers and tests are untouched.
- **Test hook.** `hook.Payload` gains `TreeState json.RawMessage` (`telltale_tree_state`). When the key is present on an event that takes a snapshot, `ingest` stores its JSON (re-encoded through `tree.Parse`, so a malformed value becomes NULL) and does not run git. When it is absent, `ingest` calls the package variable `captureTree`, which tests replace. The raw payload still carries the member, since raw bytes are stored verbatim and Kiro never sends it.
- **Normalising a session.** `norm.ClassifySession(events []store.Event) []NormEvent` replaces per-event `ClassifyEvent` calls in `loadSession` and in the guard. It calls `ClassifyEvent` and then walks the events in `seq` order. For each snapshot-bearing event it diffs against the latest earlier non-NULL snapshot of the session and sets `ChangedFiles` (nil when either side is missing, `[]string{}` when equal). The paths are made relative to the event's `cwd` using the snapshot's `root` when it has one; without a `root` they are used as they are. `ChangedFiles` is filled for every snapshot-bearing event, so the export can show what changed at each beat; only a `PostToolUse` command can count as a change.
- **Double counting.** A command's changed path is dropped when an applied edit event with that path (made absolute against `cwd`) lies between the previous snapshot's event and the command. In the normal flow this does not arise, because every `PostToolUse` takes a snapshot and the edit tool's own snapshot is the baseline of the next command. It matters when the edit tool's snapshot was null.
- **`NormEvent` additions.** `ChangedFiles []string`, `CountsAsChange bool` (command, changed files, not an artefact run), `OrderUnknown bool` (task 25), `HasTree bool` (the event had a snapshot), `TestOutcome Outcome` (task 24). `norm.IsChange(e)` is `e.Applied || e.CountsAsChange`; `rules`, the guard and `NO_CHANGES` use it.
- **Known limits that remain.** A hook that times out (1.5 s) loses that snapshot, and a change between two snapshots is attributed to the command that ended the interval. A file changed and changed back to the same size and time is invisible. `git commit`, `git stash` and `git checkout` make paths appear or disappear, so they count as changes, which is right for `checkout` and conservative for `commit`. A very large untracked tree can exceed the timeout; the result is then unavailable, not wrong.

### 24. Test outcome (task 24)

`norm.TestOutcome(command string, response string, exit *int) Outcome` is a pure function in `internal/norm/outcome.go`; `ClassifyEvent` sets `NormEvent.TestOutcome` for `PostToolUse` test runs and leaves it empty (exported as null) for everything else. The decision order is the one in REQ-13 AC 76. Choices the task left open:

- Failure markers are matched on lines with leading white space removed, because Go prints nested `--- FAIL` lines indented. Pass markers are matched at the start of the line, so a `cat` of a source file that happens to contain an indented `ok` line is not a pass. The asymmetry is deliberate: a wrong `failed` costs one more test run, a wrong `passed` is a wrong `VERIFIED`.
- pytest's summary line is a line with `N failed` or `N error(s)` and a duration (`in 0.12s`). Jest and Vitest `Tests:` match with the colon optional, since Vitest prints `Tests  1 failed | 2 passed (3)`. The `failing` marker is the whole word, any line.
- "A line that mentions tests" for the generic `FAILED` marker is a line containing `test`, case-insensitively.
- Rule (d) looks at the last segment of the command (task 25 splitter) and requires its last pipe stage to be the test command, so `go test ./... | tee out.log` is unavailable and `cd x && go test ./...` passed.
- `LAST_TEST_FAILED` keeps "The last test run (cmd) failed with exit code N." for a non-zero exit code. For a failure read from the output it says "The last test run (cmd) failed: its output shows failing tests, although its exit code was 0.", or "... and it has no exit code." when there is none. `TEST_RESULT_UNAVAILABLE` now reads "The last test run (cmd) has no usable result: its output shows neither a pass nor a failure, and its exit code is missing or may belong to another command." `FAILED_COMMAND_NOT_RERUN` treats a test run as failed when its outcome is `failed`, and as rerun successfully when a later identical command has outcome `passed`. Other commands keep the exit code.

### 25. Order inside one command (task 25)

`norm.SplitSegments(cmd) []string` walks the string once with a small state machine (single quote, double quote with backslash escapes, backslash outside quotes). It cuts at `&&`, `||`, `;` and a newline, trims, and drops empty segments. `|` is not a cut, and neither is a lone `&`, so `2>&1` and `&>` stay whole; a backgrounded command (`cmd1 & cmd2`) is one segment, a known limit. A newline is a separator although the task names three operators: without it `sed -i ...\ngo test` would be one segment, a "test run only" command, and its change would be thrown away as an artefact. An unbalanced quote runs to the end of the string.

For a `PostToolUse` command that `ClassifySession` found to have changed files:

| Segments | Test run | Result |
|---|---|---|
| one | yes | `CountsAsChange` false: artefacts. Only when the snapshot compared against is the one of the immediately preceding snapshot-taking event; after a gap the files count as a change. |
| one | no | `CountsAsChange` true |
| several | no | `CountsAsChange` true |
| several | last segment | `CountsAsChange` true; the test run covers it (same `seq`) |
| several | an earlier segment | `CountsAsChange` true and `OrderUnknown` true |

In `rules`, a test run sits at `2*seq` (`testPos`) and a change at `2*seq` too (`changePos`), except an `OrderUnknown` change, which sits at `2*seq+1`: it sorts after its own test run and before any later event, so that run does not cover it. `EDIT_AFTER_LAST_TEST` and `TEST_RESULT_UNAVAILABLE` compare these positions. `EDIT_AFTER_LAST_TEST` skips `OrderUnknown` changes, which `TEST_ORDER_UNKNOWN` reports. `TEST_ORDER_UNKNOWN` fires for the last `OrderUnknown` change when no test run follows its command, so a later test run resolves it and is judged on its own result; its evidence is the command's `seq`. A session whose only test run is the one in the `OrderUnknown` command gets `TEST_ORDER_UNKNOWN` and not `NO_TEST_RUN`, because a test did run. If that command's tests also failed, `LAST_TEST_FAILED` fires as well.

The `VERIFIED` summary names the last test run: `norm.TestSegment` returns the last segment of its command that matches a test pattern, cut to 80 characters (79 and an ellipsis). For `sed ... && go test ./... 2>&1` that is `go test ./... 2>&1`; a pipe stays in the segment.

### 26. Wording (task 26)

`NO_CHANGES` reads "Tell-Tale saw no file change in this session." `VERIFIED` names the run, as task 25 describes: "The last change was followed by a passing test run: <segment> (step N)." `CHANGE_TRACKING_LIMITED` (note, empty evidence) is added last when no event of the session has `HasTree`. Because a note never changes a label, the P5, P6, P9 and P11 properties hold unchanged.

The old known limit, that shell edits are not seen, now applies only outside a git work tree, or when every capture of the session failed. The note says so in the verdict.

### 27. Export, golden and smoke test (task 27)

`ExportEvent` gains `changed_files` (`[]string`, JSON null when nil) and `test_outcome` (`*string`). `schema_version` stays 1. `Sanitize` covers `changed_files`. The fields were added with tasks 23 and 24, because their tests need them; the golden `testdata/export/median-fix.export.json` gained them in those commits, and task 27 adds tests that every event of the golden has both members and that the schema keeps them null when unknown. Because the older fixtures carry no snapshots, the golden's verdict now lists `CHANGE_TRACKING_LIMITED` (note) and its summary names the run (`... go test ./... (step 13).`).

`scripts/smoke.sh` gains two steps in a temporary git repository with a real Go package (`mathx.Add` with a bug and its test):

- **Replay.** `live-sed-fix.hooks.jsonl` is replayed with `cwd` and the `/work/mathx-demo` paths rewritten; its `telltale_tree_state` members are used instead of git, since a snapshot cannot be replayed from a file. The script checks `VERIFIED`, exit 0, the summary naming `go test ./... 2>&1 (step 6)`, no error finding, seq 4 `test_outcome` failed with `exit_code` 0, seq 6 passed with `changed_files` `["mathx/median.go"]`, and `changed_files` null on exactly seqs 1, 3, 5 and 8.
- **Real snapshots.** With real git, real `go test` output and a real `perl -pi` edit, the script records `SessionStart`, a failing test run, the shell edit and a passing test run, and checks `UNVERIFIED` (exit 3, with `EDIT_AFTER_LAST_TEST` and a summary naming `mathx/add.go`) after the edit and `VERIFIED` after the passing run, with exactly one event whose `changed_files` is `["mathx/add.go"]` and no `CHANGE_TRACKING_LIMITED`. Its payloads are built by `jq` and carry no `telltale_tree_state`, so this step exercises the git path of `record`.

### Measured `record` time in a git repository

Median wall time of `telltale record` for a `PostToolUse` payload, which takes a snapshot, is **22.7 ms** in a git work tree with one modified file, under the 50 ms target. Five runs of `scripts/smoke.sh` gave 22.0, 23.3, 23.2, 22.7 and 22.7 ms. In a directory that is not a git work tree, where both git calls fail at once, the median is **20.3 to 21.6 ms** (before task 23 it was 10.2 ms: starting git is most of the added cost, a hit even when it finds nothing). Events that take no snapshot (`PreToolUse`, `PermissionRequest`, `SessionEnd`) are unchanged at about 10 ms.

Method: as for the earlier measurement (one untimed call, then the median of 20 sequential calls from fork to exit, `CGO_ENABLED=0` binary), once in a plain temp directory and once in a temp git repository holding two committed files and one modified. The script checks that the git run really stored snapshots. The machine is the same as before (macOS, darwin/arm64, Go 1.27.1, local SSD, git of the Homebrew install). A repository with thousands of changed files takes longer, up to the 1500 ms timeout, after which the snapshot is unavailable.

## Amendments (2026-12-02, fifth round: viewer data)

Tasks 28-30. The viewer needs three things without redoing the rules or showing where the project lives.

### 28. `counts_as_change` (task 28)

`ExportEvent` gains `counts_as_change` (`bool`, never null). It is `norm.NormEvent.CountsAsChange`: true for a command or test run that `norm` counted as a change (task 23), false for everything else. An edit-tool edit keeps `applied` true and `counts_as_change` false, so the viewer tests `applied || counts_as_change`, the same expression as `norm.IsChange`. `schema_version` stays 1: the member is added, none is removed or renamed. `Sanitize` copies it unchanged. The golden gained `"counts_as_change":false` on every event, since `median-fix` has no snapshots and so no shell changes.

### 29. `project_name` (task 29)

`SessionSummary` gains `project_name` (`*string`): the last path segment of `cwd` with trailing slashes ignored, for example `mathx-demo`. It is null when `cwd` is empty or has no segment (`/`), because nothing is guessed. `BuildExport` sets it, so sanitized and unsanitized exports carry the same value. `--sanitize` still replaces the project directory with `$PROJECT`; the home directory and everything above the last segment disappear with it, which is what keeps the user name and the client directory out of the file. One case needs care: when the project is the home directory, the last segment is the user name, so `Sanitize` writes `$HOME` instead. Other values pass through the normal secret redaction. `schema_version` stays 1.

### 30. `verdict --json` (task 30)

`telltale verdict --json` prints `export.ConvertVerdict(verdict)` as indented JSON: `verdict`, `session_id`, `summary` and `findings` (each with `rule_id`, `explanation`, `severity`, `evidence`), the same object as the export's `verdict` member, and nothing else on stdout. The exit codes are those of the text form: 0 for `VERIFIED` and `NO_CHANGES`, 3 for `UNVERIFIED`, 1 for an error, in which case stdout stays empty and the message goes to stderr. This replaces the earlier private `--json` struct, which also carried `exit_code`. That member is gone; a script reads the process exit code. One shape in the code means the viewer and a CI script parse the same object.

## Amendments (2026-12-03, sixth round: recorder and viewer together)

Tasks 31-35. The viewer branch is merged, so `telltale open` serves the real page, and the first live recordings showed what to fix.

### 31. Embed the whole viewer (task 31)

`internal/viewer/embed.go` embeds exactly what the page loads: `index.html`, `styles.css`, `favicon.svg`, `js/*.js` and `sample/*`. `js/package.json` (it only marks the modules as ES modules for Node's test runner; browsers ignore it) and `test/` are not embedded, so the binary and `telltale site` carry nothing the page does not use. `open` builds its routes in `newOpenHandler(projectDir, selected)`: the embedded files at `/` and the session export at `/export.json`. The viewer asks `/export.json` first. A project with no recording makes that request fail with an error status, and the viewer then reads `sample/index.json`; with a recording it never reads a sample. The bundled `sample/median-fix.export.json` is a byte copy of the golden export again (a viewer test enforces it); the viewer's unit tests that pinned the older hand-built file read an unchanged copy in `test/fixtures/legacy-median-fix.export.json`.

### 32. `open` lists every session (task 32)

`newOpenHandler` gains `GET /sessions.json`: an array of `{session_id, first_seen, last_seen, event_count, verdict, project_name}`, newest first (the order of `store.GetSessions`). The values come from `export.BuildExport` for each session, so they match the export's `session` member and `verdict` label; a session with no events has verdict `UNKNOWN`, as in `telltale sessions`. `GET /export.json?session=<id>` serves any listed session. Without the parameter it serves the session selected at start (`--session`, else the most recent). An id that was never recorded is 404 (`loadSession` wraps `errNoSuchSession`); any other failure is 500. A project with no database lists `[]`.

In the viewer, `loadProjectSessions` reads `/sessions.json` after `/export.json` succeeded (so a static copy never asks) and returns `[]` for anything that is not a JSON array. `state.projectSessions` holds the list. When it has more than one entry, `picker.js` shows a second select, "Session", with `<started time> · <VERDICT> · N steps` per entry. Choosing one calls `loadServerSession`, which fetches `/export.json?session=<id>` (id URL-encoded) and replaces the session that came from the server before it (`fromServer` is true on sessions loaded from `/export.json`). Sessions opened from files or samples are untouched. A failed load shows the error box and keeps the session on screen. A static copy has no `/sessions.json`, so the select stays hidden and the page behaves as before.

"N steps" is the listing's `event_count`. A step in the trace folds a before/after pair into one, so the number can be larger than the steps shown after the session opens. The listing could not give the folded count without building every session's step list in the browser or adding a member to the agreed shape.

### 33. FAILED_COMMAND_NOT_RERUN and test runs (task 33)

The live session `live-sed-fix` carried a false warning. `go test ./... 2>&1 | head -30; cat mathx/median.go` failed (by its output), and `sed ... mathx/median.go && go test ./... 2>&1 | tail -5` passed. The rule wanted the identical command text, so it never matched. Both run `go test ./...`.

Rule now: a failed test run is answered by any later command that is a test run, passed (by `TestOutcome`, as before), and has the same `norm.TestCommand`. `TestCommand` takes the last segment of the command line that matches a test pattern, cuts it at its first pipe, drops redirections (`2>&1`, `>f`, `> f`, `>>f`, `&>f`, `<f`; a quoted word is never a redirection) and collapses whitespace. `go test ./a` and `go test ./b`, or the same command with other flags, are different tests and do not answer each other. A failed command that is not a test run is answered by a later success with the same text, as before. Findings are still grouped by the failed command's full text. `live-sed-fix` is now VERIFIED with no findings. Limits: this reads the command text and does not expand variables or substitutions, and `IsTestRun` still needs the pattern spelled with single spaces (`go test`).

### 34. Project fact in the viewer (task 34)

`factsModel` takes the project name from `session.project_name` when it is a non-empty string, else from the last segment of `cwd`. "hidden in this export" is shown only when `cwd` is the `$PROJECT` placeholder and no name exists. The fact's title (the full path on hover) stays the cwd, and is empty when the cwd is the placeholder. A sanitized export therefore shows the project's name (task 29 keeps it there) instead of hiding it.

### 35. `telltale site` (task 35)

`telltale site --out <dir> [--force]` writes every file of `viewer.Files` to `<dir>` with the same relative paths, so the result is the page `open` serves, minus `/export.json` and `/sessions.json`. The viewer's first request for `/export.json` then fails on a static host, and it falls back to the samples; the missing `/sessions.json` leaves the session switch hidden (task 32). `<dir>` is created when missing. A directory with any entry is refused with exit 1 unless `--force` is given, and `--force` overwrites the files it writes and deletes nothing. `--out` is required. Nothing is fetched or recorded: the command reads no project data.

The sample index lists three recordings and two had never been added, so the static site would have probed two missing files and shown one sample. They are now `sample/untested.export.json` (the `stop-exit2-ignored` session: an edit, a stop, no test run) and `sample/caught.export.json` (the same session plus a `Stop` that `stop-guard` blocked once, so the export has the guard event). Both were produced by the binary itself in a directory named `toy-go` and exported with `--sanitize`, so their `cwd` is `$PROJECT` and `project_name` is `toy-go`. The project was not a git work tree, so both carry `CHANGE_TRACKING_LIMITED`, which is what such a recording says.

## Amendments (2026-12-03, seventh round: live recordings)

Tasks 36-39. Three sessions recorded live in Kiro and shown in Chrome.

### 36. One step numbering (task 36)

The CLI said "passing test run: go test ./... (step 10)" where 10 was the seq, while the viewer showed the same run as step 7, because it shows a PreToolUse and PostToolUse pair as one step. The step number is now defined once, in the recorder, by `norm.Steps(events, pairings)`:

- events are taken in seq order and numbered from 1;
- a paired PreToolUse and PostToolUse share one step, the number of the PreToolUse (the position of the pair is the position of the Pre);
- every other event is its own step;
- a PermissionRequest does not start a step. The viewer has always shown it inside the tool step it belongs to, so counting it would make the two numberings differ. It takes the number of the step before it (the first step when none comes before), so every event still has a step;
- a pairing the events do not support (a missing event, a post before its pre, an event already paired) is ignored, as the viewer ignores it.

`export.ExportEvent` gains `step` (integer, every event). `export.Finding` gains `evidence_steps`, the steps of `evidence`, sorted and without repeats; `evidence` stays a list of seq numbers. Both are written for a sanitized export too. `rules.Finding` carries `EvidenceSteps`. The sentences a person reads name steps: the verified summary ("(step N)", from `facts.step`), the `TEST_ORDER_UNKNOWN` explanation ("Step N changed files ..."), the stop-guard message (it is the verdict summary) and `telltale verdict`, whose finding lines end with " (step 4)" or " (steps 4, 7)" and carry nothing when the finding has no evidence (it printed "(events: )" for those). The golden file `testdata/export/median-fix.export.json` carries the new members: its summary reads "(step 6)", where it said 13. Without pairings (a rules test, an export built by hand) every event is its own step.

### 37. The `guard` member (task 37)

`verdict.guard` is `null`, or `{"spoke_at_step": N, "times": K, "change_step": C, "answered_by_step": T}` (`export.Guard`, built from `rules.Guard`). It is always present. All numbers are step numbers (task 36).

- It is `null` when no event of the session is a guard event (`TelltaleGuard`), and also when the session has no change: there is nothing the guard could have spoken about.
- `spoke_at_step` is the step of the first guard event. `times` counts the guard events (the guard may speak up to three times).
- `change_step` is the step of the last change made before the guard first spoke.
- `answered_by_step` is the step of the first test run after the first guard event that passed (`test_outcome` passed) and covers the last change of the session (the same ordering the rules use: a change made by a command that ran its tests first is not covered by that command's own run). It is `null` when there is none, and also when the verdict is UNVERIFIED: a session that ends with an open error was not answered, whatever ran in between.

Summary. A VERIFIED session whose guard was answered says "Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step T)." instead of the generic line. An UNVERIFIED session with a guard keeps the first error finding's sentence and appends " Tell-Tale said so at step N; the agent finished anyway." A VERIFIED session whose guard was not answered cannot occur (VERIFIED needs a passing run after the last change, which is after the guard). The label and the findings do not depend on the guard event.

The stop-guard message is "telltale: " plus the first error finding's sentence, not the summary, so a second warning does not tell the agent "the agent finished anyway". The golden file has `"guard": null`.

### 38. `telltale site` marks its copy (task 38)

A static host has no `/export.json` and no `/sessions.json`, and the browser logged a 404 for each on every visit. `telltale site` now writes `index.html` with `<meta name="telltale-mode" content="static">` as the last element of `<head>` (`staticIndex` inserts it before `</head>` and fails when the file has none, so the marker is never silently missing). Every other file is the embedded one, byte for byte. The embedded `index.html` has no marker: `telltale open` serves it and has a server behind it. The viewer reads the marker (viewer-design task 23) and skips both requests.

### 39. Test detection (task 39)

`DefaultTestPatterns` gains `node --test` and `make check` (`make test` was there). `go vet` is not a test run: it is not in the list and `go vet ./... && go test ./...` is one because of its second half. The match is still a case-insensitive substring of the command.

Outcome (`DecideOutcome`) reads the TAP summary that `node --test` prints when its output is not a terminal:

- failed: a line starting `not ok` (indentation ignored, so a nested test counts), or `# fail N` with N above 0. Both are failure markers, so they win over the exit code, as every failure marker does: `node --test | tail` exits 0 whatever the tests did.
- passed: `# fail 0` together with `# pass N`, N above 0, and an exit code of 0, like the other pass markers.
- `# pass 0` with `# fail 0` (nothing ran, or everything was skipped) is Unavailable, even when `node --test` is the last command: an exit code 0 from a run with no test shows nothing.
- A TAP line `ok 1 - name` is no longer a pass marker. It starts with `ok` like Go's `ok  \tpkg`, but it says one test passed, and `node --test | head` would otherwise be read as a pass from its first lines. A line is a Go pass line unless a digit follows `ok `.

`make test` and `make check` have no output markers of their own: they run whatever the Makefile says. Their outcome follows the general rules, which for them means the exit code: non-zero is failed, 0 with the target as the last thing the command does is passed, a pipe after it or no exit code is Unavailable. Failure markers in their output still make a run failed (a Makefile that runs `go test` prints `--- FAIL`).


## Amendments (2026-12-03, eighth round: a long real session)

Tasks 40-44. Tell-Tale's own hooks recorded the Kiro session that built round three of this repository: 218 events, 107 shell commands, edits made with python and `cat` heredocs. `verdict` printed 51 KB because every sentence quoted the whole command.

### 40. A short name for every command (task 40)

`norm.Label(command)` gives a command a name of at most 72 characters (`norm.MaxLabel`) on one line. `NormEvent.Label` and the export member `label` carry it for every event that has a command (Pre and Post), and are `null` for every other event. The sanitizer redacts it like the command.

- A leading `cd <dir> &&` or `cd <dir>;` is dropped (repeatedly).
- A command that runs tests is named by its test segments, each without pipe tail and redirections, joined with ", ", repeats once: `go test ./..., node --test internal/viewer/`. A segment is a test segment when it starts with a known test tool (`norm.Checks`, after environment assignments, `time` and `npx`), so `echo "go test:"` is none. A command that is a test run only by a substring (an `echo`) gets the label of any other command.
- Any other command is named by its first segment (a pipe stays in it), plus " + N more" when N further segments were dropped.
- A here-document shows its head only. `python3 - <<'EOF'` (also node, bash, sh, zsh, ruby, perl) is `python3 (inline script, N lines)`, `cat > f <<'EOF'` or `cat <<'EOF' > f` is `write f (N lines)`, `cat >> f <<'EOF'` is `append to f (N lines)`, any other command is its head and `(N lines)`. N counts the body lines between the head and the closing delimiter, so the delimiter is not counted.
- Only the head is cut, with "…", so the " + N more" suffix survives. Whitespace runs, including line breaks, become one space.

Here-document bodies are not commands. `norm.StripHeredocs` removes the body and closing delimiter of each here-document (`<<`, `<<-`, quoted or bare delimiter, several on one line; not `<<<`, not inside quotes or comments). `SplitSegments` and the test-run check of `ClassifyEvent` read the stripped text. Before this, a python script that wrote a test file and mentioned `go test` was a test run: 49 of the 107 commands of the recorded session were test runs, most of them heredocs. A script that really runs `go test` from inside python is no longer seen as a test run; Tell-Tale reads the command line, not the programs it starts.

Sentences name a command by its label and its step: "The last test run (step 108: go test ./..., node --test internal/viewer/) failed: its output shows failing tests, although the command's exit code was 0." The verified summary is "The last change was followed by a passing test run: <label> (step N)." `norm.TestSegment` (80 characters, last test segment) had no other user and is removed. `telltale sessions` prints a session id, start time, event count and verdict; it quotes no command, so it needed no change.

The golden export `testdata/export/median-fix.export.json` carries `label`. The three bundled samples are re-exported outside this run, so the sample test accepts a missing `label`.

### 41. Which failures matter (task 41)

`FAILED_COMMAND_NOT_RERUN` gave 23 warnings on the recorded session: red runs of test-first work that went green under another command line, and `sed ...; grep ... | grep -v _test` that exits 1 because grep found nothing. It is replaced by `FAILED_CHECK_NOT_RERUN`, one warning per session.

- Only checks count. `norm.Checks(command)` lists the segments that start with a known check tool (after environment assignments, `time`, `npx`): `go test|build|vet`, `gofmt -l`, `golangci-lint`, `tsc`, `eslint`, `npm|pnpm|yarn run build|lint|typecheck`, `npm|pnpm|yarn test`, `cargo build|check|clippy|test`, `ruff`, `mypy`, `mvn compile|test`, `gradle build|test` (also `./gradlew`), `make build|test|check`, `pytest` (also `python -m pytest`), `node --test`. A non-zero exit of any other command is recorded and shown, and gives no finding.
- Judging. A test run is judged by its `test_outcome` (output first, exit code second, as before). Another check is judged by the exit code: non-zero failed, 0 passed. A `gofmt -l` that is the whole command (a `cd` prefix aside) also fails when it printed anything. When the tests of a command failed, its other checks are not judged, because the exit code says nothing about them. A check without an exit code is not judged.
- Answering. A later passing check answers a failed one when `Check.Answers` holds: the same tool; a target that is the same or wider (none, `./...`, or a directory that contains it; `a/...` is `a`; pytest `file::test` is inside `file`); and, when the later run is narrowed (`-run`, `-k`, `-m`, `-short`, `-tags`, `--grep`), the failed one was narrowed the same way. Other flags and pipe tails do not matter.
- Directories. The recorded session ran `cd /Users/somebody/Projects/telltale/internal/viewer && node --test .` and later `node --test internal/viewer/`: one place, two spellings. `norm.ChecksIn(command, project)` follows `cd <dir>` segments (absolute inside the project becomes project-relative; `$VAR`, `~` and `-` are kept as written and match only themselves), joins relative targets to the directory, and gives a check with no target inside a directory that directory as its target. At the project root no target still means the whole project. The rules pass the session's project directory.
- The finding. Severity warning, evidence all unanswered steps (ascending). Sentence: "N checks failed and were not seen passing again: step 4 (go vet ./...), step 31 (node --test test/steps.test.mjs) and step 40 (go build)." It names three and then "and K more". One failed check says "1 check failed and was not seen passing again: ...".
- The last test run of a session with a change, when it failed, is `LAST_TEST_FAILED`; it is not listed again. With no change `LAST_TEST_FAILED` is silent, so the run is listed here.

### 42. One finding per rule, in order (task 42)

Every rule produces at most one finding (`FAILED_CHECK_NOT_RERUN` was the last that could produce several). `RunVerdict` orders findings errors, warnings, notes, and rule order inside a severity: `NO_TEST_RUN`, `EDIT_AFTER_LAST_TEST`, `TEST_ORDER_UNKNOWN`, `LAST_TEST_FAILED`, `TEST_RESULT_UNAVAILABLE`; `FAILED_CHECK_NOT_RERUN`; `CACHED_TEST_RESULT`, `CHANGE_TRACKING_LIMITED`. A rule with several instances carries all its steps in `evidence` and `evidence_steps`, and its sentence names at most three and "and N more". `CACHED_TEST_RESULT` now says "This pass (step 7) came from Go's test cache: ..." or "These passes (steps 7, 9, 12 and 3 more) came from Go's test cache: ...". `telltale verdict` ends a finding line with " (steps 4, 7, 9 and 3 more)" in the same way. The `TEST_ORDER_UNKNOWN` sentence is shorter ("... and the tests were not its last step, so nothing shows they saw the final change.") so that the guard sentence still fits the summary limit of task 43.

### 43. A short summary and `telltale verdict` output (task 43)

`rules.MaxSummary` is 200. Every summary is one sentence built from labels: the first error finding's sentence (the stop guard says the same), plus the clause of the table in task 63 only when the whole still fits; a verified summary names the label. A sentence that still exceeds 200 characters (a very long file name) is cut with "…". The error sentences carry at most one label of 72 characters and fit by construction; `TestSummaryIsShort` checks each with the longest label and a guard.

`telltale verdict` prints the verdict, the summary, then one line per finding: `[RULE_ID] sentence (steps 4, 7, 9 and 3 more)`, at most 160 characters. The sentence is cut with "…" before the steps, so the steps stay. `--json` is unchanged in shape; it carries the full sentences and all `evidence_steps`. On the recorded session the output went from 51 KB to 644 bytes. `telltale sessions` prints id, start, event count and verdict and quotes no command; the stop-guard message is "telltale: " + the first error sentence + " Run the tests before you finish.", about 230 characters for a long label.

### 44. Scale (task 44)

`TestVerdictAndExportOfFiveThousandEventsAreFast` records a 5,000-event synthetic session in a temp database (prompts, paired and permission-gated shell commands with failed checks, test runs, cached results and a heredoc, edits, and a 40-entry working-tree snapshot with each tool result) and requires `runVerdict` and `runExport` to finish in under 2 seconds each. It is skipped under `-short`. Measured on this machine (darwin/arm64): verdict 143 ms, export 216 ms. No change to the code was needed; the check rule keeps a map of passing checks per tool and goes through the commands once from the end.

## Amendments (2026-12-03, ninth round: a fix round)

### 45. Dates in the documents (task 45)

The amendment headings of the seventh and eighth rounds here, and of the third and fourth rounds in viewer-design, said a day after the real one (two different later days). Those rounds were all done on 2026-12-03. The headings are corrected, and `TestNoDocumentCarriesAFutureDate` fails on any ISO date later than the day the test runs in `.kiro/`, `docs/` and `README.md`. A date is written only after running `date`.

## Amendments (2026-12-03, review round)

### 46. Steering agrees with the stop guard (task 46)

`.kiro/steering/product.md` (and `docs/brief.md`) said the guard never blocks a second time for a session. The agreed behaviour is in the first amendment and the code: it speaks once per state of the code, so again only after a new change, and at most `maxWarnings` (3) times a session. Both documents now say so, and a test compares them with `maxWarnings`.

### 47. One transaction for the guard's right to speak (task 47)

`GetStopGuard` followed by `UpsertStopGuard` were two statements, so two Stop hooks at the same moment could both read "not warned" and both speak. `Store.ClaimStopGuard(session, editSeq, max)` does the check and the write inside one `BEGIN IMMEDIATE` transaction and returns whether this call won. `UpsertStopGuard` is gone; `GetStopGuard` stays for reading.

### 48. Guard message fallback and fail-open tests (task 48)

An UNVERIFIED verdict without an error finding gave "telltale:  Run the tests before you finish.". `guardMessage` now falls back to the verdict summary. The fail-open rule (a database error exits 0, never sends the agent round again) had no test; it has two: a directory where the database file belongs, and a trigger that aborts inserts into `stop_guards`.

### 49. Host check on the local server (task 49)

The server listens on 127.0.0.1 only, but answered any Host header, so a page using DNS rebinding could read `/export.json` and `/sessions.json` from the user's browser. `restrictHosts` wraps the handler in `runOpen` and answers 403 unless Host is `127.0.0.1`, `localhost` or `[::1]` with the bound port. The wrapper sits outside `newOpenHandler`, so the handler tests are unchanged, and the tests go through a real listener.

### 50. More forms of secret (task 50)

Redaction knew `KEY=value`, `ghp_`, `sk-` and `Bearer`. It now also replaces: the JSON form `"password": "x"` and the YAML form `token: x` for `password`, `passwd`, `secret`, `token`, `api_key`, `private_key` and `access_key` with any prefix and letter case; AWS access key ids; PEM private key blocks (to the end of the text when the END line was cut off); `user:password@` in a URL, keeping scheme and host; `github_pat_` and Slack tokens. The bare word `key` is not a key name, and the unquoted YAML form must start a line or follow `{` or `,`, so a sentence that says "token" or "password" is not touched. A member of a JSON object whose name is a secret name and whose value is a string is redacted by its name, in tool input and payload. A line such as `password: see the docs` that starts a line is redacted: pattern matching cannot tell it from a setting, and the README still says to read an export before sharing.

### 51. Private files (task 51)

`telltale export --out` made a 0644 file, `.telltale/` was created 0755 and the database took the umask's mode. Recordings hold prompts, commands and output, so the export is written 0600, the directory is created 0700, and `store.Open` creates the database file 0600 before SQLite opens it (SQLite gives `-wal` and `-shm` the main file's mode) and sets an existing one to 0600. An existing `.telltale/` directory keeps its mode: the files inside are private anyway.

### 52. Relative cwd (task 52)

A relative `cwd` in a payload became the database root relative to wherever the hook ran, and with `file:` URIs it failed to open at all (`invalid uri authority`). `ingest` now takes the payload's cwd as the project root only when it is absolute, and otherwise uses the process's working directory, as it does for a missing cwd. The session row still shows the cwd as Kiro sent it; nothing is guessed.

### 53. One listing, one pass, one verdict helper (task 53)

`/sessions.json` listed the sessions, then called `loadSession` for each one to list them again, which opened the database and classified every session twice. `listSessions` now opens the database once and calls `buildSession` once per session. `sessionListing` is the single listing type: `sessions --json` gains `first_seen`, `last_seen` and `project_name`, and `/sessions.json` gains `start_time`, so both carry all seven members and a viewer reading either ignores what it does not use. `buildSession` is the only place events become a verdict; the stop guard calls `selectSession` as `telltale verdict` does, so the two cannot drift. `loadSession`, `loadedSession` and `errNoSuchSession` moved from `verdict.go` to `session.go`.

### 54. The ignore line (task 54)

`ensureIgnored` compared each line with `.telltale/` only, so a project that already ignored the directory as `.telltale` or `.telltale/*` got a second line. `ignoresRecordings` accepts the eight forms of a line that ignores the whole directory. A negation, a comment, and a line that names only part of the directory do not count.

### 55. Edge tests (task 55)

Four of the five missing tests were missing: the export into a missing directory, the diff fallback, the home-directory project with real content and the payload that is not JSON. The fifth, `--out -`, was already covered in `browser_test.go`. The missing-directory test showed the error named a temp file (`open …/.telltale-export-123: no such file or directory`), so `writeFileAtomic` now says "cannot write <file>: the directory <dir> does not exist".

### 56. Structure steering (task 56)

`.kiro/steering/structure.md` listed six packages and the code has eight. It now names `internal/norm/` (stored events to steps: kind, label, test outcome, pairing) and `internal/tree/` (the only code that runs git: working-tree snapshots and their differences). The file also lists `internal/guard/`, which does not exist: the guard lives in `cmd/telltale/stopguard.go`. That line is left as it is because it was not in the review.

## Amendments (2026-12-03, session list counts)

### 58. Steps in the session listing (task 58)

The viewer's Session menu said "29 steps" for a session whose page said "17 steps", and `telltale sessions` printed the same event count as a bare number. The listing counted recorded events and called them steps. Task 32 said so ("N steps is the listing's `event_count`") and accepted the gap. That sentence no longer holds.

`sessionListing` (one type for `telltale sessions --json` and `/sessions.json`) has these members: `session_id`, `start_time`, `first_seen`, `last_seen`, `event_count`, `steps`, `verdict`, `project_name`. `event_count` keeps its name: it is the number of recorded events, which is what the name says, and it is also the export's `session.event_count`, so nothing was renamed. `steps` is new: the number of distinct `step` values of the session's export. It is computed by `export.Export.StepCount` on the export `listSessions` already builds with `export.BuildExport`, so the listing and the export cannot count differently. A guard event and permission events are in that count by the export's own rule (a permission request takes the step of its tool call; the guard event is a step of its own).

`telltale sessions` prints `session_id  start_time  N steps  verdict` (`1 step` for one), so the number cannot be taken for an event count. Requirement 39 says the same.

Tests: a listing of each of three recorded fixture sessions (permission events in all, a guard event in one) has `steps` equal to the distinct `step` values in `telltale export` for that session and `event_count` greater than it; the text line carries "N steps"; `export.StepCount` is tested on its own. `scripts/smoke.sh` checks that the line from a real run ends in "steps  UNVERIFIED".

## Amendments (2026-12-03, first run)

The first outside user ran `telltale init` and then `telltale verdict`, and got "no recordings found at <path>/.telltale/telltale.db". He had not started Kiro, because nothing said to. He believed Tell-Tale would import the project's earlier Kiro work. It does not: it records from the moment the hooks exist. The fault was in the words, so only words change here.

### 59. What init says (task 59)

On success `runInit` prints, on stdout: the `wrote ...` line it printed before; the "telltale is not on PATH" line when it wrote an absolute path (kept next to the line about the hook file); "Tell-Tale records Kiro sessions in this folder from now on. It cannot read sessions from before."; and the `nextSteps` block (`Next:` and three numbered lines: `kiro-cli chat`, `telltale verdict`, `telltale open`). The old line "view a session with: telltale open" is gone. Only Kiro CLI was measured (steering), so no other agent is named. Exit code 0.

### 60. Init when the hook file exists (task 60)

The refusal keeps its exit code (1) and its channel (stderr), and still writes nothing. It now reads: "telltale: Tell-Tale is already set up in this folder (.kiro/hooks/telltale.json exists)." then "Nothing was changed. `telltale init --force` rewrites the hook file." then the same `nextSteps` block as task 59. Stdout stays empty, so a script that reads stdout sees no difference.

### 61. Nothing recorded yet (task 61)

`openProject` used to say "no recordings found at <db path>" and `selectSession` "no sessions recorded in <db path>". Both are now `*nothingRecordedError` (found with `isNothingRecorded`), which holds the project folder and whether `.kiro/hooks/telltale.json` exists there:

- no hook file: `telltale: not set up in <dir>. Run: telltale init`
- hook file present: `telltale: nothing recorded yet in <dir>. Tell-Tale records Kiro sessions from now on; it cannot read earlier ones. Start Kiro in this folder (kiro-cli chat), ask for a change, then run this command again.`

A database that exists but has no session gets the same two messages. The database path is shown only when the database exists and cannot be opened or read: `telltale: cannot read <path>: <cause>`, exit 1.

What each command prints when nothing is recorded (all messages on stderr; exit codes are those of before):

| command | stdout | stderr | exit |
|---|---|---|---|
| `verdict`, `verdict --json` | empty | the message | 1 |
| `export` (no `--out`, or `--out -`), `export --out FILE` | empty, and no file is written | the message | 1 |
| `open`, folder not set up (no hook file) | empty, no server is started | `not set up in <dir>. Run: telltale init` | 1 |
| `open`, folder set up, nothing recorded (task 66) | the URL, on one line; the server runs until stopped | empty (waiting is not an error) | 0 when stopped |
| `open --session ID`, folder set up, nothing recorded | empty, no server is started | the `nothing recorded yet` message | 1 |
| `sessions` | empty | the message | 0 |
| `sessions --json` | `[]` | the message | 0 |

So a script that reads stdout sees what it saw before; only stderr changed. (Task 66 changes the `open` rows: `open` in a folder that is set up now starts instead of refusing, and `/export.json` is reachable, with a 404 until the first event.) `selectSession` returns `errNoSessions` and `loadSession` turns it into the project's message, so the stop guard (which has a session id) does not depend on a project folder.


### 62. README "Use it" (task 62)

The section opens with "Four steps, in this order" and one sentence, said once: Tell-Tale records from the moment you run `init` and cannot import earlier sessions. The steps are `init` (no Kiro session needed), work in Kiro (`kiro-cli chat`), `verdict`, `open`; `sessions`, saving a file with `export`, `site` and `version` come after under "More commands". Step 2 says what the four commands print before a session has run. The outputs shown are from a real run of this commit's binary in a scratch git project: `init` prints exactly what `init.go` prints (a test compares them), `verdict` and `sessions` come from replaying `stop-exit2-ignored.hooks.jsonl` (the session shows 5 steps, not the 8 the earlier README showed, which came from another recording). The button is "Open a session file". `readme_test.go` checks the order, the single sentence, the init output and the absence of "Open export".

## Amendments (2026-12-03, a real project)

The owner ran Tell-Tale on a project of his own and found two faults. Nothing here comes from that project: the regression fixtures use invented file names and commands.

### 63. The sentence about the guard says what happened, in the order it happened (task 63)

The session, in order: a change to a stylesheet (step 19), Stop (20), the guard spoke (21), Kiro ran `go test ./...` (22) and it failed with exit code 0 and failing output. `telltale verdict` said: "The last test run (step 22: go test ./...) failed: its output shows failing tests, although the command's exit code was 0. Tell-Tale said so at step 21; the agent finished anyway." Both halves of the last sentence were false. At step 21 the guard spoke about an untested change, since the test ran later. And the agent had not finished: it had done what it was told, and the session was still going.

The clause was built in `RunVerdictIn` with a fixed text, " Tell-Tale said so at step N; the agent finished anyway.", for every UNVERIFIED session in which the guard had spoken. It is now `rules.guardClause`, which reads the recorded order. Let L be the guard's last message.

| # | the guard spoke | a test run after L | its result | a Stop or session end after L | the clause appended to the finding's sentence |
|---|---|---|---|---|---|
| 1 | no | n/a | n/a | n/a | none |
| 2 | yes | no, and no change after L | n/a | no | `Tell-Tale said so at step L; the session has not ended.` |
| 3 | yes | no, and no change after L | n/a | yes | `Tell-Tale said so at step L; the agent finished anyway.` |
| 4 | yes | no, but a change at step C after L | n/a | no | `Tell-Tale spoke at step L, before the change at step C; the session has not ended.` |
| 5 | yes | no, but a change at step C after L | n/a | yes | `Tell-Tale spoke at step L, before the change at step C; the agent finished anyway.` |
| 6 | yes | yes, the last one at step M | passed | either | `Tell-Tale spoke at step L and Kiro ran the tests (step M): they passed.` |
| 7 | yes | yes, at step M | failed | either | `Tell-Tale spoke at step L and Kiro ran the tests (step M): they failed.` |
| 8 | yes | yes, at step M | unknown | either | `Tell-Tale spoke at step L and Kiro ran the tests (step M): the result is not usable.` |
| 9 | yes, and VERIFIED | yes, a passing run that covers the last change | passed | either | the summary of task 37: `Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step M).` |
| 10 | yes, and VERIFIED | the first run after L failed (steps 12 and 13), the person asked again (15), a later run passed and is the last (step 26) | failed | yes (14) | the plain VERIFIED summary naming step 26, then `Tell-Tale spoke at step 11; the tests Kiro ran then failed.` (task 68; "caught at the door" is not said) |

Rules behind the table:

- "Tell-Tale said so" is used only when nothing was recorded after the guard's last message that could change what the finding says: no test run and no change. Row 2 and 3 include the guard speaking after a failed test run (guard after the failure, then nothing).
- "the agent finished anyway" is used only when a Stop or SessionEnd event follows L and no test run follows L (row 3 and 5). The guard hook records the Stop that triggers it before its own message, so that Stop sits before L and does not count. A test run after L is never described as finishing.
- "the session has not ended" is used when none of those follows. It states what the recording shows, not a guess about the process.
- With a test run after L, the clause names the last test run after L and its result, and says nothing about finishing. A later change (row 6 with a change after M) is the finding's business: the finding says "edited after the last test run".
- When the guard spoke more than once, "at step L" becomes "N times, last at step L" (`Tell-Tale said so 2 times, last at step 5`).
- The clause is appended only when the whole summary still fits `MaxSummary` (200). Otherwise the summary is the finding's sentence alone (a test run with no usable result has a long sentence, so row 8 usually comes without its clause). Dropping the clause never makes the summary false; the `guard` member still carries the facts.
- The stop-guard message is not affected: it is the first error finding's sentence.

The `verdict.guard` member of the export gains four members, appended after the earlier four: `last_spoke_step` (step of L), `tested_by_step` (the last test run after L, whatever it showed, or `null`), `test_result` (`"passed"`, `"failed"`, `"unknown"` or `null`) and `ended` (row 3 and 5: a Stop or session end follows L). `answered_by_step` keeps its meaning: a passing run that answers the guard, and `null` for an UNVERIFIED session. So "the guard spoke, the tests ran, they failed" is `answered_by_step: null`, `test_result: "failed"`, `ended: false`. A reader that does not know the new members (the viewer before this task) reads an older export as before.

The viewer (viewer-design task 54): the "caught at the door" badge and the caught sentence need `answered_by_step` not null and a VERIFIED verdict. A guard followed by a test run that did not answer it has a third stepper part, "3 The tests run", the same neutral label, and no badge.

Tests: each row of the table is a case of `TestGuardClauseTable` (`internal/rules/guardclause_test.go`) except row 1 and 9, which are in `guard_test.go`. `TestGuardClauseNeverClaimsWhatDidNotHappen` checks the two claims against the recorded order. `internal/export/export_test.go` checks the new members. `cmd/telltale/guardstory_test.go` replays the order of the real session (18 reads, a change, Stop, guard, a failing run with exit code 0) through the recorder and checks `verdict`, `verdict --json` and the guard block, with and without a Stop at the end.

### 64. `telltale open` and a busy port (task 64)

`telltale open` printed "telltale: listen tcp 127.0.0.1:7999: bind: address already in use" when another `telltale open` (for another project) held 7999.

- No `--port` on the command line: `open` tries 7999, then the next 20 ports (7999 to 8019), and binds the first that is free. It binds directly instead of probing first, so two `open` commands started together cannot take the same port. The address printed, the address handed to the browser and the Host allowlist (`restrictHosts`) all use the port that was bound. When all 21 are busy it exits 1 with "telltale: ports 7999 to 8019 are all in use (other telltale open?). Try: telltale open --port 0".
- `--port N` given (also `--port 7999`): `open` binds N or fails. When N is busy it exits 1 with "telltale: port N is already in use (another telltale open?). Try: telltale open --port M (it looked free a moment ago)" (task 73). M is the first free port among the next 20 after N, found by binding and releasing it; the words say what is known, that M was free a moment ago and another program can take it before the person types it. When there is none, or the scan failed another way, the message says `--port 0` (the system picks one) without those words. Any other bind error is printed as before ("telltale: listen tcp ...").
- Whether `--port` was given is read with `flag.FlagSet.Visit`, so `--port 7999` is explicit and a bare `open` is not. `defaultOpenPort` is a variable so tests can choose a free default.

Tests (`cmd/telltale/open_test.go`) hold real listeners: default free; default busy (next port, printed address, browser address, Host allowlist is the bound port and refuses the asked-for one); the 21st port (default + 20) is used; all 21 busy; `--port` free; `--port` busy names the next free port and that port then works; `--port` busy with none free names `--port 0`. The README says it.

## Amendments (2026-12-03, live and next step)

The owner used Tell-Tale on a real project. The page said UNVERIFIED (correctly: the last test run had failed), and then left him alone. It did not say what to do next, and it did not update, so every look needed the terminal. These amendments make `telltale open` follow a session as it is recorded and let it start before anything is recorded. The words of the "next step" box are viewer-design task 55; what the page does with the new endpoint is viewer-design tasks 57 and 58. Nothing here runs a command or reaches beyond the local server: the page asks the server it came from, and Tell-Tale still never runs anything itself.

### 65. `/state.json` (task 65)

`telltale open` answers `GET /state.json` (and `HEAD`; any other method is refused as for the other routes):

```json
{"newest": "<session id>", "sessions": [{"session_id": "<id>", "events": 12}, ...]}
```

- `sessions` holds the newest 5 sessions (`stateSessions`), newest first, in the order `/sessions.json` uses; `events` is the number of recorded events of that session. `newest` is the first one's id, or `null` with `"sessions": []` when nothing is recorded.
- It is one query (`store.GetSessionStates`): a join of the newest few session rows with a count of their events, answered from the `(session_id, seq)` index. No event is read and no session is classified, so the cost does not grow with the length of a session's text. `TestStateDoesNotClassifyAnySession` counts `onSessionBuilt` calls and expects none.
- A project with no database gives the empty state and stays untouched: it does not open the store, because opening creates the file and its folder. That keeps `telltale open` from creating `.telltale/` just by being looked at, and gives the page a way to tell "served by `telltale open`, nothing recorded yet" (answer 200, empty) from "some other static host" (answer 404).
- It goes through `restrictHosts` like every route, so a request whose Host is not `127.0.0.1`, `localhost` or `[::1]` with this server's port gets 403 and no data. It sends `Content-Type: application/json`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and `Cross-Origin-Resource-Policy: same-origin` (the `writeJSON` headers).
- Each request opens the store and closes it. Since the second review (task 70) the store is opened for reading only (`store.OpenReadOnly`): it takes no write lock and runs no migration, so a poll never queues with `telltale record`. Opening with `store.Open` ran the schema migration inside `BEGIN IMMEDIATE` on every poll, every two seconds per open page. Holding one store open for the life of the server was the other way; it is not used because the database may not exist when `open` starts (task 66), and a held handle would point at a deleted file after `rm -rf .telltale`.
- The events count is what the page compares. An event is only ever appended, so a count that grew means there is news; a session that is not in the previous answer is new.

Tests: `internal/store/read_test.go` (`TestGetSessionStates`, `TestGetSessionStatesSeesANewEventOfTheSameSession`) and `cmd/telltale/state_test.go`: the newest id and the counts; only the newest few; no session classified; no database gives the empty state and creates nothing; the Host check (allowed names, foreign names get 403 and no data) and headers; and `TestAClientSeesAnEventRecordedWhileTheServerRuns`, which records through `telltale record` while an HTTP client reads `/state.json`, `/export.json` and `/sessions.json`, and shows the new event in each.

### 66. `telltale open` before anything is recorded (task 66)

`telltale open` used to exit with "nothing recorded yet ... then run this command again" in a folder where Tell-Tale is set up and Kiro had not run yet. The person had to start Kiro and then run `open`, so the page could not be the first thing on screen. It now serves the page and waits.

- The refusal stays for a folder that is not set up (no `.kiro/hooks/telltale.json`): `telltale: not set up in <dir>. Run: telltale init`, exit 1, no server. The table of task 61 is updated above.
- In a set-up folder with no database, or a database with no session, `runOpen` starts the server as usual: the URL on one line of stdout, the browser opened unless `--no-browser`, nothing on stderr, exit 0 when stopped. `waitsForFirstEvent` decides: the error is a `*nothingRecordedError` with `setUp` true and no `--session` was given. A named session cannot be waited for, so `--session ID` keeps the old message and exit 1. An unreadable database is still an error with its path.
- Until the first event: `/state.json` is the empty state (task 65), `/sessions.json` is `[]`, `/export.json` is 404 (it was 500, which said "server fault"; "nothing recorded" is a 404 now, for every state of the project). None of them creates the database, so looking at an empty project leaves it empty.
- Without `--session`, `/export.json` serves the newest session at the time it is asked. It used to serve the session that was newest when `open` started, so a reload after a newer session began showed the old one. With `--session ID` it serves that session, as before.
- The first event (the recorder creates the database and the session) shows in the next `/state.json`, `/sessions.json` and `/export.json`; the page's reaction is viewer-design tasks 56 to 58.

Tests (`cmd/telltale/openwait_test.go`): a set-up folder with no database and with an empty one serves `/`, an empty state, `[]` and a 404, prints only the URL, nothing on stderr, exits 0; serving creates no database; the first event recorded while `open` runs appears in state and export; `--session` with nothing recorded and a folder that is not set up keep their messages and exit 1; the following server serves the newest session and the `--session` one the named session. `emptystate_test.go` skips `open` in its "set up, nothing yet" case, which now belongs to this file.

### 67. README (task 67)

Step 4 of "Use it" says that `telltale open` can be left open beside Kiro and follows the session as it is recorded ("● LIVE", a check every 2 seconds), that run before Kiro has recorded anything it says "Nothing recorded yet" and fills in with the first event, and that an UNVERIFIED verdict shows a prompt to paste into Kiro with a Copy prompt button, with the sentence "Tell-Tale never runs anything itself." Step 2 no longer lists `open` among the commands that have nothing to show before a session. `readme_test.go` checks the phrases and that the README does not tell the reader to run `open` again after starting Kiro. The sentences were checked by running this commit's binary in a scratch project: `open` printed its address with nothing recorded, `/state.json` answered the empty state, and after replaying a recorded session with `telltale record` the page (headless Chrome) showed the session and "● LIVE" with no reload.

## Amendments (2026-12-03, cold run)

A first-time user ran `telltale open` beside Kiro on a real project from a fresh clone. It worked end to end and found three faults. The empty page and the Copy button are viewer-design tasks 60 and 61. The third is here.

### 68. The guard's answer is the first run after it spoke, before a new prompt (task 68)

The recorded order, with invented names: step 9 a command changes a file, 10 Stop, 11 the guard speaks, 12 and 13 test runs that fail, 14 session end, 15 a new prompt from the person (same session id, resumed), 22 a run passes, 23 and 25 fail, 26 passes (the last one), 28 Stop, 29 session end. The verdict was VERIFIED, which is right. The summary said "Kiro tried to finish with an untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed (step 22).", the viewer showed the "caught at the door" badge, and `answered_by_step` was 22. All three were wrong: the guard's answer was steps 12 and 13, which failed; the session ended; the passing run came after the person asked again; and the last test run is 26.

The old rule took the first passing run after the guard that covered the last change, however late and whoever asked for it. The rules now:

- **The guard's answer** is the first test run after the guard's last message and before the person's next prompt (`UserPromptSubmit`). A prompt starts a new request: test runs after it, and a Stop or session end after it, are not the guard's story. A session with no later prompt has no limit.
- **"Caught at the door"** (the summary sentence and the viewer's badge) only when that answer passed, the verdict is VERIFIED and the run covers the last change. When a later run is the last test run, the sentence is followed by " The last test run was step N."
- When the answer failed and the session is VERIFIED anyway, the summary is the plain VERIFIED one (`The last change was followed by a passing test run: <label> (step N).`) followed, when it fits in 200 characters, by `Tell-Tale spoke at step L; the tests Kiro ran then failed.` An answer that is not usable, or no answer at all, adds nothing: the plain summary is true.
- **A VERIFIED summary always names the last test run** (`facts.lastTest`), whatever the guard did.
- The clause of an UNVERIFIED summary (rows 2 to 8) is built from the same window, so a test run after the person's next prompt no longer appears as "Kiro ran the tests" after the guard (`Tell-Tale said so at step L; the agent finished anyway.` when the session ended before the prompt).

What each `verdict.guard` member means (steps are the numbers the viewer shows):

| member | meaning |
|---|---|
| `spoke_at_step` | the first time the guard spoke |
| `last_spoke_step` | the last time it spoke; the same as `spoke_at_step` when `times` is 1 |
| `times` | how many times it spoke |
| `change_step` | the last change made before the guard first spoke |
| `tested_by_step` | the guard's answer: the first test run after `last_spoke_step`, before the person's next prompt, whatever it showed; `null` when there is none |
| `test_result` | what that run showed: `"passed"`, `"failed"` or `"unknown"` (its output was cut or has no usable result); `null` with no answer |
| `answered_by_step` | the same run as `tested_by_step`, only when the verdict is VERIFIED, the run passed and it covers the last change; `null` otherwise. It is the "caught at the door" flag and nothing else: it is not "the first passing run" and not "the last test run" |
| `ended` | a Stop or a session end was recorded after `last_spoke_step` and before the person's next prompt |

`tested_by_step` used to be the last test run after the guard and `answered_by_step` the first passing one; for the order above they were 13 and 22. Exports written before this task keep their old numbers and are read as they were written.

Viewer check (viewer-design task 61's neighbour, no viewer code changed): the badge needs `answered_by_step` not null and a VERIFIED verdict, and the third stepper part is `answered_by_step` or else `tested_by_step`. For this order that is the change (9), the guard (11) and the failed answer (12), with no badge. `verdict.test.mjs` checks the model and the plan against an export of this shape.

Tests: `internal/rules/guard_test.go` (`TestGuardAnswerIsTheFirstRunBeforeANewPrompt`: the order above, no run before the prompt, a passing answer with a later last run, a passing answer left behind by a later change, a failing answer then a pass, an UNVERIFIED session whose failing run is after the prompt; `TestVerifiedSummaryNamesTheLastTestRun`; `TestGuardMember` has the failing-run-first case changed from "answered" to "not answered"). `cmd/telltale/guardstory_test.go` replays the order through `record`, `stop-guard`, `verdict` and `verdict --json`. Row 10 of the table above is that case.

## Amendments (2026-12-03, second review)

### 69. Only a missing file is "nothing recorded" (task 69)

The review found that `openProject` and `listSessions` took any error from `os.Stat` on the database for "no database". A permission error or an I/O fault then looked like an empty project: `verdict` said "nothing recorded yet ... run this command again", `sessions` listed nothing with exit 0, and `/state.json` answered an empty state, while the recording was there. The doc comment of `openProject` already said the path appears when the database "is there and cannot be read", so the code contradicted its own comment.

One function decides, in `cmd/telltale/session.go`:

- `locateDB(projectDir)` stats the database. `fs.ErrNotExist` is nothing recorded (`*nothingRecordedError`, the messages of task 61). Any other error is `unreadable(path, err)`: `cannot read <path>: <cause>`, which keeps the cause for `errors.Is`. It opens nothing and creates nothing.
- `openProject` calls `locateDB`, then `store.Open`, whose failure is also `unreadable`. `loadSession` and `listSessions` use `unreadable` for a query that fails after the store opened (a database with the wrong tables). There is one wording of "cannot read" in the code.
- `isNothingRecorded(err)` is the one way to ask whether a project is empty. The sentinel `errNothingRecorded` and the custom `Is` method are gone, so the condition has one identity. `listSessions` and `stateOf` no longer stat the database themselves: they call `openProject` and turn a nothing-recorded error into an empty list and an empty state.

What a command prints for a database it cannot reach: `telltale: cannot read <path>: <cause>` on stderr, nothing on stdout (so `sessions --json` does not print `[]` for a project it could not read), exit 1 for `verdict`, `export`, `open` and `sessions`. The server answers 500 for `/state.json`, `/sessions.json` and `/export.json`; "nothing recorded" stays 200 (empty state, `[]`) and 404 (export). The hook-file check that picks between "not set up" and "nothing recorded yet" is unchanged.

The cause is the system's words without the path (`permission denied`, `not a directory`): the error from `os.Stat` carries the path, so `locateDB` keeps only `PathError.Err` (task 75). It still matches `fs.ErrPermission` and the like with `errors.Is`.

Tests: `readerror_test.go`. A file where `.telltale` should be gives ENOTDIR on every Unix; an unreadable directory (`chmod 000`) gives EACCES and is skipped when the tests run as root and on Windows.

### 70. A poll takes no write lock (task 70)

`/state.json` is asked every two seconds by every open page. It called `store.Open`, whose migration runs in `BEGIN IMMEDIATE`: a write transaction, even when there is nothing to migrate. Each poll then took SQLite's one write lock and could make a `telltale record` wait (its `busy_timeout` is 5 s), and the other way round. `internal/store` now has `OpenReadOnly(path)`:

- It opens the existing file with `mode=ro` and the same `busy_timeout`. It creates neither the file nor the folder (a missing file is the error from `os.Stat`), runs no migration, and any write on it fails ("attempt to write a readonly database"). In WAL mode a reader and the writer do not block each other.
- A file with no `sessions` and `events` tables is `ErrNoSchema`. The recorder creates the file a moment before it creates the tables, and the page would otherwise see a fault in that moment. `openProjectReadOnly` (`cmd/telltale/session.go`) turns `ErrNoSchema` into nothing recorded, so `/state.json` is the empty state. A file that is not a database at all is an error, as before.
- It reads what version 1 had, so a database from before a later column is read as it is: `GetSessions` and `GetSessionStates`. `stateOf` is the only user; `/sessions.json` and `/export.json` still use `openProject`, which migrates, because they run when the page has news, not every poll.
- A reader that has not finished does not block a record either: the test starts a read transaction on the read-only store, records through the writer, and the reader keeps its snapshot.

Tests: `internal/store/readonly_test.go` (reads what the writer recorded and later events; a poll while the writer holds `BEGIN IMMEDIATE`; a record while a read transaction is open; no file or folder created and no migration of a version 1 database; writes refused; no tables is `ErrNoSchema`; junk is an error) and `cmd/telltale/state_test.go` (the handler answers while a record holds the write lock, and does not migrate; a file with no tables is an empty state and is left alone; records go through between polls). The first test fails after 3 s on the old `Open` path.

### 71. An index for "the newest sessions" (task 71)

`GetSessionStates` picks the newest five sessions with `ORDER BY first_seen DESC, rowid DESC LIMIT 5`. With no index on `first_seen`, SQLite scanned the whole `sessions` table and sorted it (`USE TEMP B-TREE FOR ORDER BY`) on every poll, so the cost of a poll grew with the project's history.

Schema version 3 adds `idx_sessions_first_seen ON sessions(first_seen)`. An index carries the rowid of each row, so the order `first_seen DESC, rowid DESC` is the index read backwards: the plan is `SCAN sessions USING INDEX idx_sessions_first_seen`, `limit` rows are read and nothing is sorted. The order is the one `GetSessions` used, so the page sees no change. (`GetSessions` itself groups every session with its events and still sorts; it runs only when the page has news.)

`migrate` is now versioned: a table of steps (`2` adds `events.tree_state`, `3` adds the index), each applied only to a database that holds an older version, inside the same `BEGIN IMMEDIATE`, then one `schema_version` row set to the current version. A step is written to be safe to run twice (`hasColumn`, `CREATE INDEX IF NOT EXISTS`) so a crash between a step and the version row cannot strand a database. A database at version 3 is left alone. The index is created in the same transaction as the other steps, so two processes opening an old file cannot both build it.

Tests (`internal/store/index_test.go`, `tree_test.go`): a new database has the index and is at the current version (3); `EXPLAIN QUERY PLAN` of the real lookup (`newestSessionsSQL`, shared with `GetSessionStates`) uses the index and has no temp b-tree (it has one, and no index, when the index is dropped); a version 2 database gets the index, keeps its rows and ends with one version row; a database already at the current version is not migrated again.

### 72. A server error says nothing about the machine (task 72)

`/sessions.json`, `/state.json` and `/export.json` put `err.Error()` in the body of a 500. For an unreadable database that text is `cannot read <path to telltale.db>: <cause>`, so anything that reaches the port (the server is loopback only and checks the Host header, so the exposure is small) learned the path of the recording and the database's own error text.

Every 500 now has the body `internal error` (`serverError` in `cmd/telltale/open.go`). The cause goes to the handler's log, one line `telltale: <route>: <error>`, and `runOpen` hands the handler its `stderr`, so the person who ran `telltale open` sees it in their terminal. `newOpenHandler` takes the log writer as its third argument; tests that do not read the log use `quietHandler`. A failure to encode the JSON is handled the same way. Not changed: the 404 of `/export.json` for nothing recorded or an unknown session id keeps its text. It is the person's own mistake or state, and the text holds the project folder the person started the server in, not the database path.

Tests (`servererror_test.go`): for a file that is not a database and for a file where `.telltale` should be, every route answers 500 with exactly `internal error` and none of the path or the cause in the body, and the log holds one line with the route and `cannot read <database>`; nothing recorded and an unknown session id write nothing to the log; through `runOpen`, the line reaches the command's stderr.

### 73. One port scan, and what the message promises (task 73)

`firstFreePort` (the suggestion for a busy `--port N`) and the default-port loop in `listenForOpen` were the same bounded scan written twice. `scanPorts(first, last, listen)` is now the only one: it tries the ports in order up to 65535, skips a port that is in use, stops at any other error, and says `errNoFreePort` when none is free. `bindOpen(listen, port, explicit)` uses it for both: the default scan is `port` to `port+20`, the suggestion is `port+1` to `port+20`, bound and let go. `listenForOpen` is `bindOpen` on the real network, and `listen` is a parameter so the logic is tested with a fake that has no real port (`portscan_test.go`).

- The suggestion was bound and released, so by the time the person types it another program may have taken it. The message now says so: `Try: telltale open --port 8001 (it looked free a moment ago)`. `--port 0` is not checked and carries no such words.
- A scan that fails with something other than a busy port (permission denied) gives `--port 0` as the suggestion. Before, the suggestion scan ignored such errors and went on.
- When the default scan runs into the end of the port range, the message names the last port tried (`ports 65530 to 65535`), not `port+20`, which could be above 65535.
- `addrInUse` matches the errno (`syscall.EADDRINUSE`, also inside `*net.OpError` and wrapped errors). On Windows the same fault is `WSAEADDRINUSE`, which `syscall.EADDRINUSE` does not equal and which cannot be named in code that builds elsewhere without build tags, so the words of the system's message stay as a fallback, and the code says why. Tests: the errno bare, in a `net.OpError` and wrapped; the Linux/macOS and Windows words; permission denied, an unrelated error and nil are not "in use"; a really busy port is known by its errno on platforms that give one.

### 74. Tests that do not wait for the clock, and a guard that cannot be skipped in CI (task 74)

- **Time (TEST-6).** Four tests in `cmd/telltale` and two in `internal/store` waited 2 or 3 ms to make one session newer than another. Looked at first: the order is `first_seen DESC, rowid DESC`, so two sessions that tie on the clock are still ordered by their rows, and the wait was not needed for correctness; it was an unexplained assumption. Each such test now stamps the sessions with a time of its own (`stampFirstSeen`, `stampSession`: an `UPDATE` of `sessions.first_seen` in the test) and says what it means. Two new tests show what the order follows: the times, not the order the rows were written in, and the rows when the times are equal. No test in the repository sleeps.
- **Ports (TEST-7).** The probe in `holdPorts` binds a port and lets it go, so a program outside the test can take it before the test uses it, and nothing in the test can prevent that. The exact scan (first free port, the 21st port, none free, the end of the range, other errors) is tested without any real port in `portscan_test.go` (task 73). The tests that still use real ports check the wiring (the printed address is the bound one, the browser is given it, the Host allowlist follows it, a suggested port can be started) and no longer assert one exact port number; one test that needed exactly one port was removed because the fake test covers it exactly. `portTests`, a mutex held from `holdPorts` until the test ends, keeps the real-port tests one at a time, whatever a later change does to the package. The race detector (`go test -race -count=20 -run 'Open|Wait|Port'`) found a test that read the list of browser calls while the server's goroutine wrote it; the test now waits for the call on a channel.
- **One pin for the next steps (ARCH-6).** `wantNextSteps` in `init_test.go` is the literal text of the next steps, with a comment saying it is the one place that pins the words. `readme_test.go` compares the README with that literal and no longer with the constant in `init.go`, so the wording is pinned once, in the same way, for both.
- **The home-path guard in CI (TEST-8).** `TestTrackedFilesHoldNoRealHomePath` skipped when git was missing or `git ls-files` failed, so a runner without git lost the guard without anyone seeing it. `guardMustRun(os.Getenv("CI"))` is true for any value except empty, `0` and `false`; then the test fails with the reason. At a desk it still skips.
- **"1 step" (TEST-9).** Looked at first: `TestSessionsPrintsOneLinePerSessionNewestFirst` already asserts both words (`1 step` for the session with one step, `2 steps` for the other). Nothing was added.
