package norm

import (
	"reflect"
	"testing"
)

func TestChecks(t *testing.T) {
	tests := []struct {
		command string
		want    []Check
	}{
		{"go test ./... 2>&1 | tail -5", []Check{{Tool: "go test", Test: true, Targets: []string{""}}}},
		{"go test ./internal/rules/... -run TestX", []Check{{Tool: "go test", Test: true, Targets: []string{"internal/rules"}, Narrow: "-run=TestX"}}},
		{"go vet ./...", []Check{{Tool: "go vet", Targets: []string{""}}}},
		{"go build", []Check{{Tool: "go build"}}},
		{"gofmt -l .", []Check{{Tool: "gofmt -l", Targets: []string{""}, Lists: true}}},
		{"gofmt -w .", nil},
		{"node --test test/steps.test.mjs", []Check{{Tool: "node --test", Test: true, Targets: []string{"test/steps.test.mjs"}}}},
		{"cd x && npm run build && npm run lint", []Check{{Tool: "npm run build", Targets: []string{"x"}}, {Tool: "npm run lint", Targets: []string{"x"}}}},
		{"CI=1 npx tsc --noEmit -p tsconfig.json", []Check{{Tool: "tsc"}}},
		{"python3 -m pytest tests/ -k slow -x", []Check{{Tool: "pytest", Test: true, Targets: []string{"tests"}, Narrow: "-k=slow"}}},
		{"cargo clippy --all-targets", []Check{{Tool: "cargo clippy"}}},
		{"./gradlew build", []Check{{Tool: "gradle build"}}},
		{"make test VERBOSE=1", []Check{{Tool: "make test", Test: true}}},
		{`echo "go test:"; grep -rn "go vet" . | head`, nil},
		{"sed -i '' s/a/b/ f.go; ls | grep go", nil},
		{"python3 - <<'EOF'\nimport os\nos.system('go test ./...')\nEOF", nil},
	}
	for _, tc := range tests {
		got := Checks(tc.command)
		for i := range got {
			got[i].text = ""
		}
		for i := range tc.want {
			if len(tc.want[i].Targets) == 0 {
				tc.want[i].Targets = nil
			}
		}
		if len(got) == 0 {
			got = nil
		}
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("Checks(%q)\n got %+v\nwant %+v", tc.command, got, tc.want)
		}
	}
}

func check(cmd string) Check {
	c := Checks(cmd)
	if len(c) != 1 {
		panic("want one check in " + cmd)
	}
	return c[0]
}

func TestCheckAnswers(t *testing.T) {
	tests := []struct {
		answer, failed string
		want           bool
	}{
		{"go vet ./...", "go vet ./...", true},
		{"go vet", "go vet ./...", true},
		{"go vet ./...", "go vet ./internal/rules", true},
		{"go vet ./internal/rules", "go vet ./...", false},
		{"go test ./internal/rules/...", "go test ./internal/rules", true},
		{"go test ./a", "go test ./b", false},
		{"go test ./internal", "go test ./internal/rules", true},
		{"go test ./internal/rule", "go test ./internal/rules", false},
		{"go test ./...", "go vet ./...", false},
		{"node --test test/", "node --test test/steps.test.mjs", true},
		{"node --test internal/viewer/", "node --test test/steps.test.mjs", false},
		{"pytest tests", "pytest tests/test_a.py::test_x", true},
		{"pytest tests/test_a.py", "pytest tests", false},
		{"go test -run TestX ./...", "go test ./...", false},
		{"go test ./...", "go test -run TestX ./...", true},
		{"go test -run TestX ./...", "go test -run TestX ./...", true},
		{"go test -count=1 -v ./...", "go test ./...", true},
		{"npm run build", "npm run lint", false},
	}
	for _, tc := range tests {
		if got := check(tc.answer).Answers(check(tc.failed)); got != tc.want {
			t.Errorf("%q answers %q = %v, want %v", tc.answer, tc.failed, got, tc.want)
		}
	}
}

func TestChecksInResolveTheDirectory(t *testing.T) {
	tests := []struct {
		command string
		want    []string
	}{
		{"cd /p/internal/viewer && node --test .", []string{"internal/viewer"}},
		{"node --test internal/viewer/", []string{"internal/viewer"}},
		{"cd internal/viewer && node --test test/a.mjs", []string{"internal/viewer/test/a.mjs"}},
		{"cd /p && go test ./...", []string{""}},
		{"cd /p; cd internal/rules; go vet", []string{"internal/rules"}},
		{"cd /elsewhere && go test ./...", []string{"/elsewhere"}},
		{"cd /p/a && go test /p/b/...", []string{"b"}},
		{"cd $HOME && go test ./...", []string{"?$HOME"}},
	}
	for _, tc := range tests {
		c := ChecksIn(tc.command, "/p")
		if len(c) != 1 || !reflect.DeepEqual(c[0].Targets, tc.want) {
			t.Errorf("ChecksIn(%q) = %+v, want targets %q", tc.command, c, tc.want)
		}
	}
	if !check("node --test internal/viewer/").Answers(ChecksIn("cd /p/internal/viewer && node --test .", "/p")[0]) {
		t.Error("the same directory, written two ways, is the same target")
	}
	if !ChecksIn("cd /p && go test ./...", "/p")[0].Answers(ChecksIn("cd /p/internal/viewer && go test ./...", "/p")[0]) {
		t.Error("the whole project answers a subdirectory")
	}
}
