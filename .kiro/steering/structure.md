---
inclusion: always
---

# Tell-Tale — package structure

## Proposed layout

```
cmd/telltale/        main package; CLI entry point (record, verdict, export,
                     init, mcp subcommands); the stop guard is
                     cmd/telltale/stopguard.go, and whether a session was
                     warned is kept in internal/store

internal/hook/       types for every hook event payload; JSON unmarshalling
internal/store/      SQLite-backed event store; session and event CRUD
internal/norm/       turns stored events into steps: kind, label, test outcome, pairing
internal/tree/       working-tree snapshot taken with git, and the changes between two
internal/rules/      verdict rules; pure functions over stored events
internal/export/     sanitized-JSON export for the viewer
internal/viewer/     embedded static files (HTML, CSS, JS); no build step

testdata/            read-only reference fixtures; never written at test time
testdata/kiro-3.8.1/ real payloads captured from kiro-cli 3.8.1
```

## Principles

- `cmd/telltale` wires subcommands together and owns os.Exit. It calls
  internal packages; internal packages do not call each other in circles.
- `internal/rules` has no I/O. It takes a slice of events and returns
  findings. This makes it straightforward to unit-test.
- `internal/store` owns the SQLite connection. Nothing else opens the
  database file.
- `internal/viewer` contains only static assets. The binary embeds them
  with `//go:embed`; the directory is also publishable as-is.
- `testdata/` is read-only at test time. Tests that need a writable
  database create a temp directory via `t.TempDir()`.
- Real session data lives in `.telltale/` at runtime, excluded from Git
  via `.gitignore`.

## Naming

Packages use short, lowercase names with no underscores. Types that
represent hook events are named after the event (e.g. `PreToolUse`,
`PostToolUse`). Exported identifiers follow standard Go conventions.
