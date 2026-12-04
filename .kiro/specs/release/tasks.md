# Implementation Plan: Release

Each task is test first and is done when `go test ./...` passes after the last edit. The release work also runs gofmt, `go vet ./...`, `make test-viewer` and `bash scripts/smoke.sh`.

Order: the viewer-design tasks 31 to 33 (links into the viewer) come first, because the README links use them. Then tasks 1 to 3.

- [x] 1. README test
  - Write `cmd/telltale/release_test.go` first: tests of `readmeProblems` with a bad subcommand, a bad rule id and a clean text; the test of the real `README.md`.
  - Then write `readmeProblems` and the source readers in the same file, and a first `README.md` with the title and pitch only, so the real-README test passes. Task 3 writes the rest.
  - _Requirements: 5.1, 5.2, 5.3_

- [x] 2. Licence and workflows
  - Test first, in the same file: `LICENSE` has the MIT text and the copyright line; both workflows exist, every `uses:` is pinned to a major version, `ci.yml` has the five checks and Node 22, `pages.yml` has the permissions, the `pages` concurrency group and `telltale site --out _site`.
  - Then write `LICENSE`, `.github/workflows/ci.yml` and `.github/workflows/pages.yml`.
  - _Requirements: 2.1, 3.1, 3.2, 4.1, 4.2_

- [x] 3. README
  - Build the binary. Run `init`, `verdict`, `sessions`, `site` and `version` in a scratch project and copy real output. Read the rule list from `internal/rules` and the test patterns from `internal/norm`.
  - Write `README.md`. The README test from task 1 must pass.
  - _Requirements: 1.1 to 1.8_

- [x] 4. README: the stop guard paragraph
  - Test first: the last paragraph of the stop guard section says the agent can still decline, tells the unbundled run (told not to run anything, Kiro said a hook had asked for tests but it would follow the user's instruction, UNVERIFIED), and says "Said done, never tested" was recorded with the guard off; the sample list says so too.
  - Then rewrite that paragraph and the sample line. Check `docs/demo-script.md` agrees (it already says the guard was off).
  - **Done when:** `go test ./...` passes.

- [x] 5. README: the toolchain sentence
  - Test first: the line after the `go install` block says an older Go downloads the toolchain named in `go.mod` (`GOTOOLCHAIN=auto`), and `go.mod` has a `go` or `toolchain` line. Checked here before writing: `go env GOTOOLCHAIN` prints `auto` and `go.mod` says `go 1.27.1`.
  - Then add the sentence.
  - **Done when:** `go test ./...` passes.

- [x] 6. Go test coverage, measured (G12)
  - Run `CGO_ENABLED=0 go test -coverprofile=/tmp/cover.out ./... && go tool cover -func=/tmp/cover.out | tail -1`; write the per-package numbers into this design.md. The profile is not committed.
  - Tests first, for every package under `internal/` below 85% (only `internal/store` was, at 76.6%): the error paths that could lose data or leak a path.
  - **Done when:** `go test ./...` passes and every `internal/` package is at 85% or more.

- [x] 7. No real home path in tracked files
  - Test first: `cmd/telltale/homepath_test.go` lists tracked files with `git ls-files` (skips without git) and fails on any `/Users/<name>` or `/home/<name>` where the name is not `somebody` or `a`; unit tests of the matcher.
  - Then replace the real user name in `longsession_test.go`, `export_test.go`, `label_test.go` and the recorder-and-verdict design.md with `somebody`, and the other fake home names in the export tests likewise.
  - **Done when:** `go test ./...` passes.

- [x] 8. Viewer tests on Node 22
  - Test first: `TestCIWorkflow` wants `make test-viewer` in `ci.yml`; `TestViewerTestsRunThroughMake` fails if README.md has `node --test internal/viewer/` followed by a space, newline or backtick, lacks `make test-viewer` or "Node 20 or newer", or the Makefile lacks the target.
  - Then add the Makefile target `test-viewer`, use it in `ci.yml`, and replace the directory form in the README and the release spec.
  - **Done when:** `go test ./...`, `make test-viewer` and `bash scripts/smoke.sh` pass.

## Amendments (2026-12-03, second review)

The second Squadron review (`20261204T022936Z-main.md` and `20261204T024113Z-main.md` in the Swarm audit folder) raised two items for this spec. Each task is test first, is done when `go test ./...` passes after its last edit (and the release checks `gofmt -l .`, `go vet ./...`, `make test-viewer` and `bash scripts/smoke.sh` pass), and is one commit with a message that starts "kiro: release task N:".

- TEST-1 (Makefile line 9), checked, nothing to change. The review asked for proof that the Node 22 fix works: the old command failing and the new one passing. The owner checked it by hand on 2026-12-03. `node --test internal/viewer/` fails on Node 22.23.5 with "Cannot find module", and `make test-viewer` passes on Node 20, 22, 24 and 25. That is the measurement recorded in design.md under task 8. It was not run again for this amendment; the machine used for these tasks has Node 20.11.1, where `make test-viewer` passes (927 tests) and so does the directory form. `TestViewerTestsRunThroughMake` already fails if the README goes back to the directory form. The audit file was written before this note existed.

- [x] 9. `product.md` lists the commands the binary has (docs, S1 of the second audit)
  - Checked first: `.kiro/steering/product.md` listed `record`, `verdict`, `export`, `init` and `mcp`. The binary has no `mcp` (`main.go` has `record`, `stop-guard`, `verdict`, `export`, `init`, `sessions`, `site`, `open` and `version`), and the README documents all but `mcp`. The review called it README drift; the README was right and the steering file was out of date.
  - Tests first (`cmd/telltale/productcmds_test.go`): `steeringCommandProblems` reports a command the file names and the binary does not have, a command the binary has that the list leaves out, a command listed twice and a missing "## Commands" section, and is quiet for a list that is the binary's; the real `product.md` has no problem, by that test and by `readmeProblems` (every `telltale <name>` and every rule id it writes is real). The binary's commands are read from `main.go`, as for the README test.
  - Then rewrite the list in `product.md`: the five that were right, `stop-guard`, `sessions`, `open`, `site` and `version`, and no `mcp`. `export` now says what the flag does: `--sanitize` replaces paths and redacts secrets (the list said every export was sanitized).
  - **Done when:** `go test ./...` passes.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3"] },
    { "id": 2, "tasks": ["4"], "description": "Fix round: README guard paragraph" },
    { "id": 3, "tasks": ["5"], "description": "Fix round: toolchain sentence" },
    { "id": 4, "tasks": ["6"], "description": "Review round: Go coverage" },
    { "id": 5, "tasks": ["7"], "description": "Release round: home paths" },
    { "id": 6, "tasks": ["8"], "description": "CI fix: viewer tests on Node 22" },
    { "id": 7, "tasks": ["9"], "description": "Second review: product.md lists the binary's commands" }
  ]
}
```
