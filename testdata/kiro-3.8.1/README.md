# Real Kiro hook payloads (kiro-cli 3.8.1, V3 engine)

`median-fix.hooks.jsonl` is one real headless Kiro session, recorded on 2026-12-02 by a throwaway
script that appended whatever Kiro wrote to each hook's stdin. Kiro fixed an off-by-one bug in a
toy Go package: failing `go test`, read the file, one `str_replace` edit, passing `go test`.

Each line is `{"received_at": <unix seconds, stamped by the script>, "payload": <Kiro's stdin JSON>}`.
The only change to the payloads is the path prefix (`/work/toy-go` replaces the local checkout path).

What this run shows, and nothing more:

| Trigger           | Fields on stdin                                                      |
|-------------------|----------------------------------------------------------------------|
| UserPromptSubmit  | session_id, hook_event_name, cwd, prompt                             |
| SessionStart      | session_id, hook_event_name, cwd                                     |
| PreToolUse        | session_id, hook_event_name, cwd, tool_name, tool_input              |
| PermissionRequest | the PreToolUse fields plus permission                                |
| PostToolUse       | the PreToolUse fields plus tool_response (a string)                  |
| Stop              | session_id, hook_event_name, cwd                                     |
| SessionEnd        | session_id, hook_event_name, cwd, reason                             |

- Built-in tools seen: `execute_bash`, `read_file`, `str_replace`. No MCP tool was called.
- No payload carries a timestamp, a sequence number or a tool-call id.
- `tool_response` for `execute_bash` is text that ends with `Exit Code: N`.
- `Stop` does not carry the agent's final message.
- UserPromptSubmit arrived before SessionStart in this run.
- PermissionRequest fired even with `--trust-all-tools`, and not for `read_file`.

## More runs (same day, same version)

| File | What happened |
|------|---------------|
| `stop-exit1-continues.hooks.jsonl` | Kiro was told to edit and not test. A lab `Stop` hook exited 1 with a message on stderr. Kiro carried on in the same turn and ran `go test` twice (the second time after `go clean -testcache`, because the first result said `(cached)`). Seen in 3 of 3 headless runs. |
| `stop-exit2-ignored.hooks.jsonl` | Same setup, the hook exited 2. Kiro did not continue. One run. |
| `edit-cancelled.hooks.jsonl` | An interactive session killed while the edit waited for approval. `PostToolUse` still fired for `str_replace`, with `tool_response` = `The tool call was cancelled before it was approved.` The file was not changed. |

So:

- A `PostToolUse` for an edit does not prove the edit happened. Read `tool_response`.
- After a `Stop` hook sent Kiro back to work, no second `Stop` arrived in these headless runs, and
  `SessionEnd` did not arrive either. Do not rely on either being the last event.
- `SessionEnd.reason` values seen: `client_disconnect`, `shutdown`.
- The lab hooks are not part of these files; they only show what Kiro sent.
