# Requirements Document

## Introduction

This spec packages Tell-Tale for release: a README, a licence, two GitHub workflows and a test that keeps the README honest. It adds no behaviour to the binary or the viewer. Links into the viewer (`?sample=`, `#step=`, `?motion=off`) are specified in the viewer-design spec (Requirement 18), because they change the viewer.

## Requirements

### Requirement 1: README

**User story:** As a developer with two minutes, I want to learn what Tell-Tale does, how to try it and what it cannot do.

#### Acceptance Criteria

1. THE README SHALL be at the repository root and have these sections in this order: title and pitch, "Try it without installing", "Install", "Use it", "What the verdict means", "The stop guard", "How it works", "Privacy", "Limits", "Development", "Built with Kiro", "Licence".
2. THE README SHALL use plain words and short sentences, and SHALL contain no marketing adjectives and no emoji.
3. EVERY command, flag, rule id, message, number and output in the README SHALL have been checked against the code or by running the binary built from this repository.
4. THE README SHALL NOT describe anything that is not built.
5. THE README SHALL keep the literal placeholder `DEMO_URL` where the live demo address goes until release; at release (2026-12-03) it was replaced with `https://jacoboi33.github.io/telltale/`.
6. THE README SHALL name Go 1.27.1 as the minimum, the value in `go.mod`.
7. THE README SHALL list every rule id defined in `internal/rules` with its severity and a plain-words sentence, and SHALL say that a note never changes the verdict.
8. THE README SHALL state its limits: Kiro CLI 3.8.1 (V3 hooks) on macOS only, no timestamps or ids in hook payloads, edit-tool edits only outside a git work tree, the test commands that are recognised, that a passing run does not prove coverage, and that Windows is untested.

### Requirement 2: Licence

1. THE repository SHALL have a `LICENSE` file with the standard MIT text and the line "Copyright (c) 2026 Tell-Tale contributors".

### Requirement 3: CI

1. ON push and pull request, THE workflow `.github/workflows/ci.yml` SHALL set up Go from `go.mod` and Node 22, and run the gofmt check, `go vet ./...`, `go test ./...`, `node --test internal/viewer/` and `bash scripts/smoke.sh`.
2. EVERY action in a workflow SHALL be pinned to a major version.

### Requirement 4: Pages demo

1. ON push to `main` and on manual dispatch, THE workflow `.github/workflows/pages.yml` SHALL build the binary, run `telltale site --out _site`, upload `_site` with `actions/upload-pages-artifact` and deploy with `actions/deploy-pages`, with permissions `pages: write` and `id-token: write` and the concurrency group `pages`.
2. THE demo SHALL be the embedded viewer with its bundled samples and nothing else.

### Requirement 5: README test

1. WHEN `go test ./...` runs, A test SHALL fail if the README names a `telltale <subcommand>` that the binary does not have.
2. WHEN `go test ./...` runs, THE same test SHALL fail if the README names an upper-case rule id that `internal/rules` does not define. Verdict labels and `DEMO_URL` are allowed.
3. THE test SHALL NOT check that images or linked documents exist.
