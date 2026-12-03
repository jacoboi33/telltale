---
inclusion: always
---

# Tell-Tale — product

## What it is

Tell-Tale is a local-first flight recorder for Kiro agent sessions.
It records every hook event the agent emits, rules on whether the work was
actually verified, and can tell the agent about an open finding before it stops.

The name and the look come from Poe's "The Tell-Tale Heart" (1843): the narrator
swears all is well while a heartbeat under the floorboards gives him away. Here
the agent is the narrator and the recording is the heart. The timeline is a
heartbeat trace — every event is a beat, a test run is a tall spike, a failing
test a jagged one — so the rhythm of a session can be read at a glance. An
unverified session ends with the heart still beating. A verified session ends at
rest. The stop guard is the beat the agent cannot ignore: it is told once,
plainly, what is unproven.

## Who it is for

A developer who lets Kiro change code and wants to know, without rereading the
whole chat, whether "done" is backed by evidence: did the tests run, did they
pass, and did they run after the last edit?

## Commands

- `telltale record` — read one hook event from stdin, store it.
- `telltale verdict` — apply fixed rules to a session, return findings.
- `telltale export` — write one sanitized JSON file for the viewer.
- `telltale init` — write the hook file into a project's `.kiro/hooks/`.
- `telltale mcp` — serve verdict and timeline over stdio (stretch goal).

## Verdict rules (v1)

A session is **verified** when edits were made and the last test run passed
after the last edit. Findings fire when:

- edits were made after the last test run (change is unverified)
- files were edited and no test command ever ran
- the last test run failed
- a command failed and was never run again successfully
- a Go test result came from the cache (`(cached)`) after an edit

## Stop guard

Tell-Tale blocks the agent once per session (stderr message, exit 1) so it goes
back and runs the tests. It never blocks a second time for the same session.

## Rules the product keeps

- Real recordings stay in `.telltale/` on the developer's machine, never in Git.
- Recorded text is shown as text, never rendered as HTML.
- A field Kiro did not send is stored and shown as "unavailable". Nothing is guessed.
- Before/after events are paired only when the data supports it.
- No accounts, no cloud, no network calls.
