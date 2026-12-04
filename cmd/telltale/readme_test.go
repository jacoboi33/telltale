package main

import (
	"strings"
	"testing"
)

func usingSection(t *testing.T) string {
	t.Helper()
	readme := readRepoFile(t, "README.md")
	start := strings.Index(readme, "\n## Use it\n")
	end := strings.Index(readme, "\n## What the verdict means\n")
	if start < 0 || end < start {
		t.Fatal(`README has no "Use it" section before "What the verdict means"`)
	}
	return readme[start:end]
}

// A first-time user must meet the steps in the order the product works: init, a Kiro session, then verdict and open.
func TestReadmeUseItIsInTheOrderTheProductWorks(t *testing.T) {
	sec := usingSection(t)
	var last int
	for _, want := range []string{"$ telltale init", "kiro-cli chat", "$ telltale verdict", "$ telltale open"} {
		i := strings.Index(sec, want)
		if i < 0 {
			t.Fatalf("Use it lacks %q", want)
		}
		if i < last {
			t.Errorf("%q comes before the step it depends on", want)
		}
		last = i
	}
	if n := strings.Count(sec, "cannot import earlier sessions"); n != 1 {
		t.Errorf("Use it says that earlier sessions cannot be imported %d times, want once", n)
	}
	if !strings.Contains(sec, "records from") {
		t.Error("Use it does not say that recording starts at init")
	}
}

// The sample output is what the binary prints: init's lines are the ones in init.go.
func TestReadmeShowsTheRealInitOutput(t *testing.T) {
	sec := usingSection(t)
	real := "wrote .kiro/hooks/telltale.json and updated .gitignore\n" +
		"Tell-Tale records Kiro sessions in this folder from now on. It cannot read sessions from before.\n" + wantNextSteps
	if !strings.Contains(sec, real) {
		t.Errorf("Use it does not show init's real output:\n%s", real)
	}
	if strings.Contains(sec, "view a session with") {
		t.Error("Use it shows the old init output")
	}
}

func TestReadmeNeverCallsTheFileAnExport(t *testing.T) {
	readme := readRepoFile(t, "README.md")
	for _, bad := range []string{"Open export", "an export", "this export", "the export counts", "export files"} {
		if strings.Contains(readme, bad) {
			t.Errorf("README says %q", bad)
		}
	}
	if !strings.Contains(readme, "Open a session file") {
		t.Error("README does not name the Open a session file button")
	}
}

// `telltale open` follows the session and an UNVERIFIED verdict shows a prompt for Kiro. The README says
// both, in the step that introduces `open`.
func TestReadmeSaysOpenIsLiveAndShowsAPrompt(t *testing.T) {
	sec := usingSection(t)
	i := strings.Index(sec, "**4. Look at the session.**")
	if i < 0 {
		t.Fatal(`Use it has no step "4. Look at the session."`)
	}
	step := sec[i:]
	if j := strings.Index(step, "More commands:"); j > 0 {
		step = step[:j]
	}
	for _, want := range []string{
		"beside Kiro",
		"follows the session as Kiro records it",
		"UNVERIFIED",
		"prompt to paste into Kiro",
		"never runs anything itself",
		"Nothing recorded yet",
	} {
		if !strings.Contains(step, want) {
			t.Errorf("step 4 lacks %q", want)
		}
	}
	if strings.Contains(sec, "then run this command again") {
		t.Error("the README still tells the reader to run `open` again after starting Kiro")
	}
}
