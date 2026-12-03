package norm

// DefaultTestPatterns are the case-insensitive substrings that mark a command
// as a test run.
var DefaultTestPatterns = []string{
	"go test", "npm test", "pnpm test", "yarn test", "pytest",
	"cargo test", "mvn test", "gradle test", "make test",
	"node --test", "make check",
}
