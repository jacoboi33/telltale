package viewer

import (
	"io/fs"
	"strings"
	"testing"
)

func TestIndexIsEmbeddedHTML5Document(t *testing.T) {
	b, err := fs.ReadFile(Files, "index.html")
	if err != nil {
		t.Fatalf("index.html not embedded: %v", err)
	}
	s := strings.ToLower(string(b))
	if !strings.HasPrefix(strings.TrimSpace(s), "<!doctype html>") || !strings.Contains(s, "</html>") {
		t.Fatalf("index.html is not an HTML5 document:\n%s", b)
	}
}
