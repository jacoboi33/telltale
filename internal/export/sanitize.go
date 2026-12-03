package export

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
)

const redacted = "[REDACTED]"

// secretPatterns are applied in order to every string. The generic
// KEY=value pattern is last so the specific ones count their own matches.
var secretPatterns = []*regexp.Regexp{
	regexp.MustCompile(`ghp_[A-Za-z0-9]+`),
	regexp.MustCompile(`sk-[A-Za-z0-9]+`),
	regexp.MustCompile(`Bearer [^\s]+`),
	regexp.MustCompile(`(?i)password\s*=\s*\S+`),
	regexp.MustCompile(`(?i)token\s*=\s*\S+`),
	regexp.MustCompile(`(?i)key\s*=\s*\S+`),
	regexp.MustCompile(`[A-Z_]+=\S+`),
}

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
	for _, re := range secretPatterns {
		in = re.ReplaceAllStringFunc(in, func(string) string {
			s.count++
			return redacted
		})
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
