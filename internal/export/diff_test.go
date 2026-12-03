package export_test

import (
	"fmt"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
)

func TestUnifiedDiff(t *testing.T) {
	tests := []struct{ name, old, new, want string }{
		{"both empty", "", "", ""},
		{"identical", "a\nb", "a\nb", ""},
		{"single line", "a", "b", "--- a/f.go\n+++ b/f.go\n@@ -1 +1 @@\n-a\n+b\n"},
		{"pure insert", "", "a\nb", "--- a/f.go\n+++ b/f.go\n@@ -0,0 +1,2 @@\n+a\n+b\n"},
		{"pure delete", "a\nb", "", "--- a/f.go\n+++ b/f.go\n@@ -1,2 +0,0 @@\n-a\n-b\n"},
		{"context kept", "1\n2\n3\nX\n5\n6\n7", "1\n2\n3\nY\n5\n6\n7",
			"--- a/f.go\n+++ b/f.go\n@@ -1,7 +1,7 @@\n 1\n 2\n 3\n-X\n+Y\n 5\n 6\n 7\n"},
		{"context trimmed to three", "1\n2\n3\n4\n5\nX\n7\n8\n9\n10\n11", "1\n2\n3\n4\n5\nY\n7\n8\n9\n10\n11",
			"--- a/f.go\n+++ b/f.go\n@@ -3,7 +3,7 @@\n 3\n 4\n 5\n-X\n+Y\n 7\n 8\n 9\n"},
		{"insert inside", "a\nc", "a\nb\nc", "--- a/f.go\n+++ b/f.go\n@@ -1,2 +1,3 @@\n a\n+b\n c\n"},
		{"trailing newline ignored", "a\n", "b\n", "--- a/f.go\n+++ b/f.go\n@@ -1 +1 @@\n-a\n+b\n"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := export.UnifiedDiff("f.go", tc.old, tc.new); got != tc.want {
				t.Errorf("got:\n%q\nwant:\n%q", got, tc.want)
			}
		})
	}
}

// Past the LCS table limit the middle is not matched: all removed lines, then all added lines.
func TestUnifiedDiffLargeInputFallsBack(t *testing.T) {
	const n = 2100 // n*n is over maxLCSCells
	var a, b []string
	for i := 0; i < n; i++ {
		a = append(a, fmt.Sprintf("old %d", i))
		b = append(b, fmt.Sprintf("new %d", i))
	}
	// A line the two sides share would be matched by the LCS; the fallback must not match it.
	a[n/2], b[n/2] = "same", "same"
	got := export.UnifiedDiff("big.go", strings.Join(a, "\n"), strings.Join(b, "\n"))
	lines := strings.Split(strings.TrimSuffix(got, "\n"), "\n")
	body := lines[3:] // after ---, +++ and @@
	if len(body) != 2*n {
		t.Fatalf("%d body lines, want %d", len(body), 2*n)
	}
	for i, l := range body {
		want := "-"
		if i >= n {
			want = "+"
		}
		if !strings.HasPrefix(l, want) {
			t.Fatalf("line %d = %q, want a %q line", i, l, want)
		}
	}
	if body[n/2] != "-same" || body[n+n/2] != "+same" {
		t.Errorf("the shared line was matched: %q, %q", body[n/2], body[n+n/2])
	}
	if lines[2] != fmt.Sprintf("@@ -1,%d +1,%d @@", n, n) {
		t.Errorf("hunk header = %q", lines[2])
	}
}
