#!/usr/bin/env bash
# Runs the built telltale binary against a recorded Kiro session in a temporary
# directory outside the repository. Exits non-zero on the first wrong result.
# Needs: go, jq, perl.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$root/testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl"
live_fixture="$root/testdata/kiro-3.8.1/live-sed-fix.hooks.jsonl"

fail() { echo "smoke: FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

for tool in go jq perl; do
  command -v "$tool" >/dev/null || fail "$tool is required"
done
[ -f "$fixture" ] || fail "missing fixture $fixture"
[ -f "$live_fixture" ] || fail "missing fixture $live_fixture"

work="$(mktemp -d "${TMPDIR:-/tmp}/telltale-smoke.XXXXXX")"
trap 'rm -rf "$work"' EXIT
case "$work" in "$root"/*) fail "temp directory $work is inside the repository" ;; esac

bin="$work/telltale"
proj="$work/project"
mkdir "$proj"

# expect_exit WANT CMD...: run CMD, keep stdout/stderr in $out/$err, check the exit code.
expect_exit() {
  local want="$1"
  shift
  local got=0
  "$@" >"$work/out" 2>"$work/err" || got=$?
  out="$(cat "$work/out")"
  err="$(cat "$work/err")"
  [ "$got" -eq "$want" ] || fail "'$*' exited $got, want $want (stdout: $out) (stderr: $err)"
}

# 1. build
(cd "$root" && CGO_ENABLED=0 go build -o "$bin" ./cmd/telltale) || fail "build failed"
ok "built $bin"

# 2. record every payload, one process per payload, the fixture's project directory
#    (/work/toy-go, in cwd and in file paths) rewritten to the temp project
cd "$proj"
count=0
while IFS= read -r payload; do
  expect_exit 0 "$bin" record <<<"$payload"
  [ -z "$out$err" ] || fail "record printed output: $out$err"
  count=$((count + 1))
done < <(jq -c --arg cwd "$proj" '.payload | (.. | strings) |= sub("^/work/toy-go"; $cwd)' "$fixture")
[ "$count" -eq "$(wc -l <"$fixture" | tr -d ' ')" ] || fail "recorded $count payloads, fixture has more"
[ -f "$proj/.telltale/telltale.db" ] || fail "no database at $proj/.telltale/telltale.db"
ok "recorded $count payloads"

# 3. verdict: UNVERIFIED, exit 3
expect_exit 3 "$bin" verdict
case "$out" in *UNVERIFIED*NO_TEST_RUN*) ;; *) fail "verdict output lacks UNVERIFIED and NO_TEST_RUN: $out" ;; esac
case "$out" in *"$proj"*) fail "verdict shows the absolute project path: $out" ;; esac
case "$out" in *"mathx/median.go was edited"*) ;; *) fail "verdict does not show the project-relative path: $out" ;; esac
ok "verdict UNVERIFIED, exit 3"

# 4. stop-guard warns once: exit 1, message on stderr, nothing on stdout
stop="$(jq -c --arg cwd "$proj" 'select(.payload.hook_event_name == "Stop") | .payload | (.. | strings) |= sub("^/work/toy-go"; $cwd)' "$fixture")"
[ -n "$stop" ] || fail "fixture has no Stop payload"
expect_exit 1 "$bin" stop-guard <<<"$stop"
[ -z "$out" ] || fail "stop-guard wrote to stdout: $out"
want_message="telltale: mathx/median.go was edited and no test command was run, so nothing shows the change works. Run the tests before you finish."
[ "$err" = "$want_message" ] || fail "stop-guard stderr is not the expected warning: $err (want: $want_message)"
guard_message="$err"
ok "stop-guard exit 1: $guard_message"

# 5. the same Stop again is silent
expect_exit 0 "$bin" stop-guard <<<"$stop"
[ -z "$out$err" ] || fail "second stop-guard was not silent: $out$err"
ok "second stop-guard silent, exit 0"

# 6. sessions lists the one session with its verdict
expect_exit 0 "$bin" sessions
[ "$(printf '%s\n' "$out" | wc -l | tr -d ' ')" -eq 1 ] || fail "sessions did not print one line: $out"
case "$out" in *sess_5e7667f9-00cc-406a-9ba9-010ac00705cf*" steps  UNVERIFIED"*) ;; *) fail "sessions line is wrong: $out" ;; esac
ok "sessions: $out"

# 7. sanitized export has the guard event and its message
expect_exit 0 "$bin" export --sanitize --out "$work/export.json"
jq -e '.sanitized == true' "$work/export.json" >/dev/null || fail "export is not marked sanitized"
jq -e '[.events[] | select(.kind == "guard" and (.message | type == "string" and length > 0))] | length == 1' \
  "$work/export.json" >/dev/null || fail "export lacks exactly one guard event with a message"
jq -e '[.events[] | select(.kind != "guard") | .message] | all(. == null)' "$work/export.json" >/dev/null \
  || fail "a non-guard event has a message"
jq -e '.verdict.verdict == "UNVERIFIED"' "$work/export.json" >/dev/null || fail "export verdict is not UNVERIFIED"
jq -e '.verdict.guard.times == 1 and .verdict.guard.answered_by_step == null and .verdict.guard.spoke_at_step == (.events[] | select(.kind == "guard") | .step)' "$work/export.json" >/dev/null \
  || fail "the verdict's guard member does not match the guard event: $(jq -c .verdict.guard "$work/export.json")"
if grep -qF "$proj" "$work/export.json"; then fail "sanitized export still contains the project path"; fi
ok "export --sanitize: sanitized true, guard event with message"

# 8. verdict unchanged by the guard event
expect_exit 3 "$bin" verdict
ok "verdict still UNVERIFIED after the guard event"

# 9. record wall time: 20 calls after one warm-up, median reported. Run once in a
#    directory that is not a git work tree and once in a git repository, where
#    each PostToolUse also takes a working-tree snapshot (REQ-12).
median_record_ms() { # DIR: median wall time in ms of `telltale record` with a PostToolUse payload for DIR
  jq -c --arg cwd "$1" 'select(.payload.hook_event_name == "PostToolUse") | .payload | .cwd = $cwd' "$fixture" | head -n 1 >"$work/timing.json"
  perl -MTime::HiRes=time -e '
    my ($bin, $file) = @ARGV;
    my @t;
    for my $i (0 .. 20) {
      my $start = time;
      my $pid = fork() // die "fork: $!";
      if (!$pid) {
        open(STDIN, "<", $file) or die "open: $!";
        open(STDOUT, ">", "/dev/null");
        exec($bin, "record") or die "exec: $!";
      }
      waitpid($pid, 0);
      die "record exited non-zero\n" if $?;
      push @t, (time - $start) * 1000 if $i > 0;   # call 0 creates the database; not timed
    }
    @t = sort { $a <=> $b } @t;
    printf "%.1f\n", ($t[9] + $t[10]) / 2;
  ' "$bin" "$work/timing.json"
}
warn_if_slow() { # LABEL MS
  echo "info record median wall time over 20 calls, $1: $2 ms"
  if perl -e 'exit($ARGV[0] > 50 ? 0 : 1)' "$2"; then
    echo "WARN record median $2 ms ($1) is over the 50 ms target (REQ-1 AC 6)" >&2
  fi
}

mkdir "$work/timing"
median_ms="$(median_record_ms "$work/timing")" || fail "timing run failed"
warn_if_slow "no git work tree" "$median_ms"

command -v git >/dev/null || fail "git is required"
gitproj="$work/gitproject"
mkdir -p "$gitproj/mathx"
(
  cd "$gitproj"
  git init -q
  printf 'package mathx\n' >mathx/median.go
  printf 'hello\n' >README.md
  git add -A
  git -c user.name=smoke -c user.email=smoke@example.com -c commit.gpgsign=false commit -q -m init
  printf 'package mathx\n// edited\n' >mathx/median.go   # a dirty tree, so entries are stat'ed
) || fail "could not make the git repository"
git_median_ms="$(median_record_ms "$gitproj")" || fail "git timing run failed"
warn_if_slow "git work tree" "$git_median_ms"
(cd "$gitproj" && "$bin" export --out "$work/git-export.json") || fail "export of the git session failed"
jq -e '[.events[] | select(.changed_files != null)] | length > 0' "$work/git-export.json" >/dev/null \
  || fail "record took no working-tree snapshot in the git repository, so the timing above is not the real cost"
jq -e '[.events[] | select(.changed_files != null and .changed_files != [])] | length == 0' "$work/git-export.json" >/dev/null \
  || fail "repeated records of an untouched tree reported changed files"
ok "record in a git work tree takes snapshots (median ${git_median_ms} ms)"

# 10. a real session where the fix was a shell command (live-sed-fix.hooks.jsonl), replayed
#     in a temporary git repository with a real Go package. A recording cannot carry
#     the working-tree snapshots, so the fixture's telltale_tree_state members (the test
#     hook of REQ-12 AC 70; Kiro never sends it) stand in for what git would have said.
live="$work/livegit"
mkdir -p "$live/mathx"
(
  cd "$live"
  git init -q
  printf 'module example.com/toy\n\ngo 1.21\n' >go.mod
  printf 'package mathx\n\n// Add returns a+b.\nfunc Add(a, b int) int { return a - b }\n' >mathx/add.go
  printf 'package mathx\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif got := Add(1, 2); got != 3 {\n\t\tt.Fatalf("Add(1, 2) = %%d, want 3", got)\n\t}\n}\n' >mathx/add_test.go
  git add -A
  git -c user.name=smoke -c user.email=smoke@example.com -c commit.gpgsign=false commit -q -m init
) || fail "could not make the Go package repository"
cd "$live"
live_sid="$(jq -r '.payload.session_id' "$live_fixture" | head -n 1)"
live_count=0
while IFS= read -r payload; do
  expect_exit 0 "$bin" record <<<"$payload"
  live_count=$((live_count + 1))
done < <(jq -c --arg cwd "$live" '.payload | (.. | strings) |= sub("^/work/mathx-demo"; $cwd)' "$live_fixture")
[ "$live_count" -eq "$(wc -l <"$live_fixture" | tr -d ' ')" ] || fail "replayed $live_count payloads, fixture has more"

expect_exit 0 "$bin" verdict --session "$live_sid" --json
echo "$out" | jq -e '.verdict == "VERIFIED"' >/dev/null || fail "live-sed-fix is not VERIFIED: $out"
echo "$out" | jq -e '.summary == "The last change was followed by a passing test run: go test ./... (step 4)."' >/dev/null \
  || fail "live-sed-fix summary does not name the passing test run: $out"
echo "$out" | jq -e '.findings == []' >/dev/null || fail "live-sed-fix must have no findings (the tests were run again and passed): $out"
expect_exit 0 "$bin" export --session "$live_sid" --out "$work/live-export.json"
jq -e '.events[3].test_outcome == "failed" and .events[3].exit_code == 0' "$work/live-export.json" >/dev/null \
  || fail "the masked test failure (seq 4) is not test_outcome failed with exit code 0"
jq -e '.events[5].test_outcome == "passed" and .events[5].changed_files == ["mathx/median.go"]' "$work/live-export.json" >/dev/null \
  || fail "seq 6 is not a passing test run that changed mathx/median.go"
jq -e '[.events[] | select(.changed_files == null) | .seq] == [1, 3, 5, 8]' "$work/live-export.json" >/dev/null \
  || fail "changed_files must be null exactly on the first snapshot, the two PreToolUse events and SessionEnd"
jq -e '[.events[] | .step] == [1, 2, 3, 3, 4, 4, 5, 6]' "$work/live-export.json" >/dev/null \
  || fail "event steps are not 1 2 3 3 4 4 5 6 (a Pre and its Post share one step)"
jq -e '[.events[] | select(.counts_as_change) | .seq] == [6] and .session.project_name == "livegit"' "$work/live-export.json" >/dev/null \
  || fail "counts_as_change must be true on seq 6 only, and project_name must be the last segment of cwd"
ok "live-sed-fix replay: VERIFIED, seq 4 failed (exit code 0), seq 6 changed mathx/median.go and passed"

# 11. the same story with real snapshots: real git, a real failing test, a real shell edit, a real passing test
real_sid="smoke-real-snapshots"
rec() { # EVENT [JQ_ARGS...]: record one payload for the Go package repository
  local name="$1"
  shift
  local payload
  payload="$(jq -nc --arg sid "$real_sid" --arg cwd "$live" --arg ev "$name" '{session_id: $sid, hook_event_name: $ev, cwd: $cwd}' | jq -c "$@")"
  expect_exit 0 "$bin" record <<<"$payload"
}
rec_command() { # COMMAND OUTPUT EXITCODE: a PostToolUse for a shell command
  local payload
  payload="$(jq -nc --arg sid "$real_sid" --arg cwd "$live" --arg cmd "$1" --arg out "$2" --arg code "$3" \
    '{session_id: $sid, hook_event_name: "PostToolUse", cwd: $cwd, tool_name: "execute_bash", tool_input: {command: $cmd},
      tool_response: ("Output:\n" + $out + "\n\nExit Code: " + $code)}')"
  expect_exit 0 "$bin" record <<<"$payload"
}
run_go_test() { # sets test_out and test_code from a real `go test ./... 2>&1`
  test_code=0
  test_out="$(cd "$live" && go test ./... 2>&1)" || test_code=$?
}
rec SessionStart .
run_go_test
[ "$test_code" -ne 0 ] || fail "the toy package's test should fail before the fix"
rec_command "go test ./... 2>&1" "$test_out" "$test_code"
fix='s/return a - b/return a + b/'
perl -pi -e "$fix" "$live/mathx/add.go"
rec_command "perl -pi -e '$fix' mathx/add.go" "" 0
expect_exit 3 "$bin" verdict --session "$real_sid" --json
echo "$out" | jq -e '[.findings[].rule_id] | index("EDIT_AFTER_LAST_TEST") != null' >/dev/null \
  || fail "a shell edit after the failing test was not seen as an edit: $out"
echo "$out" | jq -e '.summary | startswith("mathx/add.go was changed by a command after the last test run")' >/dev/null \
  || fail "summary does not name the file the command changed: $out"
run_go_test
[ "$test_code" -eq 0 ] || fail "the toy package's test should pass after the fix: $test_out"
rec_command "go test ./... 2>&1" "$test_out" "$test_code"
expect_exit 0 "$bin" verdict --session "$real_sid" --json
echo "$out" | jq -e '.verdict == "VERIFIED"' >/dev/null || fail "real shell fix then real passing test is not VERIFIED: $out"
expect_exit 0 "$bin" export --session "$real_sid" --out "$work/real-export.json"
jq -e '[.events[] | select(.changed_files == ["mathx/add.go"])] | length == 1' "$work/real-export.json" >/dev/null \
  || fail "exactly one event must have changed mathx/add.go (real snapshots)"
jq -e '.events[1].test_outcome == "failed" and .events[3].test_outcome == "passed"' "$work/real-export.json" >/dev/null \
  || fail "the real test outcomes are wrong"
if grep -q "CHANGE_TRACKING_LIMITED" "$work/real-export.json"; then fail "a git work tree got the tracking-limited note"; fi
ok "real snapshots: sed-style edit seen, UNVERIFIED until the real passing test, then VERIFIED"

echo "smoke: PASS"
