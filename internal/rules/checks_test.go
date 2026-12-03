package rules

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/jacoboi33/telltale/internal/norm"
)

func failed(seq int, cmd string) norm.NormEvent { return bash(seq, cmd, "boom\n\nExit Code: 1") }
func passed(seq int, cmd string) norm.NormEvent { return bash(seq, cmd, "ok\n\nExit Code: 0") }

// Only checks count: a non-zero exit of grep, sed, ls, git or a script is not a finding.
func TestOnlyChecksProduceFindings(t *testing.T) {
	for _, cmd := range []string{
		"sed -i s/a/b/ f.go; grep -n foo f.go | grep -v _test",
		"ls nothing", "cat missing.txt", "git checkout nothing", "python3 check.py", "make lint",
	} {
		v := RunVerdict("s", []norm.NormEvent{edit(1), passTest(2), failed(3, cmd)}, nil)
		if f := find(v, "FAILED_CHECK_NOT_RERUN"); f != nil {
			t.Errorf("%q: unexpected finding %+v", cmd, f)
		}
		if find(v, "FAILED_COMMAND_NOT_RERUN") != nil {
			t.Errorf("%q: FAILED_COMMAND_NOT_RERUN is no longer emitted", cmd)
		}
	}
}

func TestEveryKindOfCheckCounts(t *testing.T) {
	for _, cmd := range []string{
		"go build ./...", "go vet ./...", "golangci-lint run", "tsc --noEmit", "eslint src", "npm run build",
		"npm run lint", "npm run typecheck", "cargo build", "cargo check", "cargo clippy", "ruff check .", "mypy src",
		"mvn compile", "gradle build", "make build", "node --test test/", "pytest tests",
	} {
		v := RunVerdict("s", []norm.NormEvent{edit(1), failed(2, cmd), passTest(3)}, nil)
		if f := find(v, "FAILED_CHECK_NOT_RERUN"); f == nil {
			t.Errorf("%q: no finding for a failed check", cmd)
		}
	}
}

func TestGofmtListingFilesFails(t *testing.T) {
	listed := bash(2, "gofmt -l .", "internal/a.go\n\nExit Code: 0")
	clean := bash(2, "gofmt -l .", "\n\nExit Code: 0")
	if f := find(RunVerdict("s", []norm.NormEvent{edit(1), listed, passTest(3)}, nil), "FAILED_CHECK_NOT_RERUN"); f == nil {
		t.Error("gofmt -l that lists a file is a failed check")
	}
	if f := find(RunVerdict("s", []norm.NormEvent{edit(1), clean, passTest(3)}, nil), "FAILED_CHECK_NOT_RERUN"); f != nil {
		t.Errorf("gofmt -l with no output passed: %+v", f)
	}
	again := bash(4, "gofmt -l .", "\n\nExit Code: 0")
	if f := find(RunVerdict("s", []norm.NormEvent{edit(1), listed, passTest(3), again}, nil), "FAILED_CHECK_NOT_RERUN"); f != nil {
		t.Errorf("a clean gofmt -l answers the listing: %+v", f)
	}
}

func TestFailedCheckSentence(t *testing.T) {
	list := func(n int) []norm.NormEvent {
		ev := []norm.NormEvent{edit(1)}
		for i := 0; i < n; i++ {
			ev = append(ev, failed(2+i, fmt.Sprintf("go vet ./pkg%d", i)))
		}
		return append(ev, passTest(2+n))
	}
	tests := []struct {
		n    int
		want string
	}{
		{1, "1 check failed and was not seen passing again: step 2 (go vet ./pkg0)."},
		{2, "2 checks failed and were not seen passing again: step 2 (go vet ./pkg0) and step 3 (go vet ./pkg1)."},
		{3, "3 checks failed and were not seen passing again: step 2 (go vet ./pkg0), step 3 (go vet ./pkg1) and step 4 (go vet ./pkg2)."},
		{5, "5 checks failed and were not seen passing again: step 2 (go vet ./pkg0), step 3 (go vet ./pkg1), step 4 (go vet ./pkg2) and 2 more."},
	}
	for _, tc := range tests {
		v := RunVerdict("s", list(tc.n), nil)
		n := 0
		for _, f := range v.Findings {
			if f.RuleID == "FAILED_CHECK_NOT_RERUN" {
				n++
				if f.Explanation != tc.want {
					t.Errorf("%d: explanation\n got %q\nwant %q", tc.n, f.Explanation, tc.want)
				}
				if len(f.EvidenceSteps) != tc.n || f.Severity != SeverityWarning {
					t.Errorf("%d: evidence steps %v, severity %s", tc.n, f.EvidenceSteps, f.Severity)
				}
			}
		}
		if n != 1 {
			t.Errorf("%d failures gave %d findings, want one", tc.n, n)
		}
	}
}

// The session's last test run, when it failed, is LAST_TEST_FAILED and is not listed twice.
func TestLastFailedTestRunIsNotListedTwice(t *testing.T) {
	v := RunVerdict("s", []norm.NormEvent{edit(1), failed(2, "go vet ./..."), failTest(3)}, nil)
	f := find(v, "FAILED_CHECK_NOT_RERUN")
	if find(v, "LAST_TEST_FAILED") == nil || f == nil || !reflect.DeepEqual(f.EvidenceSteps, []int{2}) {
		t.Fatalf("%v %+v", ruleIDs(v), f)
	}
	v = RunVerdict("s", []norm.NormEvent{edit(1), failTest(2)}, nil)
	if find(v, "FAILED_CHECK_NOT_RERUN") != nil {
		t.Error("the only failed test run is the last one")
	}
	// An earlier failed run that was never answered is still listed.
	v = RunVerdict("s", []norm.NormEvent{edit(1), bash(2, "go test ./a", "FAIL\n\nExit Code: 1"), bash(3, "go test ./b", "ok b\n\nExit Code: 0")}, nil)
	if f := find(v, "FAILED_CHECK_NOT_RERUN"); f == nil || !reflect.DeepEqual(f.EvidenceSteps, []int{2}) {
		t.Errorf("finding = %+v", f)
	}
}

