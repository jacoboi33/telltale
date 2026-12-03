package norm

import (
	"fmt"
	"path"
	"regexp"
	"strings"
	"unicode/utf8"
)

// MaxLabel is the longest label, in characters.
const MaxLabel = 72

var leadingCd = regexp.MustCompile(`^\s*cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*`)

var (
	catWrite   = regexp.MustCompile(`^cat\s+(>>?)\s*(\S+)\s*<<`)
	catWrite2  = regexp.MustCompile(`^cat\s*<<\s*(?:'[^']*'|"[^"]*"|\\?\w+)\s*(>>?)\s*(\S+)`)
	interpret  = regexp.MustCompile(`^(?:python3?|node|bash|sh|zsh|ruby|perl)$`)
	heredocTok = regexp.MustCompile(`\s*<<-?\s*(?:'[^']*'|"[^"]*"|\\?\w+)`)
)

// Label is a short name for a shell command, for any sentence a person reads. It
// is never longer than MaxLabel characters and never has a line break.
//
// A leading `cd <dir> &&` or `cd <dir>;` is dropped. A command that runs tests
// is named by its test segments, without pipe tails and redirections, joined
// with ", ". Any other command is named by its first segment, with " + N more"
// when other segments follow. A here-document shows its head only:
// `python3 - <<'EOF'` is "python3 (inline script, N lines)", `cat > f <<'EOF'`
// is "write f (N lines)" and `cat >> f <<'EOF'` is "append to f (N lines)",
// where N counts the body lines between the head and the closing delimiter.
// Label is "" for an empty command.
func Label(command string) string {
	stripped, docs := scanHeredocs(command)
	for {
		rest := leadingCd.ReplaceAllString(stripped, "")
		if rest == stripped {
			break
		}
		stripped = rest
	}
	segs := splitSegments(stripped)
	if len(segs) == 0 {
		return ""
	}

	var tests []string
	for _, s := range segs {
		if c, ok := testCheck(s); ok {
			if !containsString(tests, c.text) {
				tests = append(tests, c.text)
			}
		}
	}
	if len(tests) > 0 {
		return clip(strings.Join(tests, ", "), "")
	}

	first := segs[0]
	if len(docs) > 0 && strings.Contains(first, "<<") {
		first = heredocHead(first, docs[0])
	}
	suffix := ""
	if n := len(segs) - 1; n > 0 {
		suffix = fmt.Sprintf(" + %d more", n)
	}
	return clip(first, suffix)
}

func plural(n int, noun string) string {
	if n == 1 {
		return fmt.Sprintf("1 %s", noun)
	}
	return fmt.Sprintf("%d %ss", n, noun)
}

func heredocHead(seg string, bodyLines int) string {
	if m := catWrite.FindStringSubmatch(seg); m != nil {
		return writeLabel(m[1], m[2], bodyLines)
	}
	if m := catWrite2.FindStringSubmatch(seg); m != nil {
		return writeLabel(m[1], m[2], bodyLines)
	}
	w := words(seg)
	if len(w) > 0 && interpret.MatchString(path.Base(w[0])) {
		return fmt.Sprintf("%s (inline script, %s)", path.Base(w[0]), plural(bodyLines, "line"))
	}
	head := strings.TrimSpace(heredocTok.ReplaceAllString(seg, ""))
	return fmt.Sprintf("%s (%s)", head, plural(bodyLines, "line"))
}

func writeLabel(op, file string, n int) string {
	file = strings.Trim(file, `'"`)
	if op == ">>" {
		return fmt.Sprintf("append to %s (%s)", file, plural(n, "line"))
	}
	return fmt.Sprintf("write %s (%s)", file, plural(n, "line"))
}

// clip puts head and suffix on one line of at most MaxLabel characters. Only
// the head is cut, with "…".
func clip(head, suffix string) string {
	head = strings.Join(strings.Fields(head), " ")
	if utf8.RuneCountInString(head)+utf8.RuneCountInString(suffix) <= MaxLabel {
		return head + suffix
	}
	keep := MaxLabel - utf8.RuneCountInString(suffix) - 1
	if keep < 1 {
		keep = 1
	}
	return string([]rune(head)[:keep]) + "…" + suffix
}
