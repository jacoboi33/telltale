// Command telltale records Kiro hook events and rules on whether the work was verified.
package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/signal"

	"github.com/jacoboi33/telltale/internal/export"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

// run dispatches a subcommand and returns the process exit code.
func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: telltale <record|stop-guard|verdict|export|init|sessions|open|site|version> ...")
		return 1
	}
	if args[0] == "version" {
		fmt.Fprintln(stdout, export.ToolVersion)
		return 0
	}
	wd, err := os.Getwd()
	if err != nil {
		fmt.Fprintf(stderr, "telltale: cannot find working directory: %v\n", err)
		return 1
	}
	switch args[0] {
	case "record":
		return runRecord(stdin, stderr, wd)
	case "stop-guard":
		return runStopGuard(stdin, stderr, wd)
	case "verdict":
		return runVerdict(args[1:], stdout, stderr, wd)
	case "export":
		return runExport(args[1:], stdout, stderr, wd)
	case "init":
		return runInit(args[1:], stdout, stderr, wd)
	case "sessions":
		return runSessions(args[1:], stdout, stderr, wd)
	case "site":
		return runSiteCmd(args[1:], stdout, stderr)
	case "open":
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
		defer stop()
		return runOpen(ctx, args[1:], stdout, stderr, wd)
	default:
		fmt.Fprintf(stderr, "telltale: unknown command %q\n", args[0])
		return 1
	}
}
