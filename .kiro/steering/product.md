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
- `telltale stop-guard` — the Stop hook: read the event, and when the session is unverified block the agent with one message (see "Stop guard").
- `telltale verdict` — apply fixed rules to a session, return findings.
- `telltale export` — write one session file (JSON) for the viewer; `--sanitize` replaces paths and redacts secrets.
- `telltale init` — write the hook file into a project's `.kiro/hooks/`.
- `telltale sessions` — list the project's recorded sessions, newest first.
- `telltale open` — serve the viewer and the recordings on 127.0.0.1; the page follows the session as it is recorded.
- `telltale site` — write the viewer, with its samples, as a static site.
- `telltale version` — print the version.

## Verdict rules (v1)

A session is **verified** when files were changed and the last test run passed
after the last change. A change is an applied edit made with an edit tool, or a
command that changed files in a git work tree (`sed -i`, a code generator).
Whether a test run passed is read from its output as well as its exit code,
because the exit code can belong to another command in the same line. Findings
fire when:

- changes were made after the last test run (change is unverified)
- files were changed and no test command ever ran
- the last test run failed
- the last test run has no usable result (its output was cut or filtered)
- one command changed files and ran tests, and the tests were not its last step
- a command failed and was never run again successfully
- a Go test result came from the cache (`(cached)`) after a change
- (note) the project is not a git work tree, so shell changes are not seen

## What Tell-Tale can see

Inside a git work tree, `record` takes a snapshot of the tree (status, size and
modification time of each changed path) on session, prompt, tool-result and
stop events, so a file changed by any command shows up. Outside git, or when git
is missing or too slow (1.5 s), no snapshot exists and only edits made with
Kiro's edit tools are seen; a shell edit is invisible, and the verdict carries a
note saying so. A session in that state can say `NO_CHANGES` while files changed,
so the wording is "Tell-Tale saw no file change", never "no file was changed".

## Stop guard

Tell-Tale blocks the agent (stderr message, exit 1) so it goes back and runs the
tests. It speaks once per state of the code, so again only after a new change,
and at most three times in a session.

## Rules the product keeps

- Real recordings stay in `.telltale/` on the developer's machine, never in Git.
- Recorded text is shown as text, never rendered as HTML.
- A field Kiro did not send is stored and shown as "unavailable". Nothing is guessed.
- Before/after events are paired only when the data supports it.
- No accounts, no cloud, no network calls.
