package export

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
)

const redacted = "[REDACTED]"

// secretName matches the name of a secret setting: password, secret, token, an API key or a
// private or access key, optionally with a prefix such as client_ or access_. The bare word "key"
// is not here: it is too common in prose and in code.
const secretName = `(?:[a-z0-9]+[_-])*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key)`

// secretValue is a quoted string (with escapes) or a bare word.
const secretValue = `(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s,}\]"']+)`

// secretPattern is one form of secret. repl is a regexp template: it keeps the parts of the match
// that are not secret (a URL's scheme and host, the punctuation before a YAML key).
type secretPattern struct {
	re   *regexp.Regexp
	repl string
}

// secretPatterns are applied in order to every string. The generic
// KEY=value pattern is last so the specific ones count their own matches.
var secretPatterns = []secretPattern{
	// Private key blocks, also when the output was cut before the END line.
	{regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*)`), redacted},
	// user:password@ in a URL: the scheme and the host stay.
	{regexp.MustCompile(`([A-Za-z][A-Za-z0-9+.-]*://)[^\s/@:]+:[^\s/]+@`), "${1}" + redacted + "@"},
	{regexp.MustCompile(`github_pat_[A-Za-z0-9_]+`), redacted},
	{regexp.MustCompile(`xox[baprs]-[A-Za-z0-9-]+`), redacted},
	{regexp.MustCompile(`\b(?:AKIA|ASIA)[A-Z0-9]{16}\b`), redacted},
	{regexp.MustCompile(`ghp_[A-Za-z0-9]+`), redacted},
	{regexp.MustCompile(`sk-[A-Za-z0-9]+`), redacted},
	{regexp.MustCompile(`Bearer [^\s]+`), redacted},
	// JSON: "password": "x", in any letter case.
	{regexp.MustCompile(`(?i)"` + secretName + `"\s*:\s*` + secretValue), redacted},
	// YAML and object literals: a line that starts with the key, or a key after { or ,.
	{regexp.MustCompile(`(?im)(^[ \t]*(?:-[ \t]+)?|[{,][ \t]*)` + secretName + `[ \t]*:[ \t]*` + secretValue), "${1}" + redacted},
	{regexp.MustCompile(`(?i)password\s*=\s*\S+`), redacted},
	{regexp.MustCompile(`(?i)token\s*=\s*\S+`), redacted},
	{regexp.MustCompile(`(?i)key\s*=\s*\S+`), redacted},
	{regexp.MustCompile(`[A-Z_]+=\S+`), redacted},
}

// secretKey matches an object member name whose string value is a secret.
var secretKey = regexp.MustCompile(`(?i)^` + secretName + `$`)

type sanitizer struct {
	home, project string
	count         int
}

// Sanitize returns a copy of e with homeDir replaced by $HOME, projectRoot by
// $PROJECT and secrets replaced by [REDACTED] in every free-text field,
// including strings and keys nested inside the JSON fields. It also returns
// the number of redactions. e is not modified. An empty homeDir or
// projectRoot is not replaced.
func Sanitize(e Export, homeDir, projectRoot string) (Export, int) {
	s := &sanitizer{home: homeDir, project: projectRoot}

	out := e
	out.Session.SessionID = s.str(e.Session.SessionID)
	out.Session.Cwd = s.str(e.Session.Cwd)
	// project_name is a single path segment and stays, unless the project is
	// the home directory itself, where the segment is the user name.
	if e.Session.ProjectName != nil {
		if homeDir != "" && strings.TrimRight(projectRoot, "/") == strings.TrimRight(homeDir, "/") {
			name := "$HOME"
			out.Session.ProjectName = &name
		} else {
			out.Session.ProjectName = s.ptr(e.Session.ProjectName)
		}
	}

	out.Events = make([]ExportEvent, len(e.Events))
	for i, ev := range e.Events {
		ev.ToolName = s.ptr(ev.ToolName)
		ev.ToolInput = s.raw(ev.ToolInput)
		ev.ToolResponse = s.ptr(ev.ToolResponse)
		ev.Diff = s.ptr(ev.Diff)
		ev.Prompt = s.ptr(ev.Prompt)
		ev.Reason = s.ptr(ev.Reason)
		ev.Path = s.ptr(ev.Path)
		ev.Command = s.ptr(ev.Command)
		ev.Label = s.ptr(ev.Label)
		ev.Message = s.ptr(ev.Message)
		ev.Payload = s.raw(ev.Payload)
		if ev.ChangedFiles != nil {
			files := make([]string, len(ev.ChangedFiles))
			for j, f := range ev.ChangedFiles {
				files[j] = s.str(f)
			}
			ev.ChangedFiles = files
		}
		out.Events[i] = ev
	}

	out.Verdict.SessionID = s.str(e.Verdict.SessionID)
	out.Verdict.Summary = s.str(e.Verdict.Summary)
	out.Verdict.Findings = make([]Finding, len(e.Verdict.Findings))
	for i, f := range e.Verdict.Findings {
		f.Explanation = s.str(f.Explanation)
		out.Verdict.Findings[i] = f
	}
	out.Pairings = append([]Pairing(nil), e.Pairings...)

	out.Sanitized = true
	out.Redactions = s.count
	return out, s.count
}

func (s *sanitizer) str(in string) string {
	// The project root is usually inside the home directory, so it goes first.
	if s.project != "" {
		in = strings.ReplaceAll(in, s.project, "$PROJECT")
	}
	if s.home != "" {
		in = strings.ReplaceAll(in, s.home, "$HOME")
	}
	for _, p := range secretPatterns {
		if n := len(p.re.FindAllStringIndex(in, -1)); n > 0 {
			s.count += n
			in = p.re.ReplaceAllString(in, p.repl)
		}
	}
	return in
}

func (s *sanitizer) ptr(in *string) *string {
	if in == nil {
		return nil
	}
	v := s.str(*in)
	return &v
}

// raw sanitises every string and object key inside a JSON value. A value that
// is not valid JSON is sanitised as one string and re-encoded as a JSON string.
func (s *sanitizer) raw(in *json.RawMessage) *json.RawMessage {
	if in == nil {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(*in))
	dec.UseNumber()
	var tree any
	if err := dec.Decode(&tree); err != nil {
		tree = string(*in)
	}
	b, err := encodeNoEscape(s.walk(tree))
	if err != nil {
		return nil
	}
	r := json.RawMessage(b)
	return &r
}

func (s *sanitizer) walk(v any) any {
	switch v := v.(type) {
	case string:
		return s.str(v)
	case []any:
		out := make([]any, len(v))
		for i, x := range v {
			out[i] = s.walk(x)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(v))
		for k, x := range v {
			if _, ok := x.(string); ok && secretKey.MatchString(k) {
				s.count++
				out[s.str(k)] = redacted
				continue
			}
			out[s.str(k)] = s.walk(x)
		}
		return out
	}
	return v
}

func encodeNoEscape(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), nil
}
