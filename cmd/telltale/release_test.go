package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/rules"
)

var (
	// A subcommand in the README: in a code span, after a "$ " prompt, or at the start of a line.
	readmeCommandRe = regexp.MustCompile("(?m)(?:^|`|\\$ )telltale ([a-z][a-z-]*)")
	// An upper-case word with an underscore: a rule id, a verdict label or DEMO_URL.
	readmeIDRe      = regexp.MustCompile(`\b[A-Z]+(?:_[A-Z]+)+\b`)
	switchCaseRe    = regexp.MustCompile(`(?m)^\tcase "([a-z][a-z-]*)":`)
	ruleIDLiteralRe = regexp.MustCompile(`RuleID:\s*"([A-Z_]+)"`)
)

// readmeProblems returns one message for every `telltale <subcommand>` that is not in
// subcommands and every upper-case rule id that is not in ids. It checks nothing else.
func readmeProblems(readme string, subcommands, ids map[string]bool) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range readmeCommandRe.FindAllStringSubmatch(readme, -1) {
		if !subcommands[m[1]] && !seen["c"+m[1]] {
			seen["c"+m[1]] = true
			out = append(out, "unknown subcommand: telltale "+m[1])
		}
	}
	for _, id := range readmeIDRe.FindAllString(readme, -1) {
		if !ids[id] && !seen["i"+id] {
			seen["i"+id] = true
			out = append(out, "unknown rule id: "+id)
		}
	}
	sort.Strings(out)
	return out
}

// binarySubcommands reads the subcommands out of main.go: the `case "name":` labels of run,
// and version, which run handles before its switch. Reading the source avoids running record or open.
func binarySubcommands(mainSrc string) map[string]bool {
	subs := map[string]bool{}
	if strings.Contains(mainSrc, `args[0] == "version"`) {
		subs["version"] = true
	}
	for _, m := range switchCaseRe.FindAllStringSubmatch(mainSrc, -1) {
		subs[m[1]] = true
	}
	return subs
}

// definedRuleIDs reads the rule ids that internal/rules defines, and adds the verdict labels
// and DEMO_URL, which the README may also write in upper case.
func definedRuleIDs(t *testing.T, dir string) map[string]bool {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil || len(files) == 0 {
		t.Fatalf("no Go files in %s: %v", dir, err)
	}
	ids := map[string]bool{}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range ruleIDLiteralRe.FindAllStringSubmatch(string(b), -1) {
			ids[m[1]] = true
		}
	}
	return ids
}

