package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
)

func runMain(args ...string) (int, string, string) {
	var out, errb bytes.Buffer
	code := run(args, strings.NewReader(""), &out, &errb)
	return code, out.String(), errb.String()
}

func TestVersionPrintsTheVersion(t *testing.T) {
	code, out, errs := runMain("version")
	if code != 0 || out != "0.1.0\n" || errs != "" {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func TestExportToolVersionIsTheSameVariable(t *testing.T) {
	old := export.ToolVersion
	export.ToolVersion = "9.9.9"
	t.Cleanup(func() { export.ToolVersion = old })

	if _, out, _ := runMain("version"); out != "9.9.9\n" {
		t.Fatalf("version printed %q after the variable changed", out)
	}

	s := newSession(t)
	s.edit()
	var out, errb bytes.Buffer
	if code := runExport(nil, &out, &errb, s.root); code != 0 {
		t.Fatalf("export code=%d stderr=%q", code, errb.String())
	}
	var e struct {
		Tool struct{ Name, Version string } `json:"tool"`
	}
	if err := json.Unmarshal(out.Bytes(), &e); err != nil {
		t.Fatal(err)
	}
	if e.Tool.Version != "9.9.9" || e.Tool.Name != "telltale" {
		t.Fatalf("tool = %+v", e.Tool)
	}
}
