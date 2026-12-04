# Demo video script

Limit 3:00. Target 2:45. Four clips, joined afterwards. The lines are about 400 words;
speak a little slower than feels natural. Record at 1920×1080. No music unless you own it.

## Setup (before recording)

```sh
rm -rf /tmp/mathx-demo && cp -R ~/Projects/telltale/docs/demo/mathx-demo /tmp/mathx-demo
cd /tmp/mathx-demo && git init -q && git add -A && git commit -qm "median with a bug"
clear && go test ./...
```

- Terminal on the left, font 18 pt or larger. Browser on the right, zoom 110%.
- Close other tabs, hide bookmarks, turn on Do Not Disturb.
- Leave the failing test output on screen. That is the first frame.

## Clip 1: the catch, live (0:00 to 1:15)

| Do | Say |
|---|---|
| Nothing. The failing `go test` output is on screen. | "Coding agents tell you they're done. But did they check? This is a small Go function with a failing test. I'm going to ask Kiro to fix it." |
| Type `telltale init` | "First, Tell-Tale. One command writes a Kiro hook file. From now on, every prompt, tool call and stop in this project is recorded on my machine. Nothing leaves it." |
| Type `kiro-cli chat`, then paste: `Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.` Approve the edit when Kiro asks. | "Kiro reads the file and makes the edit." |
| Kiro says it did not run the tests, then asks to run `go test ./...`. Approve it. Tests pass. | "It says it's done, and that it didn't run the tests. And then it runs them anyway. I didn't ask for that. Tell-Tale did. Kiro tried to stop, Tell-Tale saw a change with no test after it, and told the agent." |
| Quit Kiro. Type `telltale verdict` | "The verdict comes from fixed rules over what was recorded. Verified: the last change was followed by a passing test run." |

## Clip 2: the replay (1:15 to 1:55)

| Do | Say |
|---|---|
| Type `telltale open`. The browser shows the stamp and the strip. | "And here is the whole session. Every step Kiro took is a beat on this strip." |
| Click the amber beat (the edit). | "The edit, with its diff." |
| Click the heart. | "Here Kiro tried to stop. This is the tell-tale heart: the exact message the agent was given." |
| Click the green spike (the test run). | "And the test run that answered it, with its real output. I can go from change to proof without running anything again." |

## Clip 3: two more sessions (1:55 to 2:25)

Use the live demo for this clip: https://jacoboi33.github.io/telltale/

| Do | Say |
|---|---|
| Choose the sample "Said done, never tested". Red stamp. | "Same task, guard turned off. Kiro edited and stopped. Unverified, and the heart is still beating." |
| Choose "Fixed and proven". Click step 3. | "One more. This test failed, but the command's exit code was zero, because the output was piped into head. Tell-Tale reads the result from the output, so it isn't fooled. And the fix was made with sed, not an edit tool. It sees that too." |

## Clip 4: built with Kiro, and the close (2:25 to 2:50)

| Do | Say |
|---|---|
| GitHub repo, the `.kiro` folder. Open `specs/recorder-and-verdict/tasks.md` and scroll. Then `steering/kiro-hook-payloads.md`. | "Kiro built this. Four specs, more than a hundred tasks, each one a commit. The steering holds hook payloads measured from real Kiro sessions. And once the recorder worked, I turned it on in its own repo. Tell-Tale recorded Kiro building Tell-Tale, and caught it at the door." |
| Back to the viewer on the red UNVERIFIED sample. | "Tell-Tale. The agent said it was done. Here's what actually happened." |
| Hold 3 seconds on a card with the two addresses: github.com/jacoboi33/telltale and jacoboi33.github.io/telltale | (silence) |

## If a take goes differently

- **Kiro runs the tests by itself before stopping.** Then there is no heart on
  the strip. Reset and go again:
  `cd /tmp/mathx-demo && git checkout -- . && rm -rf .telltale && clear && go test ./...`
- **Kiro refuses to run the tests after Tell-Tale speaks.** Reset and go again.
  If it keeps happening, record clip 1 up to the edit, then narrate clip 2 over
  the "Caught at the door" sample on the live demo. It shows the same moment.
- **Kiro's trust question at start-up.** Do not accept "trust all tools" on
  camera. Approve each tool call by hand; it reads better.
