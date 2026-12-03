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

## A real session where the fix was a shell command

| File | What happened |
|------|---------------|
| `live-sed-fix.hooks.jsonl` | A real session recorded with telltale 0.1.0's hooks on 2026-12-02, on a toy Go package in `/work/mathx-demo`. Kiro first ran `go test ./... 2>&1 \| head -30; cat mathx/median.go`: the tests failed, and the command still exited 0, because the exit code is `cat`'s. Kiro then fixed the bug with no edit tool at all: `sed -i '' 's\|...\|...\|' mathx/median.go && go test ./... 2>&1`, which passed. |

The snapshots were added by hand afterwards, because telltale 0.1.0 did not capture them. Where a line has a
top-level `telltale_tree_state` member in `payload`, it is the working-tree snapshot Tell-Tale would have taken at that
moment: clean on `UserPromptSubmit`, `SessionStart` and the first `PostToolUse`, and `mathx/median.go` modified on the
second `PostToolUse` and on `Stop`. Kiro never sends that member. `telltale record` accepts it as a test hook and uses it
instead of running git (design.md, task 23). The other lines are as Kiro sent them, apart from the path prefix
(`/work/mathx-demo` replaces the local checkout path).

What this run shows:

- A fix can come from `sed -i` and no `str_replace` or `fs_write` ever fires, so edit tools alone miss it.
- `PostToolUse` `tool_input` here carries `"description": null` and `"cwd": null`, which the earlier captures did not.
- `Exit Code: N` is the exit code of the whole command line, so `A | head; cat f` reports `cat`'s.

