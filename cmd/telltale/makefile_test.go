package main

import (
	"os"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// makefileRecipes returns target -> recipe lines for the repository Makefile.
func makefileRecipes(t *testing.T) map[string][]string {
	t.Helper()
	b, err := os.ReadFile("../../Makefile")
	if err != nil {
		t.Fatal(err)
	}
	targetRe := regexp.MustCompile(`^([A-Za-z0-9_.-]+):`)
	recipes := map[string][]string{}
	cur := ""
	for _, line := range strings.Split(string(b), "\n") {
		if m := targetRe.FindStringSubmatch(line); m != nil {
			cur = m[1]
			recipes[cur] = nil
		} else if strings.HasPrefix(line, "\t") && cur != "" {
			recipes[cur] = append(recipes[cur], strings.TrimSpace(line))
		}
	}
	return recipes
}

func TestMakefileHasExactlyTheDocumentedTargets(t *testing.T) {
	recipes := makefileRecipes(t)
	var got []string
	for k := range recipes {
		got = append(got, k)
	}
	sort.Strings(got)
	if want := []string{"build", "install", "test", "test-viewer"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("targets = %v, want %v", got, want)
	}
}

func TestMakefileRecipes(t *testing.T) {
	recipes := makefileRecipes(t)
	if got, want := recipes["build"], []string{"CGO_ENABLED=0 go build -o bin/telltale ./cmd/telltale"}; !reflect.DeepEqual(got, want) {
		t.Errorf("build = %q, want %q", got, want)
	}
	if got, want := recipes["install"], []string{"go install ./cmd/telltale"}; !reflect.DeepEqual(got, want) {
		t.Errorf("install = %q, want %q", got, want)
	}
	test := strings.Join(recipes["test"], "\n")
	for _, want := range []string{"gofmt -l", "go vet ./...", "go test ./..."} {
		if !strings.Contains(test, want) {
			t.Errorf("test recipe lacks %q: %q", want, test)
		}
	}
}
