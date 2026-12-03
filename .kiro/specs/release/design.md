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
