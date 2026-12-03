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
