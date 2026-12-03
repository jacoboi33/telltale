package norm

import (
	"regexp"
	"strings"
)

var heredocStart = regexp.MustCompile(`^<<(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|\\?([A-Za-z_][A-Za-z0-9_]*))`)

// StripHeredocs removes the bodies of here-documents (and their closing
// delimiter lines) from a shell command and keeps everything else, including
// the head line that carries the `<<'EOF'`. A body is text for another
// program; reading it as commands would find "go test" in a Python script.
func StripHeredocs(cmd string) string {
	s, _ := scanHeredocs(cmd)
	return s
}

// scanHeredocs returns the command without here-document bodies and the number
// of body lines of each here-document, in order of appearance. A `<<` inside
// quotes or a comment starts nothing.
func scanHeredocs(cmd string) (string, []int) {
	type pending struct {
		delim string
		dash  bool
		index int
	}
	var (
		out     strings.Builder
		counts  []int
		waiting []pending
		quote   byte
	)
	for i := 0; i < len(cmd); {
		c := cmd[i]
		switch {
		case quote == '\'':
			out.WriteByte(c)
			if c == '\'' {
				quote = 0
			}
			i++
		case quote == '"':
			out.WriteByte(c)
			if c == '\\' && i+1 < len(cmd) {
				i++
				out.WriteByte(cmd[i])
			} else if c == '"' {
				quote = 0
			}
			i++
		case c == '\\':
			out.WriteByte(c)
			i++
			if i < len(cmd) {
				out.WriteByte(cmd[i])
				i++
			}
		case c == '\'' || c == '"':
			quote = c
			out.WriteByte(c)
			i++
		case c == '#' && (i == 0 || cmd[i-1] == ' ' || cmd[i-1] == '\t' || cmd[i-1] == '\n'):
			end := strings.IndexByte(cmd[i:], '\n')
			if end < 0 {
				end = len(cmd) - i
			}
			out.WriteString(cmd[i : i+end])
			i += end
		case c == '<' && strings.HasPrefix(cmd[i:], "<<") && !strings.HasPrefix(cmd[i:], "<<<"):
			m := heredocStart.FindStringSubmatch(cmd[i:])
			if m == nil {
				out.WriteByte(c)
				i++
				break
			}
			out.WriteString(m[0])
			i += len(m[0])
			delim := m[2] + m[3] + m[4]
			waiting = append(waiting, pending{delim: delim, dash: m[1] == "-", index: len(counts)})
			counts = append(counts, 0)
		case c == '\n' && len(waiting) > 0:
			out.WriteByte('\n')
			i++
			for _, w := range waiting {
				for i < len(cmd) {
					end := strings.IndexByte(cmd[i:], '\n')
					line := cmd[i:]
					if end >= 0 {
						line = cmd[i : i+end]
						i += end + 1
					} else {
						i = len(cmd)
					}
					if w.dash {
						line = strings.TrimLeft(line, "\t")
					}
					if line == w.delim {
						break
					}
					counts[w.index]++
				}
			}
			waiting = nil
		default:
			out.WriteByte(c)
			i++
		}
	}
	return out.String(), counts
}
