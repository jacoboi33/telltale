package main

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

var isoDateRe = regexp.MustCompile(`\b20\d\d-\d\d-\d\d\b`)

// futureDates returns every ISO date in text that is later than today.
func futureDates(text string, today time.Time) []string {
	var out []string
	for _, d := range isoDateRe.FindAllString(text, -1) {
		t, err := time.Parse("2006-01-02", d)
		if err == nil && t.After(today) {
			out = append(out, d)
		}
	}
	return out
}

func TestFutureDatesFindsOnlyLaterDates(t *testing.T) {
	today := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	got := futureDates("a 2026-12-03 b 2026-12-04 c 2026-11-30 d 2027-01-01", today)
	if len(got) != 2 || got[0] != "2026-12-04" || got[1] != "2027-01-01" {
		t.Fatalf("got %v", got)
	}
}

func TestNoDocumentCarriesAFutureDate(t *testing.T) {
	today := time.Now()
	var files []string
	for _, dir := range []string{".kiro", "docs"} {
		_ = filepath.WalkDir(filepath.Join("..", "..", dir), func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() && strings.HasSuffix(p, ".md") {
				files = append(files, p)
			}
			return nil
		})
	}
	files = append(files, filepath.Join("..", "..", "README.md"))
	if len(files) < 5 {
		t.Fatalf("found only %d documents", len(files))
	}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range futureDates(string(b), today) {
			t.Errorf("%s has the date %s, which is after today", f, d)
		}
	}
}
