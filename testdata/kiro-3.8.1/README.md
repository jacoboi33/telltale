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