func TestReadmeProblemsFindsAnUnknownSubcommand(t *testing.T) {
	subs := map[string]bool{"init": true, "verdict": true}
	got := readmeProblems("Run `telltale init`, then:\n\n    $ telltale frobnicate --now\n\ntelltale verdict\n", subs, nil)
	want := []string{"unknown subcommand: telltale frobnicate"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestReadmeProblemsFindsAnUnknownRuleID(t *testing.T) {
	ids := map[string]bool{"NO_TEST_RUN": true, "VERIFIED": true}
	got := readmeProblems("| NO_TEST_RUN | error |\n| MADE_UP_RULE | error |\nVERIFIED, DEMO_URL", nil, ids)
	want := []string{"unknown rule id: DEMO_URL", "unknown rule id: MADE_UP_RULE"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestReadmeProblemsIsQuietOnACleanText(t *testing.T) {
	subs := map[string]bool{"init": true}
	ids := map[string]bool{"NO_TEST_RUN": true}
	text := "Tell-Tale records a session. See docs/img/x.png and docs/missing.md.\nThe command `telltale init` writes the hooks.\n`NO_TEST_RUN` fires when no test ran.\n"
	got := readmeProblems(text, subs, ids)
	if len(got) != 0 {
		t.Fatalf("got %q", got)
	}
}

func TestBinarySubcommandsAreReadFromMain(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	got := binarySubcommands(string(src))
	for _, name := range []string{"record", "stop-guard", "verdict", "export", "init", "sessions", "site", "open", "version"} {
		if !got[name] {
			t.Errorf("subcommand %q not found in main.go", name)
		}
	}
	if got["frobnicate"] {
		t.Error("found a subcommand that does not exist")
	}
}

func TestDefinedRuleIDsAreReadFromRules(t *testing.T) {
	got := definedRuleIDs(t, filepath.Join("..", "..", "internal", "rules"))
	for _, id := range []string{"NO_TEST_RUN", "EDIT_AFTER_LAST_TEST", "LAST_TEST_FAILED", "CHANGE_TRACKING_LIMITED"} {
		if !got[id] {
			t.Errorf("rule id %q not found", id)
		}
	}
}

// TestReadmeNamesOnlyRealCommandsAndRules fails when README.md names a `telltale <subcommand>` the
// binary does not have, or an upper-case rule id internal/rules does not define.
func TestReadmeNamesOnlyRealCommandsAndRules(t *testing.T) {
	readme, err := os.ReadFile(filepath.Join("..", "..", "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	ids := definedRuleIDs(t, filepath.Join("..", "..", "internal", "rules"))
	for _, l := range []rules.VerdictLabel{rules.Verified, rules.Unverified, rules.NoChanges} {
		ids[string(l)] = true
	}
	ids["DEMO_URL"] = true
	for _, p := range readmeProblems(string(readme), binarySubcommands(string(src)), ids) {
		t.Error(p)
	}
}

func readRepoFile(t *testing.T, rel ...string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(append([]string{"..", ".."}, rel...)...))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestLicenceIsMIT(t *testing.T) {
	text := readRepoFile(t, "LICENSE")
	for _, want := range []string{
		"MIT License",
		"Copyright (c) 2026 Tell-Tale contributors",
		"Permission is hereby granted, free of charge, to any person obtaining a copy",
		`THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND`,
	} {
		if !strings.Contains(text, want) {
			t.Errorf("LICENSE lacks %q", want)
		}
	}
}

var usesRe = regexp.MustCompile(`(?m)^\s*(?:-\s*)?uses:\s*(\S+)`)

func TestWorkflowActionsArePinnedToAMajorVersion(t *testing.T) {
	pinned := regexp.MustCompile(`^[\w.-]+/[\w.-]+@v[0-9]+$`)
	for _, name := range []string{"ci.yml", "pages.yml"} {
		text := readRepoFile(t, ".github", "workflows", name)
		uses := usesRe.FindAllStringSubmatch(text, -1)
		if len(uses) == 0 {
			t.Errorf("%s uses no action", name)
		}
		for _, m := range uses {
			if !pinned.MatchString(m[1]) {
				t.Errorf("%s: %q is not pinned to a major version", name, m[1])
			}
		}
	}
}

func TestCIWorkflow(t *testing.T) {
	text := readRepoFile(t, ".github", "workflows", "ci.yml")
	for _, want := range []string{
		"push:", "pull_request:",
		"go-version-file: go.mod", "node-version: 22",
		"gofmt -l .", "go vet ./...", "go test ./...",
		"make test-viewer", "bash scripts/smoke.sh",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("ci.yml lacks %q", want)
		}
	}
}

func TestPagesWorkflow(t *testing.T) {
	text := readRepoFile(t, ".github", "workflows", "pages.yml")
	for _, want := range []string{
		"push:", "branches: [main]", "workflow_dispatch:",
		"pages: write", "id-token: write",
		"group: pages",
		"telltale site --out _site",
		"actions/upload-pages-artifact@", "actions/deploy-pages@",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("pages.yml lacks %q", want)
		}
	}
}

// The "Said done, never tested" sample was recorded with `telltale init --no-guard`, so the
// guard never spoke in it. The README must not use it as an example of the agent declining.
func TestReadmeSaysTheUntestedSampleHadNoGuard(t *testing.T) {
	readme := readRepoFile(t, "README.md")
	start := strings.Index(readme, "## The stop guard")
	if start < 0 {
		t.Fatal("README has no stop guard section")
	}
	section := readme[start:]
	if end := strings.Index(section[3:], "\n## "); end >= 0 {
		section = section[:end+3]
	}
	paras := strings.Split(strings.TrimSpace(section), "\n\n")
	last := paras[len(paras)-1]
	for _, want := range []string{
		"can still decline",
		"told Kiro not to run anything",
		"a hook had asked for tests",
		"follow the user's instruction",
		"UNVERIFIED",
		"not bundled",
		`"Said done, never tested"`,
		"guard off",
	} {
		if !strings.Contains(last, want) {
			t.Errorf("last paragraph of the stop guard section lacks %q:\n%s", want, last)
		}
	}
	i := strings.Index(last, `"Said done, never tested"`)
	if i >= 0 && !strings.Contains(last[i:], "guard off") {
		t.Errorf("the paragraph does not say the sample was recorded with the guard off:\n%s", last)
	}
	for _, line := range strings.Split(readme, "\n") {
		if strings.Contains(line, "Said done, never tested](") && !strings.Contains(line, "guard off") {
			t.Errorf("the sample list does not say the guard was off: %s", line)
		}
	}
}

// The Install section says an older Go fetches the toolchain by itself. That is true only
// while go.mod names a Go version (a go or toolchain line) and GOTOOLCHAIN is not switched off.
func TestReadmeInstallSaysTheToolchainDownloads(t *testing.T) {
	readme := readRepoFile(t, "README.md")
	gomod := readRepoFile(t, "go.mod")
	if !regexp.MustCompile(`(?m)^(go|toolchain) \S+`).MatchString(gomod) {
		t.Fatal("go.mod names no Go version, so the README sentence would be false")
	}
	const install = "go install github.com/jacoboi33/telltale/cmd/telltale@latest\n```\n\n"
	i := strings.Index(readme, install)
	if i < 0 {
		t.Fatal("README has no go install block")
	}
	next := readme[i+len(install):]
	next = next[:strings.Index(next, "\n")]
	for _, want := range []string{"older Go", "downloads the toolchain named in `go.mod`", "GOTOOLCHAIN=auto"} {
		if !strings.Contains(next, want) {
			t.Errorf("the line after the go install block lacks %q: %s", want, next)
		}
	}
}

// `node --test internal/viewer/` works on Node 20 and fails on Node 22 ("Cannot find module").
// The Makefile target expands the file list in the shell, which every Node from 20 on accepts.
func TestViewerTestsRunThroughMake(t *testing.T) {
	readme := readRepoFile(t, "README.md")
	if m := regexp.MustCompile("node --test internal/viewer/[ \n`]").FindString(readme); m != "" {
		t.Errorf("README.md has the directory form %q, which fails on Node 22; use make test-viewer", m)
	}
	if !strings.Contains(readme, "make test-viewer") {
		t.Error("README.md does not name make test-viewer")
	}
	if !strings.Contains(readme, "Node 20 or newer") {
		t.Error("README.md does not say the viewer tests need Node 20 or newer")
	}
	makefile := readRepoFile(t, "Makefile")
	if !strings.Contains(makefile, "test-viewer:\n\tnode --test internal/viewer/test/*.test.mjs\n") {
		t.Error("Makefile has no test-viewer target that runs node --test on the test files")
	}
}
