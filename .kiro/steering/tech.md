---
inclusion: always
---

# Necropsy — technology

## Go version

Go 1.27.1 (`go version go1.27.1 darwin/arm64`, verified in this workspace).
Target `go 1.27` in `go.mod`.

## SQLite driver

Use `modernc.org/sqlite`. It is a pure-Go transpilation of SQLite — no cgo,
no CGO_ENABLED=1 required, `go install` works out of the box. The driver name
for `sql.Open` is `"sqlite"`. Avoid `mattn/go-sqlite3` (cgo) and
`ncruces/go-sqlite3` (WASM, higher memory overhead per connection).

## Standard library first

Reach for the standard library before adding a dependency. Add a module only
when the standard library is genuinely inadequate for the task (the SQLite
driver is the established exception). Every new dependency needs a reason
stated in a comment or commit message.

## No cgo

`CGO_ENABLED=0` must be sufficient to build the binary. No C bindings, no
system-library linking beyond what the Go runtime requires.

## Viewer

The autopsy viewer is plain HTML, CSS and JavaScript — no framework, no build
step, no npm. Static files are embedded in the binary with `//go:embed` and
also publishable as-is from the `internal/viewer/` directory.

## Running tests

```
go test ./...
```

Run from the workspace root. Tests must pass with `CGO_ENABLED=0`. Do not use
build tags to skip tests in CI; fix them instead.

## Formatting

All Go files must be `gofmt`-clean. Run `gofmt -l .` before committing; a
non-empty output means unformatted files exist.
