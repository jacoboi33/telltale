# Design Document

## Overview

Only files at the repository root, in `.github/workflows/` and one Go test are added. No existing code changes.

## Files

| File | Purpose |
|---|---|
| `README.md` | Documentation, written after the binary was built and run in this workspace. |
| `LICENSE` | MIT. |
| `.github/workflows/ci.yml` | Checks on push and pull request. |
| `.github/workflows/pages.yml` | Publishes `telltale site` output to GitHub Pages. |
| `cmd/telltale/release_test.go` | The README test, and checks of the workflow and licence files. |

## The README test

`readmeProblems(readme, subcommands, ruleIDs)` is a pure function that returns one message per problem. The test feeds it the real README, the subcommands found in `cmd/telltale/main.go` and the rule ids found in `internal/rules/*.go`.

- Subcommands: the README text is searched with `(?m)(?:^|[` + "`" + `$] ?)telltale ([a-z][a-z-]*)`. The binary's subcommands are the `case "name":` labels of `run` in `main.go` plus `version`, which is handled before the switch. Reading the source avoids running `record` or `open` in a test.
- Rule ids: the README is searched with `\b[A-Z]+(?:_[A-Z]+)+\b`. Each match must be a `RuleID: "..."` literal in a non-test file of `internal/rules`, one of the three verdict labels, or `DEMO_URL`.
- Images and links are not checked.
- The function has its own tests with a bad subcommand, a bad rule id and a clean text, so the check cannot silently match nothing.

## Workflows

`ci.yml` has one job on `ubuntu-latest` using `actions/checkout@v4`, `actions/setup-go@v5` with `go-version-file: go.mod`, and `actions/setup-node@v4` with Node 22. The test checks that every `uses:` line is pinned to `@v<number>`.

`pages.yml` has a `build` job (checkout, setup-go, `go build`, `telltale site --out _site`, `actions/upload-pages-artifact@v3`) and a `deploy` job (`actions/deploy-pages@v4`, environment `github-pages`).

## Amendments (2026-12-03, fix round)

### 4. The stop guard paragraph (task 4)

The README used the bundled sample "Said done, never tested" as the example of an agent declining. That sample was recorded with `telltale init --no-guard`, so the guard never spoke in it. The paragraph now tells what happened in a run that is not bundled (the user had said not to run anything; Tell-Tale spoke; Kiro answered that a hook had asked for tests but it would follow the user's instruction; the session ended UNVERIFIED), and says the sample was recorded with the guard off. The sample list says the same. `TestReadmeSaysTheUntestedSampleHadNoGuard` checks both.

### 5. The toolchain sentence (task 5)

The Install section says: with an older Go (1.21 or later, the first version that switches toolchains), the `go` command downloads the toolchain named in `go.mod` by itself. It holds while `GOTOOLCHAIN` is `auto` (the default) and `go.mod` has a `go` or `toolchain` line. Here `go env GOTOOLCHAIN` printed `auto` and `go.mod` says `go 1.27.1`. `TestReadmeInstallSaysTheToolchainDownloads` fails if `go.mod` loses the line.

## Amendments (2026-12-03, review round)

### 6. Go test coverage (task 6)

Measured on 2026-12-03 with `CGO_ENABLED=0 go test -count=1 -coverprofile=/tmp/cover.out ./...` (statement coverage; the profile is in `/tmp` and not committed):

| Package | Statements covered |
| --- | --- |
| `cmd/telltale` | 84.9% |
| `internal/export` | 96.2% |
| `internal/hook` | 100.0% |
| `internal/norm` | 95.5% |
| `internal/rules` | 95.9% |
| `internal/store` | 87.0% (76.6% before this task) |
| `internal/tree` | 96.9% |
| `internal/viewer` | no statements (static files; the JavaScript is measured in viewer-design task 44) |

`go tool cover -func=/tmp/cover.out | tail -1` prints `total: (statements) 92.2%`.

Only `internal/store` was under 85%. Its uncovered lines were error returns. The tests added (`internal/store/failure_test.go`) cover the ones that matter: a write that fails half way leaves no session row and no used sequence number (rollback); a file that is not a database is reported and left byte for byte as it was; a database from before `tree_state` is upgraded with its events kept; a stored time that cannot be read is an error and not a zero time; every method on a closed store returns an error; a bad path (a parent that is a file, a directory where the file belongs) is reported. The lines left are wrapped errors that need the disk to fail mid-query, which a test cannot cause without a fake driver. `cmd/telltale` is under 85% but is not in `internal/`; its lowest functions are `main` and `run` (wiring), `launchBrowser` (starts the real opener) and error returns in `runInit`, `writeFileAtomic` and `runSessions`.

## Amendments (2026-12-03, CI fix)

### 8. Viewer tests on Node 22 (task 8)

CI failed at the "viewer tests" step. `node --test internal/viewer/` searches the directory on Node 20 but Node 22 treats it as a module path and stops with "Cannot find module .../internal/viewer". The command `node --test internal/viewer/test/*.test.mjs`, with the shell expanding the pattern, passed on Node 20.11, 22.23, 24.18 and 25.8, each with 614 tests. The directory form reported 618 on Node 20 only because four helper files (`cssrules.mjs`, `fixtures.mjs`, `rng.mjs`, `steps.reference.mjs`) were each counted as a passing test.

The Makefile target `test-viewer` runs the file-list form, and `ci.yml` and the README call `make test-viewer`. The README's Development section says it needs Node 20 or newer. Requirement 3.1 and the tasks.md header name `make test-viewer`. Older spec text that records what was run at the time keeps the directory form. `TestViewerTestsRunThroughMake` fails if the README has the directory form again.

## Amendments (2026-12-03, second review)

### 9. `product.md` and the binary agree on the commands (task 9)

`product.md` is the steering file every agent reads first, and its "Commands" list still held the first plan: four commands and `mcp`, "serve verdict and timeline over stdio (stretch goal)". The binary never had `mcp`. It now has nine commands, and the README documents them (the second review noticed the two disagreed). The list in `product.md` is now the binary's: `record`, `stop-guard`, `verdict`, `export`, `init`, `sessions`, `open`, `site`, `version`, each with one line that matches what the command does.

`cmd/telltale/productcmds_test.go` keeps it so, in both directions: a `telltale <name>` line in the "## Commands" section that the binary does not have fails, and so does a binary command the list leaves out. The binary's commands come from `main.go` (`binarySubcommands`, as the README test reads them), so adding a command to `run` without listing it in `product.md` fails the test. The rest of `product.md` is held to the README's rule too: every `telltale <name>` and every rule id in it must exist.

Not changed: `.kiro/steering/structure.md` still says the CLI has "init, mcp subcommands" in its layout comment. It was outside what the review raised; the same test helper can check it when someone decides to change that steering file.

TEST-1 of the same review needed no change; its note is in tasks.md.
