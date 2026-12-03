build:
	CGO_ENABLED=0 go build -o bin/telltale ./cmd/telltale

test:
	@test -z "$$(gofmt -l .)" || { echo "gofmt: unformatted files:"; gofmt -l .; exit 1; }
	go vet ./...
	CGO_ENABLED=0 go test ./...

test-viewer:
	node --test internal/viewer/test/*.test.mjs

install:
	go install ./cmd/telltale
