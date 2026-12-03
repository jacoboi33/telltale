package main

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

const repoRoot = "../.."

func TestGitignoreExcludesRecordings(t *testing.T) {
	b, err := os.ReadFile(repoRoot + "/.gitignore")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(b), "\n") {
		if strings.TrimSpace(line) == ".telltale/" {
			return
		}
	}
	t.Fatal(".gitignore does not list .telltale/")
}

func TestSampleExportIsTracked(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not available")
	}
	cmd := exec.Command("git", "ls-files", "--error-unmatch", "testdata/export/median-fix.export.json")
	cmd.Dir = repoRoot
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("sample export is not tracked by git: %v\n%s", err, out)
	}
}

func TestBinaryBuildsWithoutCgo(t *testing.T) {
	cmd := exec.Command("go", "build", "-o", os.DevNull, "./cmd/telltale/")
	cmd.Dir = repoRoot
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("CGO_ENABLED=0 build failed: %v\n%s", err, out)
	}
}
