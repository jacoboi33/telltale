# Tell-Tale: product brief

This is the input handed to Kiro. Kiro's steering files and spec are written from it.

## Pitch

"The agent said it was done. Here's what actually happened."

Tell-Tale is a local-first flight recorder for AI coding agent sessions, built on Kiro
hooks. It records what the agent did, rules on whether the work was actually verified, and can tell
the agent so before it stops.

## Who it is for

A developer who lets Kiro change code and wants to know, without rereading the whole chat, whether
"done" is backed by evidence: did the tests run, did they pass, and did they run after the last edit?

## What it does

1. **Record.** Kiro hooks pipe each event's JSON to `telltale record` on stdin. Events are stored in a
   local SQLite file, per session, in arrival order. The hook is fast and prints nothing on success.
2. **Verdict.** `telltale verdict` applies fixed rules to a session and returns findings, each one
   linked to the events that prove it. No model is involved. Rules for v1:
   - edits were made after the last test run (the change is unverified)
   - files were edited and no test command ever ran
   - the last test run failed
   - a command failed and was never run again successfully
   - a Go test result came from the cache (`(cached)`) after an edit
   A session with edits whose last test run passed after the last edit is "verified".
3. **Stop guard.** Wired to Kiro's `Stop` hook, Tell-Tale tells the agent about an open finding
   (message on stderr, exit 1), so the agent goes back and runs the tests. It speaks once per
   state of the code, so again only after a new change, and at most three times a session.
4. **Viewer.** A static page (plain HTML, CSS and JavaScript, no build step) that shows the
   verdict first, then the timeline as evidence, drawn as a heartbeat trace: each finding links
   to the failing test, the exact edit as a diff, and the rerun. Session picker, step controls,
   detail panel. Replay is read-only: it never runs a recorded command or contacts a recorded tool.
5. **Export.** `telltale export` writes one sanitized JSON file the viewer can load with no server, so
   a sample session can be published for people to try in a browser.
6. **Setup.** `telltale init` writes the hook file into a project's `.kiro/hooks/`.
7. **MCP (stretch).** `telltale mcp` serves the current session's verdict and timeline to Kiro over
   stdio, so the agent can ask what it actually ran.

## Rules the product keeps

- Real recordings stay on the machine, in `.telltale/`, and never go into Git.
- Recorded text is shown as text, never as HTML.
- A field Kiro did not send is stored and shown as "unavailable". Nothing is guessed.
- Before and after events are paired only when the data supports it.
- No accounts, no cloud, no network calls.

## What Kiro really sends (measured, kiro-cli 3.8.1, V3 engine)

See `testdata/kiro-3.8.1/`. In short: payloads carry `session_id`, `hook_event_name`, `cwd`, and for
tool events `tool_name` and `tool_input`; `PostToolUse` adds `tool_response` as a string; an
`execute_bash` response ends with `Exit Code: N`. There is no timestamp, sequence number or
tool-call id, and `Stop` carries no final message. Built-in tools seen: `execute_bash`, `read_file`,
`str_replace`. A `Stop` hook that exits 1 with a message on stderr made Kiro continue the turn and
run the tests (measured in one run so far).

## Stack

Go for the CLI, one binary. SQLite through a pure-Go driver (no cgo), so `go install` works. The
viewer is static files embedded in the binary and also publishable as they are.

## Name and look

The name and the look come from Poe's "The Tell-Tale Heart" (1843, public domain): the narrator
swears all is well while a heartbeat under the floorboards gives him away. Here the agent is the
narrator and the recording is the heart.

- The timeline is a heartbeat trace: every event is a beat, a test run is a tall spike, a failing
  test a jagged one, an edit a different shape, so the rhythm of a session can be read at a glance.
- An unverified session ends with the heart still beating. A verified session ends at rest.
- The stop guard is the beat the agent cannot ignore: it is told once, plainly, what is unproven.
- Dark, candle-lit, floorboards and old paper; typewriter headings, monospace evidence. The theme
  carries meaning and stays legible. It is not decoration.
- Machine values stay plain: VERIFIED, UNVERIFIED, NO_CHANGES.
