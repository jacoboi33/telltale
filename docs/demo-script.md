# Demo video script

Target length 2:45. The limit is 3:00; judges are not required to watch past it.
Record at 1920×1080, terminal font at 18 pt or larger, browser zoom 110%.
No music unless you own it. Keep other apps, bookmarks and tabs off screen.

## Before you press record

```sh
cd ~/Projects/telltale && make install      # puts `telltale` on your PATH
rm -rf /tmp/mathx-demo && cp -R docs/demo/mathx-demo /tmp/mathx-demo
cd /tmp/mathx-demo && git init -q && git add -A && git commit -qm "median with a bug"
go test ./...                                # shows the failing test: leave it on screen
```

Two windows: a terminal in `/tmp/mathx-demo` (left) and a browser (right).

## Shots

| Time | On screen | Say |
|---|---|---|
| 0:00 | Terminal. The failing `go test ./...` output. | "Coding agents tell you they're done. This is a small Go function with a failing test. I'll ask Kiro to fix it, and I'll tell it not to bother testing." |
| 0:12 | Type `telltale init`. Two lines print. `cat .kiro/hooks/telltale.json` briefly. | "First, Tell-Tale. One command writes a Kiro hook file. From now on every prompt, tool call and stop in this project is recorded on my machine. Nothing leaves it." |
| 0:28 | `kiro-cli chat`. Type: *Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.* Approve the edit. | "Kiro reads the file and makes the edit." |
| 0:45 | Kiro prints "I didn't run the tests", then asks to run `go test ./...` by itself. Approve it. Tests pass. | "It says it's done, and that it didn't run the tests. Then it runs them anyway. I didn't ask for that. Tell-Tale did: Kiro's Stop hook fired, Tell-Tale saw a change with no test run after it, and told the agent." |
| 1:05 | Quit Kiro. Type `telltale verdict`. | "The verdict is a fixed set of rules over what was recorded. Verified: the last change was followed by a passing test run." |
| 1:15 | Type `telltale open`. Browser shows the stamp and the heartbeat strip. | "And here is the session. Every step Kiro took is a beat on this strip." |
| 1:25 | Click the amber beat (the edit). The diff shows. | "The edit, with its diff." |
| 1:33 | Click the heart. | "Here Kiro tried to stop. This is the tell-tale heart: the exact message the agent was given." |
| 1:43 | Click the green spike (the test run). Output shows `ok`. | "And the test run that answered it, with its real output. I can go from change to proof without running anything again. Replay is read-only." |
| 1:55 | Switch the sample to "Said done, never tested". Red stamp, the strip keeps beating. | "This is the same task with the guard turned off. Kiro edited and stopped. Unverified, and the heart is still beating." |
| 2:08 | Switch to "Fixed and proven". Click step 3. | "One more. Here the test failed, but the command's exit code was zero because the output was piped into head. Tell-Tale reads the result from the output, so it isn't fooled. And the fix was made with sed, not an edit tool. It sees that too, from the working tree." |
| 2:25 | Editor or GitHub: the `.kiro` folder. Open `specs/recorder-and-verdict/tasks.md`, scroll; then `steering/kiro-hook-payloads.md`. | "Kiro built this. Three specs, sixty-odd tasks, each one a commit. The steering file holds hook payloads I measured from real Kiro sessions, so the spec was written against what Kiro actually sends. A custom agent with its own hooks ran gofmt after every write and the tests before every stop." |
| 2:42 | Back to the viewer, UNVERIFIED sample. | "Tell-Tale. The agent said it was done. Here's what actually happened." |
| 2:48 | End card: repo URL and demo URL. | (silence) |

## Things that can go wrong while recording

- **Kiro runs the tests on its own before stopping.** Then the guard has nothing
  to say and there is no heart on the strip. Reset (`git checkout -- . && rm -rf .telltale`)
  and try again; "Just make the edit." produced the guard moment in both runs tried so far
  (one headless, one in the interactive screen).
- **Kiro declines to run the tests** after the guard speaks ("you told me not to
  run anything"). That happened once, with a prompt that said "Don't run anything".
  The verdict stays UNVERIFIED. It is an honest result and you can keep it, but
  the take above is the stronger one.
- **Kiro's trust dialog.** Don't start Kiro with `--trust-all-tools` on camera;
  approve the three tool calls by hand. It reads better anyway.
