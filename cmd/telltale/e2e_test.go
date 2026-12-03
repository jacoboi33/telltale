package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/export"
)

const fixtureDir = "../../testdata/kiro-3.8.1"

// fixturePayloads returns the payload of each line of a fixture, with cwd
// rewritten to dir. Only the first limit lines are returned when limit > 0.
func fixturePayloads(t *testing.T, name, dir string, limit int) []string {
	t.Helper()
	f, err := os.Open(filepath.Join(fixtureDir, name))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out []string
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<24)
	for sc.Scan() && (limit <= 0 || len(out) < limit) {
		var line struct {
			Payload map[string]any `json:"payload"`
		}
		if err := json.Unmarshal(sc.Bytes(), &line); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		line.Payload["cwd"] = dir
		b, err := json.Marshal(line.Payload)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, string(b))
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestE2E(t *testing.T) {
	cases := []struct {
		name     string
		file     string
		limit    int // 0 = whole file
		verdict  string
		findings []string // expected rule IDs, sorted
		// changed is the expected export changed_files per seq, as JSON; seqs not
		// listed are not checked.
		changed map[int]string
		// outcome is the expected export test_outcome per seq, as JSON; seqs not
		// listed must be null.
		outcome map[int]string
		// summary is the expected verdict summary; "" is not checked.
		summary string
	}{
		{"median-fix", "median-fix.hooks.jsonl", 0, "VERIFIED", []string{"CHANGE_TRACKING_LIMITED"}, nil, map[int]string{5: `"failed"`, 13: `"passed"`},
			"The last change was followed by a passing test run: go test ./... (step 13)."},
		// The first go test after the edit is a Go cache hit, which is a note.
		{"stop-exit1 full", "stop-exit1-continues.hooks.jsonl", 0, "VERIFIED", []string{"CACHED_TEST_RESULT", "CHANGE_TRACKING_LIMITED"}, nil, map[int]string{11: `"passed"`, 14: `"passed"`}, ""},
		// Lines 1-8: the edit (seq 7) and the Stop (seq 8), before any test.
		{"stop-exit1 through Stop", "stop-exit1-continues.hooks.jsonl", 8, "UNVERIFIED", []string{"CHANGE_TRACKING_LIMITED", "NO_TEST_RUN"}, nil, nil, ""},
		{"stop-exit2", "stop-exit2-ignored.hooks.jsonl", 0, "UNVERIFIED", []string{"CHANGE_TRACKING_LIMITED", "NO_TEST_RUN"}, nil, nil, ""},
		{"edit-cancelled", "edit-cancelled.hooks.jsonl", 0, "NO_CHANGES", []string{"CHANGE_TRACKING_LIMITED"}, nil, nil, ""},
		// The older fixtures were recorded with no snapshots, so the verdict says it
		// could not see shell changes (CHANGE_TRACKING_LIMITED).
		// Kiro fixed the bug with sed -i, no edit tool. The snapshots in the fixture
		// show mathx/median.go changed by the command at seq 6, which also ran the
		// tests as its last segment. The first test run exited 0 because cat ran
		// last, yet its output shows the failure: test_outcome failed. A
		// warning used to say that this command was never run again as it was, but
		// the tests were run again and passed (`go test ./...`), so there is none.
		{"live-sed-fix", "live-sed-fix.hooks.jsonl", 0, "VERIFIED", nil,
			map[int]string{1: "null", 2: "[]", 3: "null", 4: "[]", 5: "null", 6: `["mathx/median.go"]`, 7: "[]", 8: "null"},
			map[int]string{4: `"failed"`, 6: `"passed"`},
			"The last change was followed by a passing test run: go test ./... 2>&1 (step 6)."},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := t.TempDir()
			payloads := fixturePayloads(t, c.file, dir, c.limit)
			if len(payloads) == 0 {
				t.Fatal("empty fixture")
			}
			for i, p := range payloads {
				if code, _, errs := send(t, "record", dir, p); code != 0 || errs != "" {
					t.Fatalf("record line %d: code %d stderr %q", i+1, code, errs)
				}
			}

			var out, errb bytes.Buffer
			code := runVerdict([]string{"--json"}, &out, &errb, dir)
			var v export.Verdict
			if err := json.Unmarshal(out.Bytes(), &v); err != nil {
				t.Fatalf("verdict output %q: %v", out.String(), err)
			}
			if v.VerdictLabel != c.verdict {
				t.Errorf("verdict = %s, want %s (%+v)", v.VerdictLabel, c.verdict, v.Findings)
			}
			if c.summary != "" && v.Summary != c.summary {
				t.Errorf("summary = %q, want %q", v.Summary, c.summary)
			}
			wantCode := 0
			if c.verdict == "UNVERIFIED" {
				wantCode = exitUnverified
			}
			if code != wantCode {
				t.Errorf("exit code = %d, want %d", code, wantCode)
			}
			var got []string
			for _, f := range v.Findings {
				got = append(got, f.RuleID)
			}
			sort.Strings(got)
			if strings.Join(got, ",") != strings.Join(c.findings, ",") {
				t.Errorf("findings = %v, want %v", got, c.findings)
			}

			outFile := filepath.Join(t.TempDir(), "export.json")
			errb.Reset()
			if code := runExport([]string{"--out", outFile}, &out, &errb, dir); code != 0 {
				t.Fatalf("export: code %d stderr %q", code, errb.String())
			}
			b, err := os.ReadFile(outFile)
			if err != nil {
				t.Fatal(err)
			}
			var e struct {
				SchemaVersion int `json:"schema_version"`
				Session       struct {
					EventCount int `json:"event_count"`
				} `json:"session"`
				Events []struct {
					Seq          int             `json:"seq"`
					ChangedFiles json.RawMessage `json:"changed_files"`
					TestOutcome  json.RawMessage `json:"test_outcome"`
				} `json:"events"`
				Verdict struct {
					Verdict string `json:"verdict"`
				} `json:"verdict"`
			}
			if err := json.Unmarshal(b, &e); err != nil {
				t.Fatal(err)
			}
			if e.SchemaVersion != 1 {
				t.Errorf("schema_version = %d, want 1", e.SchemaVersion)
			}
			if e.Session.EventCount != len(payloads) {
				t.Errorf("event_count = %d, want %d", e.Session.EventCount, len(payloads))
			}
			for _, ev := range e.Events {
				var compact bytes.Buffer
				if err := json.Compact(&compact, ev.ChangedFiles); err != nil {
					t.Fatal(err)
				}
				wantOutcome := c.outcome[ev.Seq]
				if wantOutcome == "" {
					wantOutcome = "null"
				}
				if string(ev.TestOutcome) != wantOutcome {
					t.Errorf("seq %d: test_outcome = %s, want %s", ev.Seq, ev.TestOutcome, wantOutcome)
				}
				if want, ok := c.changed[ev.Seq]; ok && compact.String() != want {
					t.Errorf("seq %d: changed_files = %s, want %s", ev.Seq, compact.String(), want)
				}
			}
			if e.Verdict.Verdict != c.verdict {
				t.Errorf("exported verdict = %s, want %s", e.Verdict.Verdict, c.verdict)
			}
		})
	}
}

// Every fixture must be covered by a case above, so a new capture is not
// silently skipped.
func TestE2ECoversEveryFixture(t *testing.T) {
	files, err := filepath.Glob(filepath.Join(fixtureDir, "*.hooks.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 5 {
		t.Errorf("found %d fixtures, TestE2E covers 5; add a case for the new one", len(files))
	}
}
