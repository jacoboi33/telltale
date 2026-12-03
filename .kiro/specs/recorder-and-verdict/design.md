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
func (s *Store) IsWarned(sessionID string) (bool, error)
func (s *Store) MarkWarned(sessionID string) error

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

type NormEvent struct {
    store.Event
    Classification Classification
    Applied        bool
    IsTestRun      bool
    ExitCode       *int
    IsCached       bool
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
    Findings  []Finding
}

// RunVerdict is a pure function: no I/O, no side effects.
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
    UNIQUE(session_id, seq)
);

-- Records for inputs that could not be parsed
CREATE TABLE IF NOT EXISTS rejects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at TEXT    NOT NULL,  -- ISO 8601 UTC
    raw_input   BLOB    NOT NULL,
    error       TEXT    NOT NULL
);

-- Tracks which sessions have been warned by stop-guard
CREATE TABLE IF NOT EXISTS stop_guards (
    session_id TEXT PRIMARY KEY,
    warned_at  TEXT NOT NULL   -- ISO 8601 UTC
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

```json
{
  "schema_version": 1,
  "exported_at": "<ISO 8601 UTC>",
  "session": {
    "session_id": "<string>",
    "cwd": "<string>",
    "first_seen": "<ISO 8601 UTC>"
  },
  "events": [
    {
      "seq": 1,
      "arrived_at": "<ISO 8601 UTC>",
      "hook_event_name": "<string>",
      "tool_name": "<string | null>",
      "tool_input": "<object | null>",
      "tool_response": "<string | null>",
      "classification": "<edit|command|read|other>",
      "applied": false,
      "is_test_run": false,
      "exit_code": "<integer | null>",
      "is_cached": false,
      "diff": "<unified diff string | null>"
    }
  ],
  "pairings": [
    { "pre_seq": 1, "post_seq": 2 }
  ],
  "verdict": {
    "verdict": "<VERIFIED|NO_CHANGES|UNVERIFIED>",
    "session_id": "<string>",
    "findings": [
      {
        "rule_id": "<string>",
        "explanation": "<string>",
        "severity": "<error|warning>",
        "evidence": [1, 2]
      }
    ]
  }
}
```

#### Full example — `testdata/kiro-3.8.1/median-fix.hooks.jsonl`

The session `sess_bb0504ed-2ad3-411d-8b1f-5a0d25ba9221` from `median-fix.hooks.jsonl` contains (in received order):

| seq | hook_event_name | tool_name | classification | applied | is_test_run | exit_code |
|---|---|---|---|---|---|---|
| 1 | UserPromptSubmit | — | other | false | false | null |
| 2 | SessionStart | — | other | false | false | null |
| 3 | PreToolUse | execute_bash | command | false | true | null |
| 4 | PermissionRequest | execute_bash | other | false | false | null |
| 5 | PostToolUse | execute_bash | command | false | true | 1 |
| 6 | PreToolUse | read_file | read | false | false | null |
| 7 | PostToolUse | read_file | read | false | false | null |
| 8 | PreToolUse | str_replace | edit | false | false | null |
| 9 | PermissionRequest | str_replace | other | false | false | null |
| 10 | PostToolUse | str_replace | edit | true | false | null |
| 11 | PreToolUse | execute_bash | command | false | true | null |
| 12 | PermissionRequest | execute_bash | other | false | false | null |
| 13 | PostToolUse | execute_bash | command | false | true | 0 |
| 14 | Stop | — | other | false | false | null |
| 15 | SessionEnd | — | other | false | false | null |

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
    store.go           — Store type; Open, Close, RecordEvent, GetEvents,
                         GetSessions, RecordReject, MarkWarned, IsWarned
    schema.go          — CREATE TABLE statements; schema migration sentinel
    migrations.go      — versioned DDL applied on first open

internal/norm/
    classify.go        — ClassifyEvent, IsEdit, IsCommand, IsTestRun,
                         IsApplied, ExitCode, IsCached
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

A `PostToolUse` event is an edit when `tool_name` ∈ `{str_replace, fs_write, fs_append, delete_file}`, **or** when `tool_name` is not in the known read-only set `{read_file, execute_bash, run_command, shell}` and `tool_input` contains any key matching one of the write-indicator patterns: exact match `newStr` or `oldStr`, or suffix `write` or substring `path` (the `path` pattern is only applied when `tool_name` is not `read_file`).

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

## Verdict rules

| Rule ID | Severity | Fires when |
|---|---|---|
| `EDIT_AFTER_LAST_TEST` | error | `max(seq of applied edits)` > `max(seq of test-run PostToolUse)`, and at least one test run exists. |
| `NO_TEST_RUN` | error | At least one applied edit exists and no test-run `PostToolUse` exists. |
| `LAST_TEST_FAILED` | error | The test-run `PostToolUse` with the highest `seq` has exit code ≠ 0. |
| `FAILED_COMMAND_NOT_RERUN` | warning | A `PostToolUse` command has exit code ≠ 0 and no later `PostToolUse` with the same `tool_input.command` has exit code 0. |
| `CACHED_TEST_RESULT` | warning | A test-run `PostToolUse` contains `(cached)` and at least one applied edit has `seq` < that test run's `seq` (i.e., there is an edit before the cached run with no non-cached passing run after). |

Overall verdict:
- `VERIFIED`: no findings, at least one applied edit, last test-run exit code 0 and its seq > max(applied edit seq).
- `NO_CHANGES`: no applied edits.
- `UNVERIFIED`: anything else.

`internal/rules` has no I/O. `RunVerdict(events []store.Event, pairings []norm.Pairing) Verdict` takes pre-fetched data and returns a pure result.

## Concurrency and sequence ordering

Two concurrent `telltale record` calls for the same session race to assign the next sequence number. The design uses `BEGIN IMMEDIATE` (which acquires a write lock at transaction start in SQLite WAL mode) to ensure the `SELECT MAX(seq)` and the `INSERT` are atomic. The loser blocks until the winner commits, then observes the winner's row and uses `MAX(seq)+1` correctly.

For different sessions, no serialisation is needed; each session's sequence is independent.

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
| P5 | The verdict is `VERIFIED` if and only if: at least one applied edit exists, no findings are present, the last test-run `PostToolUse` exit code is 0, and its `seq` is greater than the `seq` of every applied edit. | `internal/rules` | Verdict ↔ definition. |
| P6 | The verdict is `NO_CHANGES` if and only if no applied edits exist. | `internal/rules` | Verdict ↔ definition. |
| P7 | Pairing is injective: each `PreToolUse` seq appears in at most one pairing, and each `PostToolUse` seq appears in at most one pairing. | `internal/norm` | No event is paired twice. |
| P8 | A `PostToolUse` is never paired with a `PreToolUse` that comes after it in sequence order. | `internal/norm` | Causality: post cannot precede pre. |
| P9 | For any sequence of events, `NO_TEST_RUN` fires if and only if at least one applied edit exists and there is no test-run `PostToolUse`. | `internal/rules` | Rule definition. |
| P10 | `record` on empty input exits 0 and inserts exactly one row into `rejects` with no row in `events`. | `internal/store` | Reject path correctness. |

## Error Handling

- `record` and `stop-guard` never exit non-zero on bad input from the agent; they write to `rejects` and exit 0. This prevents hook errors from breaking the agent.
- `record` exits non-zero only when the SQLite database cannot be opened or written (filesystem error, permissions).
- `stop-guard` stderr message format: one or two plain-English sentences starting with `telltale:`, naming the finding and the exact next step. Example: `telltale: mathx/median.go was edited after the last test run, so nothing shows the change works. Run the tests before you finish.`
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

4. **Unknown write tools are classified by key pattern, not tool name.** Since Kiro may add tools without notice, the write-indicator key pattern heuristic (REQ-2 AC 8) is intentionally broad. False positives are acceptable; false negatives (missing an edit) would cause a wrong `VERIFIED` verdict, which is worse.

5. **Test-pattern matching is substring, case-insensitive.** A command `cd /work && go test ./...` matches `go test`. This is intentionally broad to avoid false negatives from path prefixes.

6. **Exit code parsing uses the last `Exit Code: N` occurrence.** Some commands chain multiple sub-commands; the last exit code reflects the final outcome. This matches observed Kiro behaviour.

7. **`--sanitize` redaction uses fixed regex patterns.** The pattern list in REQ-5 AC 31 is not exhaustive for all possible secret formats; it covers the common cases observed in Kiro sessions (GitHub tokens, OpenAI keys, Bearer tokens, `.env` style assignments). Users who need stronger redaction should post-process the export.

8. **`telltale open` generates export in memory without `--sanitize`.** The in-memory export for the viewer is not sanitised by default. If the user wants a sanitised viewer, they should use `telltale export --sanitize` and serve the file separately.

9. **The browser viewer placeholder is a minimal valid HTML file.** `internal/viewer/index.html` contains a valid HTML5 document with a "viewer placeholder" message. It will be replaced wholesale by the browser-viewer spec; no logic from it carries forward.

10. **Config file (`.telltale/config.json`) absence is silent.** Missing or malformed config silently uses defaults. No error is printed; this avoids noise in hook output.

11. **`seq` starts at 1.** The first event of a session has `seq = 1`. This is a 1-based index. Property P1 is defined over 1..N.

12. **`arrived_at` uses Go's `time.Now().UTC()` with microsecond truncation.** Sub-microsecond precision is discarded to keep SQLite text format compact. ISO 8601 format: `2006-01-02T15:04:05.000000Z`.

13. **`FAILED_COMMAND_NOT_RERUN` checks the exact `tool_input.command` string.** If the user reruns a command with a slightly different invocation (e.g., added a flag), it is not considered a rerun of the original. This is intentionally strict.

14. **`CACHED_TEST_RESULT` fires only when a cached test run follows an edit.** A cached test run with no preceding edit in the session does not trigger the finding, since there is no unverified change.

15. **The export diff for `str_replace` is computed from `oldStr`/`newStr` only.** No file I/O is performed during export. The diff is a synthetic unified diff with no filename context lines beyond `--- a/path` and `+++ b/path` derived from `tool_input.path`.
