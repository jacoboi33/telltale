# How Kiro was used to build Tell-Tale

Tell-Tale was built for Kiroween, starting on Dec 2, 2026. This page says
who did what, with pointers into the repository so each claim can be checked.

## Who wrote what

- **Kiro (Kiro CLI 3.8.1, V3 engine) wrote the steering files, the specs and
  the code.** Every commit Kiro made starts with `kiro:`; there are
  156 of them out of 175 at the time of writing (`git log --oneline | grep -c ' kiro:'`).
- **Jacob chose what to build**, the name, the category and the licence, and
  recorded the demo.
- **Claude Code directed the work.** It captured real Kiro hook payloads before
  any spec existed, wrote the product brief and the prompts Kiro worked from,
  ran Kiro task by task, ran the tests after every task, looked at the result in
  a browser and sent Kiro back with what was wrong. Its own commits are the
  ones without the `kiro:` prefix: test fixtures, the brief, the sample
  recordings, a merge, and these documents.
- **An earlier project of Jacob's, Squadron** (a multi-agent review tool, begun
  before Oct 30), was used once to review the plan before building started.
  None of its code is in this repository. It does a related job, which is why
  it is mentioned here.

## Measured first, then specified

Kiro's hook payloads are the product's raw material, so the first thing done
was to capture them. Five real sessions were run in a toy Go repository with a
hook that only wrote its stdin to a file. That showed things no document told
us:

- payloads carry no timestamps, sequence numbers or tool-call ids;
- an edit that the user cancels still fires `PostToolUse`;
- a Stop hook that exits 1 with a message on stderr makes Kiro carry on with
  that message, and one that exits 2 is ignored.

Those captures are in `testdata/kiro-3.8.1/`, and the facts are written up in
`.kiro/steering/kiro-hook-payloads.md`. Because that file is steering, every
spec and every task Kiro wrote afterwards was written against what Kiro really
sends. The stop guard, the feature the demo turns on, exists because of the
third finding.

## Steering

`.kiro/steering/` has four files, all written by Kiro from the brief and the
captures: `product.md` (what Tell-Tale is, and the rules it must never break:
local only, read-only replay, recorded text shown as text, no claim that was
not measured), `tech.md` (Go, pure-Go SQLite, no cgo, a static viewer with no
framework and a strict content security policy), `structure.md` (packages and
where things go) and `kiro-hook-payloads.md` (the measured payloads and the
hook file format).

The steering did real work. "Fields Kiro did not send are null and shown as
unavailable; nothing is guessed" started as one line in `product.md` and can be
followed through the export schema, the rules and the viewer.

## Specs

Spec-driven development was used for everything except small fixes. There are
four specs under `.kiro/specs/`, each with requirements in EARS form, a
design and a task list:

| Spec | What it covers | Tasks |
|---|---|---|
| `recorder-and-verdict` | hook parsing, the SQLite store, normalisation, pairing, the verdict rules, the stop guard, export, the CLI | 75 |
| `heartbeat-viewer` | the first viewer: loading, validation, the trace, evidence, keyboard | 11 |
| `viewer-design` | the redesign: the heart monitor, the stamped verdict, the story of a session | 67 |
| `release` | README, licence, CI and the demo site | 9 |

Each task was one headless Kiro run with the custom agent, ending in one
commit. That kept every change small enough to check, and it is why the
history reads as a list of tasks.

The specs were not written once and followed. The recorder spec was amended sixteen
times and the viewer design thirteen, each time because running the real thing
showed a flaw. Each amendment is dated in the spec's `design.md`. Four of them:

- A design review before any code found six problems, among them a rule that
  would have refused VERIFIED whenever Go's test cache was hit.
- The first live session recorded with the finished binary got the wrong
  answer. Kiro had fixed the bug with `sed`, not its edit tool, and Tell-Tale
  said nothing had changed. In the same session a failing `go test` was piped
  into `head`, so its exit code was 0. That led to the working-tree snapshot
  and to reading test results from output.
