package norm

import (
	"regexp"
	"strings"
)

// SplitSegments splits a shell command into segments at &&, ||, ; and a
// newline, outside quotes and not after a backslash. A pipe stays inside its
// segment, and so does a lone & (as in 2>&1 or a backgrounded command). Empty
// segments are dropped; segments are trimmed. An unbalanced quote runs to the
// end of the command. This is a reading of the text, not a shell: it does not
// look inside $(...), backticks or here-documents.
func SplitSegments(cmd string) []string {
	var segs []string
	var cur strings.Builder
	cut := func() {
		if s := strings.TrimSpace(cur.String()); s != "" {
			segs = append(segs, s)
		}
		cur.Reset()
	}
	var quote byte // 0, '\'' or '"'
	for i := 0; i < len(cmd); i++ {
		c := cmd[i]
		switch {
		case quote == '\'':
			cur.WriteByte(c)
			if c == '\'' {
				quote = 0
			}
		case quote == '"':
			cur.WriteByte(c)
			if c == '\\' && i+1 < len(cmd) {
				i++
				cur.WriteByte(cmd[i])
			} else if c == '"' {
				quote = 0
			}
		case c == '\\':
			cur.WriteByte(c)
			if i+1 < len(cmd) {
				i++
				cur.WriteByte(cmd[i])
			}
		case c == '\'' || c == '"':
			quote = c
			cur.WriteByte(c)
		case c == ';' || c == '\n':
			cut()
		case (c == '&' || c == '|') && i+1 < len(cmd) && cmd[i+1] == c:
			cut()
			i++
		default:
			cur.WriteByte(c)
		}
	}
	cut()
	return segs
}

// PipeStages splits one segment at single pipes, outside quotes and not after
// a backslash. The last stage is the one whose exit code the segment reports.
func PipeStages(segment string) []string {
	var stages []string
	var cur strings.Builder
	var quote byte
	for i := 0; i < len(segment); i++ {
		c := segment[i]
		switch {
		case quote == '\'':
			cur.WriteByte(c)
			if c == '\'' {
				quote = 0
			}
		case quote == '"':
			cur.WriteByte(c)
			if c == '\\' && i+1 < len(segment) {
				i++
				cur.WriteByte(segment[i])
			} else if c == '"' {
				quote = 0
			}
		case c == '\\':
			cur.WriteByte(c)
			if i+1 < len(segment) {
				i++
				cur.WriteByte(segment[i])
			}
		case c == '\'' || c == '"':
			quote = c
			cur.WriteByte(c)
		case c == '|':
			stages = append(stages, strings.TrimSpace(cur.String()))
			cur.Reset()
		default:
			cur.WriteByte(c)
		}
	}
	return append(stages, strings.TrimSpace(cur.String()))
}

// TestSegment returns the last segment of command that matches a test pattern,
// shortened to 80 characters, for showing a person which test run it was. It
// is "" when no segment matches.
func TestSegment(command string) string {
	var found string
	for _, s := range SplitSegments(command) {
		if IsTestRun(s, DefaultTestPatterns) {
			found = s
		}
	}
	if r := []rune(found); len(r) > 80 {
		return string(r[:79]) + "…"
	}
	return found
}

// TestCommand names the test run a command line makes, so two lines can be
// compared as "the same tests". It is the last segment of command that matches
// a test pattern, cut at its first pipe, with redirections removed and
// whitespace collapsed: `go test ./... 2>&1 | head -30` is `go test ./...`. It
// is "" when no segment is a test run. The reading is the one SplitSegments
// makes, not a shell's: variables and substitutions are left as written.
func TestCommand(command string) string {
	var found string
	for _, s := range SplitSegments(command) {
		if IsTestRun(s, DefaultTestPatterns) {
			found = s
		}
	}
	if found == "" {
		return ""
	}
	var kept []string
	skipNext := false
	for _, tok := range words(PipeStages(found)[0]) {
		if skipNext {
			skipNext = false
			continue
		}
		if tok[0] != '\'' && tok[0] != '"' && redirection.MatchString(tok) {
			skipNext = redirectionOperator.MatchString(tok)
			continue
		}
		kept = append(kept, tok)
	}
	return strings.Join(kept, " ")
}

var (
	redirection         = regexp.MustCompile(`^(\d*(>>?|<)|&>>?)`)
	redirectionOperator = regexp.MustCompile(`^(\d*(>>?|<)|&>>?)$`)
)

// words splits text at whitespace outside quotes and not after a backslash.
// Quotes stay in the words.
func words(text string) []string {
	var out []string
	var cur strings.Builder
	var quote byte
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
		}
	}
	for i := 0; i < len(text); i++ {
		c := text[i]
		switch {
		case quote != 0:
			cur.WriteByte(c)
			if c == '\\' && quote == '"' && i+1 < len(text) {
				i++
				cur.WriteByte(text[i])
			} else if c == quote {
				quote = 0
			}
		case c == '\\':
			cur.WriteByte(c)
			if i+1 < len(text) {
				i++
				cur.WriteByte(text[i])
			}
		case c == '\'' || c == '"':
			quote = c
			cur.WriteByte(c)
		case c == ' ' || c == '\t' || c == '\n':
			flush()
		default:
			cur.WriteByte(c)
		}
	}
	flush()
	return out
}
