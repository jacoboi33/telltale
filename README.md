# Tell-Tale

The agent said it was done. Here's what actually happened.

Tell-Tale records a Kiro session through Kiro's hooks. It gives a verdict (VERIFIED, UNVERIFIED or NO_CHANGES) from fixed rules. It speaks up when the agent tries to finish with unproven changes. It replays the session as a heartbeat strip in the browser. Everything stays on your machine.

![The Tell-Tale viewer showing a session where Tell-Tale caught an untested change](docs/img/viewer-caught.png)

## Try it without installing

Live demo: https://jacoboi33.github.io/telltale/

New here? Take the one-minute tour: https://jacoboi33.github.io/telltale/?tour=1

- [Fixed and proven](https://jacoboi33.github.io/telltale/?sample=proven): Kiro saw the test fail, fixed the bug and ran the tests again.
- [Said done, never tested](https://jacoboi33.github.io/telltale/?sample=untested): recorded with the guard off. Kiro changed the code and stopped. Nothing shows the change works.
- [Caught at the door](https://jacoboi33.github.io/telltale/?sample=caught): Kiro tried to finish without testing, Tell-Tale spoke up, and Kiro ran the tests.

Demo script: [docs/demo-script.md](docs/demo-script.md)

## Install

You need Go 1.27.1 or newer (the version in `go.mod`). There is no cgo and the result is one binary.

```
go install github.com/jacoboi33/telltale/cmd/telltale@latest
```

With an older Go (1.21 or later), the `go` command downloads the toolchain named in `go.mod` by itself (`GOTOOLCHAIN=auto`, the default).

Or clone the repository and run `make install`.

## Use it

Four steps, in this order. Run them in the project you work on with Kiro.

Tell-Tale records from the moment you run `init`. It cannot import earlier sessions.

**1. Set up the hooks.** This one needs no Kiro session.

```
$ telltale init
wrote .kiro/hooks/telltale.json and updated .gitignore
Tell-Tale records Kiro sessions in this folder from now on. It cannot read sessions from before.
Next:
  1. Start Kiro here and ask for a change:   kiro-cli chat
  2. See the verdict:                        telltale verdict
  3. Replay the session in your browser:     telltale open
```

This writes `.kiro/hooks/telltale.json` and adds `.telltale/` to `.gitignore`. It records five hook events (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, SessionEnd) and sets the Stop hook to the stop guard. If `telltale` is not on your PATH, the hook file holds the binary's full path and `init` prints a line saying so. If the hook file exists, `init` exits with 1, writes nothing, says Tell-Tale is already set up and prints the same next steps; `--force` rewrites the hook file. `telltale init --no-guard` records the Stop event but never speaks to the agent.

**2. Work in Kiro.** Start Kiro in that folder with `kiro-cli chat` and ask for a change. Each hook event is stored in `.telltale/telltale.db` in the project. `telltale record` prints nothing. Until a session has run, `telltale verdict`, `sessions` and `export` have nothing to show. They say so, and tell you what to do (`not set up in <dir>. Run: telltale init`, or `nothing recorded yet in <dir>`). `telltale open` in a set-up folder starts anyway and waits for Kiro.

**3. Ask for the verdict.**

```
$ telltale verdict
UNVERIFIED
mathx/median.go was edited and no test command was run, so nothing shows the change works.
[NO_TEST_RUN] mathx/median.go was edited and no test command was run, so nothing shows the change works. (step 4)
```

That output comes from replaying one recorded Kiro session (`testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl`) into a scratch git project. The first line is the verdict, the second is the summary, and each finding follows with the steps it rests on. The exit code is 0 for VERIFIED and NO_CHANGES, 3 for UNVERIFIED, and 1 for an error such as nothing recorded. `telltale verdict --json` prints one JSON object (`verdict`, `session_id`, `summary`, `findings`, `guard`) and uses the same exit codes. `--session ID` picks a session; the default is the newest.

**4. Look at the session.**

```
$ telltale open
http://127.0.0.1:7999
```

This serves the viewer on 127.0.0.1 and opens your browser. You can leave it open beside Kiro: it follows the session as Kiro records it, with a "● LIVE" mark, and checks for news every 2 seconds. Run it right after `init`, before Kiro has recorded anything, and the page says "Nothing recorded yet" and fills in with the first event. When the verdict is UNVERIFIED, the page shows a prompt to paste into Kiro and a Copy prompt button. Tell-Tale never runs anything itself. Stop it with Ctrl-C. It tries port 7999 first. If that port is busy (another `telltale open`, for another project), it uses the first free port of the next 20 and prints the address it bound. `--port N` asks for exactly that port: when it is busy, `open` fails and names a free one (`telltale: port 7999 is already in use (another telltale open?). Try: telltale open --port 8000 (it looked free a moment ago)`). `--no-browser` only prints the address, and `--session ID` picks a session.

More commands:

**List the sessions.**

```
$ telltale sessions
sess_5e7667f9-00cc-406a-9ba9-010ac00705cf  2026-12-04T01:11:15.964204Z  5 steps  UNVERIFIED
```

Each line is the session id, the time of its first event (UTC), the number of steps and the verdict, newest first. A before/after pair is one step, so the number matches the one the viewer shows. `--json` prints an array; each entry has `session_id`, `start_time`, `first_seen`, `last_seen`, `event_count` (events recorded), `steps`, `verdict` and `project_name`.

**Save a session as a file to share.**

```
telltale export --sanitize --out file.json
```

This writes one session file for the viewer and prints `telltale: N redactions made` on stderr. Open it in the viewer with the "Open a session file" button, or drop it on the page. Without `--out` the JSON goes to stdout.

**Publish the viewer as a static site.**

```
telltale site --out dir
```

This writes the viewer and its three samples into `dir`. It refuses a directory that is not empty unless you add `--force`.

**Print the version.**

```
$ telltale version
0.1.0
```

### Try it on a toy bug

`docs/demo/mathx-demo` is a small Go package with a failing test. `Median` reads `s[mid+1]` where it should read `s[mid-1]`.

```
cp -R docs/demo/mathx-demo /tmp/mathx-demo
cd /tmp/mathx-demo
git init
telltale init
```

Start Kiro in that directory and ask:

> Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.

Then run `telltale verdict` and `telltale open`.

What we saw when we tried this twice: Kiro made the edit, tried to stop, Tell-Tale spoke, and Kiro ran the tests. That is two runs. An agent may also run the tests on its own before it stops, or decline to run them. The bundled sample "Caught at the door" is a recording of this kind of run.

## What the verdict means

![The Tell-Tale viewer showing an UNVERIFIED session](docs/img/viewer-unverified.png)

These are all the rules. A finding has a severity: error, warning or note.

| Rule id | Severity | What it says |
|---|---|---|
| `NO_TEST_RUN` | error | Files were changed and no test command was run. |
| `EDIT_AFTER_LAST_TEST` | error | Files were changed after the last test run. |
| `TEST_ORDER_UNKNOWN` | error | One command changed files and ran tests, and the tests were not its last step. Nothing shows they saw the final change. |
| `LAST_TEST_FAILED` | error | The last test run failed. Its output shows failing tests, or its exit code is not 0. |
| `TEST_RESULT_UNAVAILABLE` | error | The last test run came after the last change but has no usable result. Its output shows neither a pass nor a failure, and its exit code cannot be trusted (for example, the output was cut with `head`). |
| `FAILED_CHECK_NOT_RERUN` | warning | A check failed and was not seen passing again. A check is a build, lint, type-check or test command Tell-Tale knows by name, such as `go vet` or `gofmt -l`. The last test run is reported by `LAST_TEST_FAILED` instead. |
| `CACHED_TEST_RESULT` | note | A Go test pass after a change came from Go's test cache (`(cached)`): the same code and tests passed in an earlier run. |
| `CHANGE_TRACKING_LIMITED` | note | The project is not a git work tree, or no snapshot could be taken, so only edits made with Kiro's edit tools are seen. Files changed by shell commands are not. |

The verdicts:

- **NO_CHANGES**: Tell-Tale saw no file change in the session. The summary says "Tell-Tale saw no file change in this session." It does not say that no file changed (see Limits).
- **UNVERIFIED**: files changed and at least one finding is an error.
- **VERIFIED**: files changed and no finding is an error. In practice that means the last test run passed after the last change.

Only errors change the verdict. A warning or a note never does.

## The stop guard

Kiro runs the Stop hook when the agent tries to finish. With the guard on (the default), that hook is `telltale stop-guard`. If the session is UNVERIFIED, it writes one message to stderr and exits 1. Kiro hands that message to the agent and the agent carries on. The message is the first error finding, plus "Run the tests before you finish." For example:

```
telltale: mathx/median.go was edited and no test command was run, so nothing shows the change works. Run the tests before you finish.
```

The guard speaks once per state of the code: it stays silent until the agent changes something again. It speaks at most three times in a session. It also records its own event, which the viewer shows as a heart on the strip.

The guard tells the agent. It does not lock anything, and the agent can still decline. We saw that in a run that is not bundled: the user had told Kiro not to run anything. Tell-Tale spoke, and Kiro answered that a hook had asked for tests but it would follow the user's instruction. The session ended UNVERIFIED. The bundled sample "Said done, never tested" is not that run. It was recorded with the guard off (`telltale init --no-guard`), so the guard never spoke in it.

## How it works

1. Kiro runs the hooks that `telltale init` wrote.
2. Each hook runs `telltale record`, which reads one event from stdin and stores it in SQLite in `.telltale/`.
3. `telltale verdict` and `telltale export` read the events and apply the rules.
4. `telltale export` writes the events and verdict as one session file (JSON).
5. The static viewer reads that JSON and draws the session.

Inside a git work tree, `record` also takes a snapshot of the tree (the output of `git status`, plus the size and modification time of each changed path) on session start, prompt, tool result and stop events. That is how a file changed by a shell command such as `sed -i` shows up. Git is given 1.5 seconds. Without a snapshot, only edit-tool edits are seen.

Whether a test run passed is read from its output as well as its exit code, because the exit code can belong to another command on the same line (`go test ./... | head; cat f` exits with `cat`'s code).

## Privacy

- Tell-Tale runs on your machine. There is no account. The binary makes no network calls, and the viewer requests only files from the server it was loaded from. `telltale open` listens on 127.0.0.1 only.
- Recordings are in `.telltale/` in the project. `telltale init` adds that directory to `.gitignore`.
- The replay is read-only. It never runs a command it recorded.
- `telltale export --sanitize` replaces your home directory with `$HOME` and the project directory with `$PROJECT`. It replaces secrets with `[REDACTED]`: strings that start with `ghp_`, `github_pat_`, `sk-` or `xox` and a Slack letter (`xoxb-`, `xoxp-`), AWS access key ids (`AKIA` or `ASIA` and 16 more characters), `Bearer` tokens, private key blocks, the `user:password@` part of a URL, values written as `"password": "x"` or `token: x` (also `secret`, `api_key`, with any prefix and any letter case, and in structured tool input), `password=`, `token=` and `key=` values, and any `NAME=value` with an upper-case name. The word "token" or "password" alone in a sentence is left as it is. It prints how many it replaced. This is pattern matching. Read a session file before you share it.
- Recorded text is always shown as text, never as HTML.

## Limits, stated plainly

- Measured against Kiro CLI 3.8.1 (V3 hooks) on macOS only. Windows is untested.
- Hook payloads carry no timestamps and no ids. Order is arrival order, and a Pre event is paired with its Post event only when the data supports it.
- Outside a git work tree, only edits made with Kiro's edit tools are seen. A session there can read NO_CHANGES while files changed.
- A command is a test run when it contains one of these (any letter case): `go test`, `npm test`, `pnpm test`, `yarn test`, `pytest`, `cargo test`, `mvn test`, `gradle test`, `make test`, `node --test`, `make check`. Jest and Vitest are seen through `npm test`, `pnpm test` or `yarn test`; a bare `npx jest` or `vitest` is not recognised. The result is read from Go, pytest, Jest and Vitest, cargo, Maven, Gradle and `node --test` output.
- A passing test run does not prove that the tests cover the change.

## Development

```
make test                    # gofmt check, go vet, go test ./...
make test-viewer             # the viewer's tests (needs Node 20 or newer)
bash scripts/smoke.sh        # builds the binary and replays recorded sessions (needs go, jq, perl, git)
```

`testdata/kiro-3.8.1/` holds payloads captured from Kiro CLI 3.8.1. Its README says what each file is and what was changed after capture. The fixtures in `internal/viewer/test/fixtures/` are written by hand and are not Kiro output. The tests replay these files; they do not run Kiro.

## Built with Kiro

- Steering files in `.kiro/steering` set the product, the stack, the layout and the hook payload shapes. Specs in `.kiro/specs` hold the requirements, design and tasks.
- `.kiro/agents` has the agent that built Tell-Tale one task at a time, and `.kiro/hooks` has the hooks this repository uses.
- [docs/kiro-usage.md](docs/kiro-usage.md) has notes on how Kiro was used in this project.

## Licence

MIT. See [LICENSE](LICENSE).
