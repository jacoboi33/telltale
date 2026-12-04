package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The documents that describe the stop guard must say what the code does:
// once per state of the code, at most maxWarnings times a session.
func TestDocumentsDescribeTheStopGuardAsTheCodeDoes(t *testing.T) {
	if maxWarnings != 3 {
		t.Fatalf("maxWarnings = %d; the documents say three", maxWarnings)
	}
	for _, rel := range []string{".kiro/steering/product.md", "docs/brief.md"} {
		b, err := os.ReadFile(filepath.Join("..", "..", rel))
		if err != nil {
			t.Fatal(err)
		}
		text := strings.Join(strings.Fields(string(b)), " ")
		if strings.Contains(text, "never blocks a second time") {
			t.Errorf("%s still says the guard never blocks a second time", rel)
		}
		if !strings.Contains(text, "at most three times") {
			t.Errorf("%s does not say the guard speaks at most three times a session", rel)
		}
	}
}

// The Privacy section lists every form the sanitiser replaces and says it is pattern matching.
func TestReadmePrivacyListsWhatIsRedacted(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(b)
	for _, want := range []string{"github_pat_", "xoxb-", "AKIA", "ASIA", "private key blocks", "user:password@", `"password": "x"`, "token: x", "pattern matching", "Read a session file before you share it"} {
		if !strings.Contains(text, want) {
			t.Errorf("README does not mention %q", want)
		}
	}
}

// structure.md names every directory under internal/ and cmd/, and every
// directory its layout block names exists.
func TestStructureSteeringListsEveryInternalPackage(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", ".kiro", "steering", "structure.md"))
	if err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(filepath.Join("..", "..", "internal"))
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if e.IsDir() && !strings.Contains(string(b), "internal/"+e.Name()+"/") {
			t.Errorf("structure.md does not list internal/%s/", e.Name())
		}
	}
	cmds, err := os.ReadDir(filepath.Join("..", "..", "cmd"))
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range cmds {
		if e.IsDir() && !strings.Contains(string(b), "cmd/"+e.Name()+"/") {
			t.Errorf("structure.md does not list cmd/%s/", e.Name())
		}
	}
	// Every path the layout block names must exist.
	inBlock := false
	for _, line := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(line, "```") {
			inBlock = !inBlock
			continue
		}
		if !inBlock || line == "" || line[0] == ' ' {
			continue
		}
		path := strings.Fields(line)[0]
		if fi, err := os.Stat(filepath.Join("..", "..", path)); err != nil || !fi.IsDir() {
			t.Errorf("structure.md names %s, which is not a directory in the repository", path)
		}
	}
}