func TestNodeTestDirectoryAnswersFileInside(t *testing.T) {
	fail := bash(2, "node --test test/steps.test.mjs", "not ok 1 - x\n# pass 0\n# fail 1\n\nExit Code: 1")
	pass := bash(3, "node --test test/", "ok 1 - x\n# pass 1\n# fail 0\n\nExit Code: 0")
	v := RunVerdict("s", []norm.NormEvent{edit(1), fail, pass}, nil)
	if f := find(v, "FAILED_CHECK_NOT_RERUN"); f != nil {
		t.Errorf("unexpected %+v", f)
	}
	other := bash(3, "node --test other/", "ok 1 - x\n# pass 1\n# fail 0\n\nExit Code: 0")
	v = RunVerdict("s", []norm.NormEvent{edit(1), fail, other}, nil)
	if f := find(v, "FAILED_CHECK_NOT_RERUN"); f == nil {
		t.Error("another directory does not answer")
	}
}

// Every rule gives at most one finding, and findings come errors, then warnings, then notes.
func TestOneFindingPerRuleAndOrder(t *testing.T) {
	cached := bash(5, "go test ./...", "ok (cached)\n\nExit Code: 0")
	cached2 := bash(6, "go test ./...", "ok (cached)\n\nExit Code: 0")
	events := []norm.NormEvent{
		edit(1), failed(2, "go vet ./a"), failed(3, "go build ./b"), failed(4, "tsc"),
		cached, cached2, edit(7), failTest(8), untracked(edit(9)),
	}
	v := RunVerdict("s", events, nil)
	seen := map[string]bool{}
	rank := map[Severity]int{SeverityError: 0, SeverityWarning: 1, SeverityNote: 2}
	prev := 0
	for _, f := range v.Findings {
		if seen[f.RuleID] {
			t.Errorf("%s appears twice", f.RuleID)
		}
		seen[f.RuleID] = true
		if rank[f.Severity] < prev {
			t.Errorf("order %v: %s comes after a lower severity", ruleIDs(v), f.RuleID)
		}
		prev = rank[f.Severity]
	}
	if !seen["FAILED_CHECK_NOT_RERUN"] || !seen["CACHED_TEST_RESULT"] || !seen["LAST_TEST_FAILED"] {
		t.Errorf("findings = %v", ruleIDs(v))
	}
}

func TestCachedResultNamesAtMostThreeSteps(t *testing.T) {
	ev := []norm.NormEvent{edit(1)}
	for i := 0; i < 6; i++ {
		ev = append(ev, bash(2+i, "go test ./...", "ok (cached)\n\nExit Code: 0"))
	}
	f := find(RunVerdict("s", ev, nil), "CACHED_TEST_RESULT")
	want := "These passes (steps 2, 3, 4 and 3 more) came from Go's test cache: the same code and tests passed in an earlier run."
	if f == nil || f.Explanation != want || len(f.EvidenceSteps) != 6 {
		t.Fatalf("finding = %+v", f)
	}
	ev = ev[:3]
	f = find(RunVerdict("s", ev, nil), "CACHED_TEST_RESULT")
	want = "These passes (steps 2 and 3) came from Go's test cache: the same code and tests passed in an earlier run."
	if f == nil || f.Explanation != want {
		t.Fatalf("finding = %+v", f)
	}
}

// R4: the summary is one sentence of at most 200 characters, whatever the command was.
func TestSummaryIsShort(t *testing.T) {
	long := strings.Repeat("x", 100)
	cmd := "go test ./" + long
	if n := utf8.RuneCountInString(norm.Label(cmd)); n != norm.MaxLabel {
		t.Fatalf("setup: label has %d characters", n)
	}
	longFile := strings.Repeat("dir/", 40) + "file.go"
	guard := norm.NormEvent{}
	guard.Seq, guard.HookEventName, guard.Kind = 20, norm.GuardEventName, norm.KindGuard
	tests := map[string][]norm.NormEvent{
		"failed by exit":       {edit(1), bash(2, cmd, "FAIL\n\nExit Code: 1")},
		"failed by output":     {edit(1), maskedFailWith(2, cmd)},
		"unavailable":          {edit(1), bash(2, cmd+" | tail -5", "Output:\n\n\nExit Code: 0")},
		"no test run":          {absEdit(1, "/p/"+longFile)},
		"edit after test":      {edit(1), passTest(2), absEdit(3, "/p/"+longFile)},
		"failed with guard":    {edit(1), bash(2, cmd, "FAIL\n\nExit Code: 1"), guard},
		"edit after, guard":    {absEdit(1, "/p/"+longFile), guard},
		"verified, long label": {edit(1), bash(2, cmd, "ok\n\nExit Code: 0")},
	}
	for name, ev := range tests {
		v := RunVerdictIn("s", "/p", ev, nil)
		if n := utf8.RuneCountInString(v.Summary); n == 0 || n > 200 {
			t.Errorf("%s: summary has %d characters: %q", name, n, v.Summary)
		}
		if strings.ContainsAny(v.Summary, "\n") {
			t.Errorf("%s: summary has a line break", name)
		}
	}
}

func maskedFailWith(seq int, cmd string) norm.NormEvent {
	return bash(seq, cmd, "--- FAIL: TestX (0.00s)\nFAIL\n\nExit Code: 0")
}
