package main

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jacoboi33/telltale/internal/viewer"
)

func runSite(t *testing.T, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := runSiteCmd(args, &out, &errb)
	return code, out.String(), errb.String()
}

func TestSiteWritesTheViewerWithItsSamples(t *testing.T) {
	out := filepath.Join(t.TempDir(), "public", "demo") // does not exist yet
	if code, _, errs := runSite(t, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	for _, f := range []string{"index.html", "styles.css", "favicon.svg", "js/app.js", "sample/index.json"} {
		if st, err := os.Stat(filepath.Join(out, f)); err != nil || st.Size() == 0 {
			t.Errorf("%s missing or empty: %v", f, err)
		}
	}
	b, err := os.ReadFile(filepath.Join(out, "sample", "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	var index []struct {
		File string `json:"file"`
	}
	if err := json.Unmarshal(b, &index); err != nil || len(index) == 0 {
		t.Fatalf("sample/index.json: %v", err)
	}
	for _, e := range index {
		if _, err := os.Stat(filepath.Join(out, "sample", e.File)); err != nil {
			t.Errorf("sample/index.json lists %s, which was not written", e.File)
		}
	}
}

func TestSiteWritesExactlyTheEmbeddedFiles(t *testing.T) {
	out := t.TempDir()
	if code, _, errs := runSite(t, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	want := map[string]bool{}
	fs.WalkDir(viewer.Files, ".", func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			want[p] = true
			got, rerr := os.ReadFile(filepath.Join(out, filepath.FromSlash(p)))
			orig, _ := fs.ReadFile(viewer.Files, p)
			if p == "index.html" {
				// The one file that differs, by the static marker (TestSiteMarksItsCopyAsStatic).
				got = []byte(strings.Replace(string(got), staticMetaLine, "", 1))
			}
			if rerr != nil || !bytes.Equal(got, orig) {
				t.Errorf("%s differs from the embedded copy (%v)", p, rerr)
			}
		}
		return nil
	})
	filepath.WalkDir(out, func(p string, d fs.DirEntry, err error) error {
		rel, _ := filepath.Rel(out, p)
		if err == nil && !d.IsDir() && !want[filepath.ToSlash(rel)] {
			t.Errorf("unexpected file %s", rel)
		}
		return nil
	})
}

func TestSiteRefusesANonEmptyDirectoryUnlessForced(t *testing.T) {
	out := t.TempDir()
	keep := filepath.Join(out, "keep.txt")
	os.WriteFile(keep, []byte("mine"), 0o644)
	code, _, errs := runSite(t, "--out", out)
	if code != 1 || !strings.Contains(errs, "--force") {
		t.Fatalf("code=%d stderr=%q, want 1 and a hint about --force", code, errs)
	}
	if _, err := os.Stat(filepath.Join(out, "index.html")); err == nil {
		t.Error("wrote into a non-empty directory without --force")
	}
	if code, _, errs := runSite(t, "--out", out, "--force"); code != 0 {
		t.Fatalf("--force: exit %d: %s", code, errs)
	}
	if b, _ := os.ReadFile(keep); string(b) != "mine" {
		t.Error("--force removed a file it did not write")
	}
	if _, err := os.Stat(filepath.Join(out, "js", "app.js")); err != nil {
		t.Error(err)
	}
}

func TestSiteAcceptsAnEmptyExistingDirectoryAndRunsTwiceWithForce(t *testing.T) {
	out := t.TempDir()
	if code, _, errs := runSite(t, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	if code, _, _ := runSite(t, "--out", out); code != 1 {
		t.Errorf("second run without --force: exit %d, want 1", code)
	}
	if code, _, errs := runSite(t, "--out", out, "--force"); code != 0 {
		t.Errorf("second run with --force: exit %d: %s", code, errs)
	}
}

func TestSiteNeedsOut(t *testing.T) {
	if code, _, errs := runSite(t); code != 1 || !strings.Contains(errs, "--out") {
		t.Errorf("code=%d stderr=%q", code, errs)
	}
}

func TestSiteRefusesAFileAsOut(t *testing.T) {
	f := filepath.Join(t.TempDir(), "file")
	os.WriteFile(f, []byte("x"), 0o644)
	if code, _, _ := runSite(t, "--out", f, "--force"); code != 1 {
		t.Errorf("exit %d, want 1", code)
	}
}

func TestSiteIsDispatched(t *testing.T) {
	out := filepath.Join(t.TempDir(), "s")
	var o, e bytes.Buffer
	if code := run([]string{"site", "--out", out}, strings.NewReader(""), &o, &e); code != 0 {
		t.Fatalf("exit %d: %s", code, e.String())
	}
	if _, err := os.Stat(filepath.Join(out, "index.html")); err != nil {
		t.Error(err)
	}
}

const staticMetaLine = "  <meta name=\"telltale-mode\" content=\"static\">\n"

// The static copy tells the viewer there is no server behind it, so it does not ask for
// /export.json and /sessions.json and the host's log shows no 404 for each visit.
func TestSiteMarksItsCopyAsStatic(t *testing.T) {
	out := t.TempDir()
	if code, _, errs := runSite(t, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	b, err := os.ReadFile(filepath.Join(out, "index.html"))
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(string(b), `<meta name="telltale-mode" content="static">`); n != 1 {
		t.Fatalf("index.html has %d static markers, want 1:\n%s", n, b)
	}
	head := string(b)[:strings.Index(string(b), "</head>")]
	if !strings.Contains(head, `<meta name="telltale-mode" content="static">`) {
		t.Error("the marker is not inside <head>")
	}
	embedded, _ := fs.ReadFile(viewer.Files, "index.html")
	if strings.Contains(string(embedded), "telltale-mode") {
		t.Error("the embedded index.html must not carry the marker: `telltale open` has a server")
	}
	if got := strings.Replace(string(b), staticMetaLine, "", 1); got != string(embedded) {
		t.Errorf("index.html differs from the embedded one by more than the marker")
	}
}

func TestOpenServesThePageWithoutTheStaticMarker(t *testing.T) {
	s := newSession(t)
	s.edit()
	_, body := serve(t, newOpenHandler(s.root, ""), "/")
	if strings.Contains(body, "telltale-mode") {
		t.Error("`telltale open` served the static marker")
	}
}

func TestStaticIndexNeedsAHead(t *testing.T) {
	if _, err := staticIndex([]byte("<html><body></body></html>")); err == nil {
		t.Error("an index.html without </head> must be refused, not written without the marker")
	}
}

// The guided tour is three modules and two cards. A copy without them would have a "Take the tour"
// button that does nothing, so the copy must carry every one.
func TestSiteCarriesTheGuidedTour(t *testing.T) {
	out := t.TempDir()
	if code, _, errs := runSite(t, "--out", out); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	for _, f := range []string{"js/tour.js", "js/tourflow.js", "js/tourview.js"} {
		if b, err := os.ReadFile(filepath.Join(out, filepath.FromSlash(f))); err != nil || len(b) == 0 {
			t.Errorf("%s was not written: %v", f, err)
		}
	}
	html, err := os.ReadFile(filepath.Join(out, "index.html"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`id="tour-card"`, `id="tour-invite"`, `aria-modal="false"`} {
		if !strings.Contains(string(html), want) {
			t.Errorf("index.html lacks %s", want)
		}
	}
}
