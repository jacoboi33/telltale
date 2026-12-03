package export

import (
	"fmt"
	"strings"
)

const (
	diffContext = 3
	// maxLCSCells bounds the LCS table; larger inputs fall back to
	// "delete everything, insert everything" for the differing middle.
	maxLCSCells = 4_000_000
)

// UnifiedDiff produces a unified diff of oldStr to newStr, labelled with path.
// It returns "" when there is no difference (including both empty).
func UnifiedDiff(path, oldStr, newStr string) string {
	a, b := splitLines(oldStr), splitLines(newStr)

	pre := 0
	for pre < len(a) && pre < len(b) && a[pre] == b[pre] {
		pre++
	}
	suf := 0
	for suf < len(a)-pre && suf < len(b)-pre && a[len(a)-1-suf] == b[len(b)-1-suf] {
		suf++
	}
	if pre == len(a) && pre == len(b) {
		return ""
	}

	ctxBefore := min(pre, diffContext)
	ctxAfter := min(suf, diffContext)
	start := pre - ctxBefore
	midA, midB := a[pre:len(a)-suf], b[pre:len(b)-suf]

	var body strings.Builder
	for _, l := range a[start:pre] {
		body.WriteString(" " + l + "\n")
	}
	writeMiddle(&body, midA, midB)
	for _, l := range a[len(a)-suf : len(a)-suf+ctxAfter] {
		body.WriteString(" " + l + "\n")
	}

	oldCount := ctxBefore + len(midA) + ctxAfter
	newCount := ctxBefore + len(midB) + ctxAfter
	p := strings.TrimPrefix(path, "/")
	return fmt.Sprintf("--- a/%s\n+++ b/%s\n@@ -%s +%s @@\n%s",
		p, p, hunkRange(start, oldCount), hunkRange(start, newCount), body.String())
}

// hunkRange formats a unified-diff range. idx is the 0-based index of the
// first line; an empty range names the line before it.
func hunkRange(idx, count int) string {
	switch count {
	case 0:
		return fmt.Sprintf("%d,0", idx)
	case 1:
		return fmt.Sprintf("%d", idx+1)
	}
	return fmt.Sprintf("%d,%d", idx+1, count)
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	return strings.Split(strings.TrimSuffix(s, "\n"), "\n")
}

// writeMiddle writes the removed and added lines between the common prefix
// and suffix, using a longest-common-subsequence match.
func writeMiddle(w *strings.Builder, a, b []string) {
	if len(a)*len(b) > maxLCSCells {
		for _, l := range a {
			w.WriteString("-" + l + "\n")
		}
		for _, l := range b {
			w.WriteString("+" + l + "\n")
		}
		return
	}
	// lcs[i][j] is the LCS length of a[i:] and b[j:].
	lcs := make([][]int, len(a)+1)
	for i := range lcs {
		lcs[i] = make([]int, len(b)+1)
	}
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			if a[i] == b[j] {
				lcs[i][j] = lcs[i+1][j+1] + 1
			} else {
				lcs[i][j] = max(lcs[i+1][j], lcs[i][j+1])
			}
		}
	}
	i, j := 0, 0
	for i < len(a) || j < len(b) {
		switch {
		case i < len(a) && j < len(b) && a[i] == b[j]:
			w.WriteString(" " + a[i] + "\n")
			i++
			j++
		case i < len(a) && (j == len(b) || lcs[i+1][j] >= lcs[i][j+1]):
			w.WriteString("-" + a[i] + "\n")
			i++
		default:
			w.WriteString("+" + b[j] + "\n")
			j++
		}
	}
}
