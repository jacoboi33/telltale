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

// product.md is steering that every agent reads first. Its list of commands must be the commands the
// binary has (release spec task 9).

var (
	steeringCommandRe = regexp.MustCompile("(?m)^- `telltale ([a-z][a-z-]*)")
	commandsHeadingRe = regexp.MustCompile(`(?m)^## Commands\n`)
	nextHeadingRe     = regexp.MustCompile(`(?m)^## `)
)

// commandList returns the `telltale <name>` entries of the "## Commands" section of a steering file,
// in order, and false when there is no such section.
func commandList(md string) ([]string, bool) {
	loc := commandsHeadingRe.FindStringIndex(md)
	if loc == nil {
		return nil, false
	}
	section := md[loc[1]:]
	if next := nextHeadingRe.FindStringIndex(section); next != nil {
		section = section[:next[0]]
	}
	var names []string
	for _, m := range steeringCommandRe.FindAllStringSubmatch(section, -1) {
		names = append(names, m[1])
	}
	return names, true
}

// steeringCommandProblems says where a steering file and the binary disagree about commands: a
// command the file names that the binary does not have, a command the binary has that the list
// leaves out, and one named twice.
func steeringCommandProblems(md string, subcommands map[string]bool) []string {
	names, ok := commandList(md)
	if !ok {
		return []string{"no \"## Commands\" section"}
	}
	var out []string
	listed := map[string]bool{}
	for _, n := range names {
		if listed[n] {
			out = append(out, "listed twice: telltale "+n)
		}
		listed[n] = true
		if !subcommands[n] {
			out = append(out, "names a subcommand the binary does not have: telltale "+n)
		}
	}
	for n := range subcommands {
		if !listed[n] {
			out = append(out, "leaves out a subcommand the binary has: telltale "+n)
		}
	}
	sort.Strings(out)
	return out
}

func TestSteeringCommandProblemsFindsACommandTheBinaryDoesNotHave(t *testing.T) {
	subs := map[string]bool{"record": true, "verdict": true}
	md := "# x\n\n## Commands\n\n- `telltale record` — stores.\n- `telltale verdict` — rules.\n- `telltale mcp` — stretch.\n\n## Next\n"
	got := steeringCommandProblems(md, subs)
	if len(got) != 1 || got[0] != "names a subcommand the binary does not have: telltale mcp" {
		t.Fatalf("got %q", got)
	}
}

func TestSteeringCommandProblemsFindsACommandTheListLeavesOut(t *testing.T) {
	subs := map[string]bool{"record": true, "verdict": true, "stop-guard": true}
	md := "## Commands\n\n- `telltale record` — stores.\n- `telltale verdict` — rules.\n\n## Next\n- `telltale ignored` — outside the section.\n"
	got := steeringCommandProblems(md, subs)
	if len(got) != 1 || got[0] != "leaves out a subcommand the binary has: telltale stop-guard" {
		t.Fatalf("got %q", got)
	}
}

func TestSteeringCommandProblemsFindsADuplicateAndAMissingSection(t *testing.T) {
	subs := map[string]bool{"record": true}
	got := steeringCommandProblems("## Commands\n- `telltale record`\n- `telltale record`\n", subs)
	if len(got) != 1 || got[0] != "listed twice: telltale record" {
		t.Fatalf("got %q", got)
	}
	if got := steeringCommandProblems("no section here\n", subs); len(got) != 1 || !strings.Contains(got[0], "no \"## Commands\" section") {
		t.Fatalf("got %q", got)
	}
}

func TestSteeringCommandProblemsIsQuietWhenTheListIsTheBinarysCommands(t *testing.T) {
	subs := map[string]bool{"record": true, "stop-guard": true}
	md := "## Commands\n\n- `telltale record` — a.\n- `telltale stop-guard` — b.\n"
	if got := steeringCommandProblems(md, subs); len(got) != 0 {
		t.Fatalf("got %q", got)
	}
}

// product.md's command list is the binary's, and everything else it says in the form `telltale <name>`
// or as a rule id is real too.
func TestProductSteeringNamesTheCommandsTheBinaryHas(t *testing.T) {
	md := readRepoFile(t, ".kiro", "steering", "product.md")
	subs := binarySubcommands(readRepoFile(t, "cmd", "telltale", "main.go"))
	for _, p := range steeringCommandProblems(md, subs) {
		t.Error("product.md " + p)
	}
	ids := definedRuleIDs(t, filepath.Join("..", "..", "internal", "rules"))
	for _, l := range []rules.VerdictLabel{rules.Verified, rules.Unverified, rules.NoChanges} {
		ids[string(l)] = true
	}
	for _, p := range readmeProblems(md, subs, ids) {
		t.Error("product.md: " + p)
	}
	if _, err := os.Stat(filepath.Join("..", "..", ".kiro", "steering", "product.md")); err != nil {
		t.Fatal(err)
	}
}
