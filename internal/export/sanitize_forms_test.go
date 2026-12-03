package export_test

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
)

// sanitizeText runs one string through Sanitize as a command and returns it with the count.
func sanitizeText(t *testing.T, in string) (string, int) {
	t.Helper()
	e := export.Export{Events: []export.ExportEvent{{Command: &in}}}
	got, n := export.Sanitize(e, "", "")
	return *got.Events[0].Command, n
}

func TestSanitizeSecretForms(t *testing.T) {
	pemBody := "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAxyz\nabc123==\n-----END RSA PRIVATE KEY-----"
	tests := []struct {
		name, in string
		gone     []string // must not survive
		kept     []string // must survive
	}{
		{"json password", `{"user":"bob","password": "hunter2"}`, []string{"hunter2"}, []string{"bob"}},
		{"json password no space", `{"password":"hunter2"}`, []string{"hunter2"}, nil},
		{"json upper-case key", `{"PASSWORD": "hunter2"}`, []string{"hunter2"}, nil},
		{"json mixed-case key", `{"Api_Key": "k-12345"}`, []string{"k-12345"}, nil},
		{"json token", `{"token": "abc.def"}`, []string{"abc.def"}, nil},
		{"json secret with escape", `{"secret": "a\"b c"}`, []string{"a\\\"b c"}, nil},
		{"json compound key", `{"client_secret": "s3cr3t", "access_token": "t0k3n"}`, []string{"s3cr3t", "t0k3n"}, nil},
		{"json api-key", `{"api-key": "zzz"}`, []string{"zzz"}, nil},
		{"yaml token", "name: app\ntoken: abc123\nport: 80", []string{"abc123"}, []string{"name: app", "port: 80"}},
		{"yaml api_key", "  api_key: abc123", []string{"abc123"}, nil},
		{"yaml upper-case", "SECRET: abc123", []string{"abc123"}, nil},
		{"yaml password quoted", "password: 'p w'", []string{"p w"}, nil},
		{"yaml list item", "- password: abc123", []string{"abc123"}, nil},
		{"aws akia", "id AKIAIOSFODNN7EXAMPLE end", []string{"AKIAIOSFODNN7EXAMPLE"}, []string{"id ", " end"}},
		{"aws asia", "ASIAIOSFODNN7EXAMPLE", []string{"ASIAIOSFODNN7EXAMPLE"}, nil},
		{"pem block", "before\n" + pemBody + "\nafter", []string{"MIIEow", "abc123=="}, []string{"before", "after"}},
		{"pem openssh", "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA\n-----END OPENSSH PRIVATE KEY-----", []string{"b3BlbnNzaA"}, nil},
		{"pem cut off", "head\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg", []string{"MIIEvQ"}, []string{"head"}},
		{"url password", "git clone https://bob:hunter2@github.com/x/y.git", []string{"bob", "hunter2"}, []string{"https://", "@github.com/x/y.git"}},
		{"url password with at", "postgres://u:p@ss@db.local:5432/app", []string{"p@ss"}, []string{"postgres://", "@db.local:5432/app"}},
		{"github fine-grained", "token github_pat_11ABCDEFG0abc_defGHI", []string{"github_pat_11ABCDEFG0abc_defGHI"}, nil},
		{"slack bot", "xoxb-123456789012-abcdefABCDEF", []string{"xoxb-123456789012-abcdefABCDEF"}, nil},
		{"slack user", "xoxp-1-2-3-abc", []string{"xoxp-1-2-3-abc"}, nil},
		{"slack app and refresh", "xoxa-2-abc xoxr-abc xoxs-abc", []string{"xoxa-2-abc", "xoxr-abc", "xoxs-abc"}, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			out, n := sanitizeText(t, tc.in)
			if n < 1 || !strings.Contains(out, "[REDACTED]") {
				t.Errorf("nothing redacted: %q (n=%d)", out, n)
			}
			for _, g := range tc.gone {
				if strings.Contains(out, g) {
					t.Errorf("%q survived in %q", g, out)
				}
			}
			for _, k := range tc.kept {
				if !strings.Contains(out, k) {
					t.Errorf("%q was lost from %q", k, out)
				}
			}
		})
	}
}

// Words alone are not secrets: only a key with a value is.
func TestSanitizeLeavesOrdinaryTextAlone(t *testing.T) {
	for _, in := range []string{
		"The token expires after an hour, so refresh it.",
		"Reset your password from the settings page.",
		"I added a check that the password is at least eight characters.",
		"Tokens are split on whitespace; the secret of good tests is speed.",
		"Use the api key from the dashboard.",
		"the key: see the docs",
		`{"user": "bob", "tokens": 3, "passwords_checked": true}`,
		"AKIA is a prefix, and so is ASIA, but AKIA123 is too short.",
		"see https://example.com/a@b and mailto:bob@example.com",
		"-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
		"xox is not a token and neither is github_pat",
	} {
		out, n := sanitizeText(t, in)
		if n != 0 || out != in {
			t.Errorf("ordinary text changed: %q -> %q (n=%d)", in, out, n)
		}
	}
}

// A value held in a structured member is a secret by its key, in tool input and payload alike.
func TestSanitizeRedactsSecretMembersOfStructuredFields(t *testing.T) {
	in := json.RawMessage(`{"command":"run","password":"hunter2","nested":{"API_KEY":"abc","note":"fine","count":5}}`)
	e := export.Export{Events: []export.ExportEvent{{ToolInput: &in}}}
	got, n := export.Sanitize(e, "", "")
	out := string(*got.Events[0].ToolInput)
	if n != 2 || strings.Contains(out, "hunter2") || strings.Contains(out, `"abc"`) {
		t.Errorf("n=%d out=%s", n, out)
	}
	if !strings.Contains(out, `"note":"fine"`) || !strings.Contains(out, `"count":5`) {
		t.Errorf("other members changed: %s", out)
	}
}
