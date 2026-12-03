package norm

import (
	"regexp"
	"strconv"
	"strings"
)

// Outcome is what a test run showed. The zero value, Unavailable, means the
// result cannot be read from what was recorded; it is exported as null.
type Outcome string

const (
	Unavailable Outcome = ""
	Passed      Outcome = "passed"
	Failed      Outcome = "failed"
)

var (
	// A pytest summary line ends with a duration: "1 failed, 3 passed in 0.12s".
	pytestSummaryRe = regexp.MustCompile(`\bin \d+(\.\d+)?s\b`)
	jestTestsRe     = regexp.MustCompile(`^Tests:?\s`)
	failingRe       = regexp.MustCompile(`\bfailing\b`)
	failedWordRe    = regexp.MustCompile(`\bFAILED\b`)
	failedLowerRe   = regexp.MustCompile(`\bfailed\b`)
	// The summary `node --test` prints in TAP form: "# pass 12", "# fail 0".
	tapPassRe     = regexp.MustCompile(`^# pass (\d+)\s*$`)
	tapFailRe     = regexp.MustCompile(`^# fail (\d+)\s*$`)
	passedLowerRe = regexp.MustCompile(`\bpassed\b`)
)

// DecideOutcome decides whether a test run passed, in this order:
//
//	a. the output shows a failure: failed, whatever the exit code;
//	b. the exit code is present and not 0: failed;
//	c. the exit code is 0 and the output shows a pass: passed;
//	d. the exit code is 0, nothing in the output either way, and the test
//	   command is the last segment with nothing piped after it: passed, because
//	   the exit code is the test's own;
//	e. anything else: Unavailable (the output was cut or filtered, or the exit
//	   code belongs to another command).
//
// Failure markers are looked for on lines with leading white space removed,
// pass markers only at the start of a line: a wrong "failed" costs one more
// test run, a wrong "passed" is a wrong VERIFIED.
func DecideOutcome(command, response string, exit *int) Outcome {
	lines := strings.Split(response, "\n")
	for i := range lines {
		lines[i] = strings.TrimRight(lines[i], "\r")
	}
	for _, l := range lines {
		if failureLine(l) {
			return Failed
		}
	}
	if exit != nil && *exit != 0 {
		return Failed
	}
	if exit == nil {
		return Unavailable
	}
	pass, fail := tapSummary(lines)
	if pass == 0 && fail == 0 {
		// A TAP summary of no test at all: the exit code is that of a run in which nothing ran.
		return Unavailable
	}
	for _, l := range lines {
		if passLine(l) {
			return Passed
		}
	}
	if pass > 0 && fail == 0 {
		return Passed
	}
	if testIsLast(command) {
		return Passed
	}
	return Unavailable
}

// tapSummary reads the "# pass N" and "# fail N" lines of `node --test` output. A count
// that is not in the output is -1.
func tapSummary(lines []string) (pass, fail int) {
	pass, fail = -1, -1
	for _, l := range lines {
		if m := tapPassRe.FindStringSubmatch(l); m != nil {
			pass, _ = strconv.Atoi(m[1])
		}
		if m := tapFailRe.FindStringSubmatch(l); m != nil {
			fail, _ = strconv.Atoi(m[1])
		}
	}
	return pass, fail
}

func failureLine(raw string) bool {
	l := strings.TrimLeft(raw, " \t")
	switch {
	case strings.HasPrefix(l, "not ok"), tapFailing(l):
		return true
	case strings.HasPrefix(l, "--- FAIL"),
		l == "FAIL", strings.HasPrefix(l, "FAIL\t"), strings.HasPrefix(l, "FAIL "),
		strings.HasPrefix(l, "panic:"):
		return true
	case pytestSummaryRe.MatchString(l) && (strings.Contains(l, " failed") || strings.Contains(l, " error")):
		return true
	case jestTestsRe.MatchString(l) && failedLowerRe.MatchString(l):
		return true
	case failingRe.MatchString(l):
		return true
	case strings.Contains(l, "test result: FAILED"):
		return true
	case strings.Contains(l, "BUILD FAILURE"), strings.Contains(l, "BUILD FAILED"):
		return true
	}
	return failedWordRe.MatchString(l) && strings.Contains(strings.ToLower(l), "test")
}

// tapFailing is the "# fail N" line of a TAP summary with N above 0.
func tapFailing(l string) bool {
	m := tapFailRe.FindStringSubmatch(l)
	if m == nil {
		return false
	}
	n, _ := strconv.Atoi(m[1])
	return n > 0
}

func passLine(l string) bool {
	switch {
	// A TAP line ("ok 1 - name") says one test passed, not that the run did.
	case len(l) > 3 && strings.HasPrefix(l, "ok ") && l[3] >= '0' && l[3] <= '9':
		return false
	case strings.HasPrefix(l, "ok") && len(l) > 2 && (l[2] == ' ' || l[2] == '\t'),
		strings.HasPrefix(l, "PASS"):
		return true
	case pytestSummaryRe.MatchString(l) && strings.Contains(l, " passed"):
		return true
	case jestTestsRe.MatchString(strings.TrimLeft(l, " \t")) && passedLowerRe.MatchString(l):
		return true
	case strings.Contains(l, "test result: ok"):
		return true
	}
	return strings.Contains(l, "BUILD SUCCESS")
}

// testIsLast reports whether the last thing the command runs is a test
// command: the last segment's last pipe stage matches a test pattern. Then the
// exit code of the whole command is the test's own.
func testIsLast(command string) bool {
	segs := SplitSegments(command)
	if len(segs) == 0 {
		return false
	}
	stages := PipeStages(segs[len(segs)-1])
	return IsTestRun(stages[len(stages)-1], DefaultTestPatterns)
}
