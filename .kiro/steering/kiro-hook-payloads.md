---
inclusion: fileMatch
fileMatchPattern: "internal/hook/**/*.go"
---

# Kiro hook payload shapes

Measured from `testdata/kiro-3.8.1/median-fix.hooks.jsonl`, kiro-cli 3.8.1,
V3 engine. Each line in that file is:

```json
{"received_at": <unix seconds float>, "payload": <Kiro stdin JSON>}
```

`received_at` is stamped by the recording script, not by Kiro.

## Fields present on every payload

| Field             | Type   | Notes                        |
|-------------------|--------|------------------------------|
| `session_id`      | string | UUID, same across all events |
| `hook_event_name` | string | See event names below        |
| `cwd`             | string | Working directory            |

## Per-event fields (in addition to the common fields)

| Event             | Additional fields                                      |
|-------------------|--------------------------------------------------------|
| UserPromptSubmit  | `prompt` (string)                                      |
| SessionStart      | —                                                      |
| PreToolUse        | `tool_name`, `tool_input` (object)                     |
| PermissionRequest | `tool_name`, `tool_input` (object), `permission` (object) |
| PostToolUse       | `tool_name`, `tool_input` (object), `tool_response` (string) |
| Stop              | —                                                      |
| SessionEnd        | `reason` (string)                                      |

## Observed tool_input shapes

**execute_bash** `tool_input`:
`command`, `description`, `cwd` (null or string), `run_in_background` (bool),
`timeout` (null or number).
PermissionRequest omits `cwd` and `timeout`.

**read_file** `tool_input**:
`path`, `offset` (null or number), `limit` (null or number).

**str_replace** `tool_input`:
`path`, `oldStr`, `newStr`, `replace_all` (bool).

## tool_response notes

- `tool_response` is always a plain string, never a parsed object.
- An `execute_bash` response ends with `\n\nExit Code: N`.
- A `read_file` response wraps content in an XML-like envelope:
  `<file name="…" language="…"><content>…</content></file>`.
- A `str_replace` response is a short confirmation string.

## What is not present

No payload carries a timestamp, a sequence number, or a tool-call id.
`Stop` does not carry the agent's final message.
PermissionRequest fired even with `--trust-all-tools`; it did not fire for
`read_file` in this run.
UserPromptSubmit arrived before SessionStart in this run.

## Parsing rule

**A field that is absent in the payload is recorded as unavailable. It is
never guessed, defaulted, or inferred from context.** When a struct field has
no corresponding key in the JSON, store the zero value and mark it absent
(e.g. with a sentinel, a pointer, or a separate boolean). Do not substitute a
plausible value.

## Hook file format

A standalone hook file in `.kiro/hooks/` that kiro-cli 3.8.1 (V3) loads, as
measured on this machine and as Kiro's hook docs give it:

```json
{
  "version": "v1",
  "hooks": [
    {"name": "telltale-record-session-start", "trigger": "SessionStart", "action": {"type": "command", "command": "telltale record"}, "timeout": 10},
    {"name": "telltale-stop-guard", "trigger": "Stop", "action": {"type": "command", "command": "telltale stop-guard"}, "timeout": 10}
  ]
}
```

- `hooks` is an array, one entry per trigger. `trigger` is PascalCase.
- `timeout` is in seconds. No `matcher` means the hook matches everything.
- The command receives the payload on stdin.
- Exit 1 from a `Stop` hook made Kiro continue the turn. Exit 2 did not
  (`testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl`).
- The shape `{"name": …, "hooks": {"SessionStart": [{"command": …}]}}` is not
  documented for V3 and is not used.