- Tell-Tale's hooks were then turned on in this repository, and it recorded the
  Kiro session that built it: 111 steps, 107 shell commands. Its verdict
  printout was 51 KB and the viewer page was 150,000 px tall. That led to
  command labels, one finding per rule, and the session overview.
- On the last evening, Jacob used it for the first time on a project of his
  own, following only what the screen said. It got the verdict right and
  caught two failing tests behind an exit code of 0, but it left him stuck:
  nothing told him to start Kiro after `init`, a button called "Open export"
  meant nothing to him, and a red verdict gave him no next step. That led to
  the next-step messages, "To get this verified" with a prompt to paste into
  Kiro, and a page that follows the session live.

Plain prompts (vibe coding) were used for the steering files, for renaming the
project, and for small repairs between tasks, where a sentence was enough. Anything that changed behaviour went through a spec
amendment first, so the spec stayed true.

## Review

When the build was working, the Go source and the viewer source were each
reviewed once by Squadron (a panel of reviewer agents on Claude, cross-checked
by a second model). The reviews produced 21 items, among them a local server
that answered any Host header, a sanitiser that missed several forms of
secret, export files written world-readable, and a viewer that crashed on a
damaged export. Kiro was given the list with the instruction to check each
item against the code before fixing it; it fixed all 21, each as a spec task
with a test. The reviewers wrote no code.

On the last evening Squadron reviewed everything added since: the tour, the
live page and the next-step prompt (Go, viewer, and the README with the
scripts). It found one must-fix, a late live refresh that could overwrite the
session the person had just chosen, and seventeen smaller items. Kiro fixed
them the same way, each as a task with a test.

## Custom agent and agent hooks

`.kiro/agents/telltale-builder.json` is the agent every task ran under. Its
prompt is two sentences: build one task, test first, and a task is not done
until `go test ./...` passes after the last edit. It carries two hooks:

- `PostToolUse` on writes: `gofmt -l`, exiting 1 with the list of unformatted
  files, so Kiro heard about formatting in the same turn;
- `Stop`: `go vet` and `go test ./...`, exiting non-zero with the output when
  they fail, so Kiro was sent back when it tried to finish on a red build.

That Stop hook is the same mechanism Tell-Tale's stop guard uses. We built the
agent's hook first, saw it work, and turned it into the product.

## Workspace hooks: Tell-Tale recording its own build

`.kiro/hooks/telltale.json` is the file `telltale init` writes. Once the
recorder worked, it was switched on here, so the later Kiro sessions that built
Tell-Tale were recorded by Tell-Tale. Its first verdict on its own build was
UNVERIFIED, correctly: one test was left failing on purpose at the end of that
run until the sample files were re-exported. In the next session it caught Kiro
at the door: Kiro tried to finish after a command that changed files and ran
the tests in the wrong order, the guard said so, and Kiro ran the tests again
before stopping. That session's verdict reads "Kiro tried to finish with an
untested change. Tell-Tale spoke up, and Kiro ran the tests: they passed."
Those recordings stay on the machine that made them; the bundled samples come
from the toy project only.

## Property-based tests

The design files list correctness properties, and Kiro implemented them with
`pgregory.net/rapid`: sequence numbers stay unique and gap-free when hooks
arrive at the same moment (`internal/store/seq_prop_test.go`); an export
survives a round trip through JSON unchanged, and sanitising never leaves the
home directory or the project path in the output
(`internal/export/export_prop_test.go`); no hook event is ever paired twice,
and a `PostToolUse` is never paired with a `PreToolUse` that came after it
(`internal/norm/pair_prop_test.go`); a session is UNVERIFIED exactly when it
has an error finding (`internal/rules/rules_prop_test.go`).

## What we would tell another team

1. Capture the real inputs before writing the spec, and put what you measured
   in steering.
2. One task, one run, one commit, with the tests run by a Stop hook and not by
   good intentions.
3. Run the real thing early. Every amendment that mattered came from a real
   session, none from reading the code.

## Limits of this account

Kiro features not used: MCP servers and Kiro Powers. The viewer was checked by
hand in Chrome on macOS; nothing was tested on Windows.
