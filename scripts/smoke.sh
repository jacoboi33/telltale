#!/usr/bin/env bash
# Runs the built telltale binary against a recorded Kiro session in a temporary
# directory outside the repository. Exits non-zero on the first wrong result.
# Needs: go, jq, perl.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$root/testdata/kiro-3.8.1/stop-exit2-ignored.hooks.jsonl"

fail() { echo "smoke: FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

for tool in go jq perl; do
  command -v "$tool" >/dev/null || fail "$tool is required"
done
[ -f "$fixture" ] || fail "missing fixture $fixture"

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
case "$out" in *sess_5e7667f9-00cc-406a-9ba9-010ac00705cf*UNVERIFIED*) ;; *) fail "sessions line is wrong: $out" ;; esac
ok "sessions: $out"

# 7. sanitized export has the guard event and its message
expect_exit 0 "$bin" export --sanitize --out "$work/export.json"
jq -e '.sanitized == true' "$work/export.json" >/dev/null || fail "export is not marked sanitized"
jq -e '[.events[] | select(.kind == "guard" and (.message | type == "string" and length > 0))] | length == 1' \
  "$work/export.json" >/dev/null || fail "export lacks exactly one guard event with a message"
jq -e '[.events[] | select(.kind != "guard") | .message] | all(. == null)' "$work/export.json" >/dev/null \
  || fail "a non-guard event has a message"
jq -e '.verdict.verdict == "UNVERIFIED"' "$work/export.json" >/dev/null || fail "export verdict is not UNVERIFIED"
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

echo "smoke: PASS"
