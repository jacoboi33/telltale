package norm

import (
	"path"
	"regexp"
	"sort"
	"strings"
)

// Check is one segment of a command that is a check: a test run, or a build,
// lint or type-check command. Whether a check passed is not decided here.
type Check struct {
	// Tool names what was run: "go test", "go vet", "gofmt -l", "node --test",
	// "npm run build". Two checks of one tool can answer each other.
	Tool string
	// Test is true for a test run.
	Test bool
	// Targets are the paths, packages or files the check was pointed at, cleaned:
	// "./internal/rules/..." is "internal/rules", "./..." is "". No target
	// means the tool's default, which is taken as the whole project.
	Targets []string
	// Narrow lists the flags that make a run cover less (go test -run X,
	// pytest -k X, -short), sorted. "" means the run is not narrowed.
	Narrow string
	// Lists is true for `gofmt -l`: any output it prints is a finding.
	Lists bool

	text string // the segment without pipe tail and redirections
}

type checkTool struct {
	prefix []string
	tool   string
	test   bool
}

var checkTools = buildCheckTools()

func buildCheckTools() []checkTool {
	var t []checkTool
	add := func(test bool, tool string, prefix ...string) {
		t = append(t, checkTool{prefix: prefix, tool: tool, test: test})
	}
	for _, sub := range []string{"test", "build", "vet"} {
		add(sub == "test", "go "+sub, "go", sub)
	}
	add(false, "golangci-lint", "golangci-lint")
	add(false, "tsc", "tsc")
	add(false, "eslint", "eslint")
	for _, m := range []string{"npm", "pnpm", "yarn"} {
		for _, s := range []string{"build", "lint", "typecheck"} {
			add(false, m+" run "+s, m, "run", s)
		}
		add(true, m+" test", m, "test")
	}
	for _, s := range []string{"build", "check", "clippy"} {
		add(false, "cargo "+s, "cargo", s)
	}
	add(true, "cargo test", "cargo", "test")
	add(false, "ruff", "ruff")
	add(false, "mypy", "mypy")
	add(false, "mvn compile", "mvn", "compile")
	add(true, "mvn test", "mvn", "test")
	add(false, "gradle build", "gradle", "build")
	add(true, "gradle test", "gradle", "test")
	add(false, "make build", "make", "build")
	add(true, "make test", "make", "test")
	add(true, "make check", "make", "check")
	add(true, "pytest", "pytest")
	add(true, "pytest", "python", "-m", "pytest")
	add(true, "pytest", "python3", "-m", "pytest")
	add(true, "node --test", "node", "--test")
	add(false, "gofmt -l", "gofmt")
	return t
}

var envAssignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)

var (
	narrowFlags = map[string]bool{"-run": true, "-k": true, "-m": true, "-short": true, "-tags": true, "--grep": true, "--test-name-pattern": true}
	valueFlags  = map[string]bool{
		"-run": true, "-k": true, "-m": true, "-tags": true, "--grep": true, "--test-name-pattern": true,
		"-timeout": true, "-count": true, "-p": true, "-parallel": true, "-o": true, "-c": true,
		"-config": true, "--config": true, "-project": true, "--project": true, "-coverprofile": true,
		"-bench": true, "-benchtime": true, "-ldflags": true, "-gcflags": true, "-mod": true, "-cpu": true,
		"-r": true, "-e": true, "--max-warnings": true, "-f": true, "--file": true,
	}
)

// Checks lists the checks a command line runs, one per segment that is a
// check, in order. A segment is a check when it starts with a known tool (after
// environment assignments, time and npx), so `echo "go test:"` is none.
func Checks(command string) []Check { return ChecksIn(command, "") }

// ChecksIn is Checks for a command run in the project directory project ("" when
// unknown). A `cd <dir>` segment moves the directory for the segments after it, and
// targets are made relative to project, so `cd internal/viewer && node --test .` and
// `node --test internal/viewer/` point at the same place. A check with no target
// run inside a directory points at that directory.
func ChecksIn(command, project string) []Check {
	var out []Check
	dir := ""
	for _, s := range SplitSegments(command) {
		if w := words(s); len(w) == 2 && w[0] == "cd" {
			dir = resolveDir(dir, strings.Trim(w[1], `'"`), project)
			continue
		}
		c, ok := checkOf(s)
		if !ok {
			continue
		}
		for i, t := range c.Targets {
			c.Targets[i] = inDir(dir, t, project)
		}
		if len(c.Targets) == 0 && dir != "" {
			c.Targets = []string{dir}
		}
		out = append(out, c)
	}
	return out
}

// resolveDir is the directory after `cd arg` from dir, relative to project when it lies
// inside it, "" for the project itself. A directory that cannot be known ("-", "$X", "~")
// is kept as written, so it matches nothing but itself.
func resolveDir(dir, arg, project string) string {
	if arg == "" || strings.ContainsAny(arg, "$`~") || arg == "-" {
		return "?" + arg
	}
	if strings.HasPrefix(dir, "?") {
		return dir
	}
	if !path.IsAbs(arg) {
		arg = path.Join(dir, arg)
	}
	return relativeTo(arg, project)
}

func inDir(dir, target, project string) string {
	if target == "" {
		return dir
	}
	if path.IsAbs(target) {
		return relativeTo(target, project)
	}
	return path.Join(dir, target)
}

// relativeTo makes an absolute path relative to project when it lies inside it ("" for
// project itself) and returns it cleaned otherwise.
func relativeTo(p, project string) string {
	p = path.Clean(p)
	project = strings.TrimRight(project, "/")
	switch {
	case project == "" || !path.IsAbs(p):
		return strings.TrimPrefix(p, "./")
	case p == project:
		return ""
	case strings.HasPrefix(p, project+"/"):
		return p[len(project)+1:]
	}
	return p
}

// testCheck is checkOf for a segment that is a test run.
func testCheck(seg string) (Check, bool) {
	c, ok := checkOf(seg)
	return c, ok && c.Test
}

func checkOf(seg string) (Check, bool) {
	text := withoutRedirections(PipeStages(seg)[0])
	w := words(text)
	for len(w) > 0 && (envAssignment.MatchString(w[0]) || w[0] == "time" || w[0] == "npx") {
		w = w[1:]
	}
	if len(w) == 0 {
		return Check{}, false
	}
	lower := make([]string, len(w))
	for i, x := range w {
		lower[i] = strings.ToLower(x)
	}
	switch base := path.Base(lower[0]); base {
	case "gradlew":
		lower[0] = "gradle"
	case "mvnw":
		lower[0] = "mvn"
	default:
		lower[0] = base
	}
	for _, ct := range checkTools {
		if len(lower) < len(ct.prefix) || !equalWords(lower[:len(ct.prefix)], ct.prefix) {
			continue
		}
		c := Check{Tool: ct.tool, Test: ct.test, text: text}
		c.Targets, c.Narrow, c.Lists = parseArgs(w[len(ct.prefix):])
		if ct.tool == "gofmt -l" && !c.Lists {
			return Check{}, false
		}
		return c, true
	}
	return Check{}, false
}

func equalWords(a, b []string) bool {
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func parseArgs(args []string) (targets []string, narrow string, lists bool) {
	var narrows []string
	for i := 0; i < len(args); i++ {
		a := strings.Trim(args[i], `'"`)
		if a == "-l" {
			lists = true
		}
		if strings.HasPrefix(a, "-") && a != "-" {
			name, val, hasVal := strings.Cut(a, "=")
			if valueFlags[name] && !hasVal && i+1 < len(args) {
				i++
				val = strings.Trim(args[i], `'"`)
			}
			if narrowFlags[name] {
				narrows = append(narrows, name+"="+val)
			}
			continue
		}
		if strings.Contains(a, "=") && !strings.Contains(a, "/") {
			continue // VAR=value for make
		}
		targets = append(targets, normTarget(a))
	}
	sort.Strings(narrows)
	return targets, strings.Join(narrows, ","), lists
}

func normTarget(a string) string {
	t := strings.TrimSuffix(path.Clean(a), "/...")
	if t == "..." || t == "." {
		return ""
	}
	return t
}

// Answers reports whether c, a later passing check, answers a failed check f: the
// same tool and a target that is the same or wider (no target, `./...`, or a
// directory that contains f's target; for node --test and pytest a directory
// answers a file inside it). A narrowed run (-run X, -k X, -short) answers only
// a failed check narrowed the same way.
func (c Check) Answers(f Check) bool {
	if c.Tool != f.Tool || (c.Narrow != "" && c.Narrow != f.Narrow) {
		return false
	}
	if len(c.Targets) == 0 || containsString(c.Targets, "") {
		return true
	}
	if len(f.Targets) == 0 {
		return false
	}
	for _, ft := range f.Targets {
		covered := false
		for _, ct := range c.Targets {
			if ft == ct || strings.HasPrefix(ft, ct+"/") || strings.HasPrefix(ft, ct+"::") {
				covered = true
				break
			}
		}
		if !covered {
			return false
		}
	}
	return true
}

func containsString(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// Text is the segment as written, without its pipe tail and redirections.
func (c Check) Text() string { return c.text }
