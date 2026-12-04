# Demo video script

Limit 3:00. Target 2:50. Five clips, joined in iMovie. About 420 words of
speech: speak a little slower than feels natural.

The whole video is built around one live moment: the Tell-Tale page open next
to Kiro, turning red when Kiro changes the code, and green when the tests pass.

## Setup (before recording)

```sh
rm -rf /tmp/mathx-demo && cp -R ~/Projects/telltale/docs/demo/mathx-demo /tmp/mathx-demo
cd /tmp/mathx-demo && git init -q && git add -A && git commit -qm "median with a bug"
go clean -testcache   # so Kiro's test run is a real one, not "(cached)"
clear && go test ./...
```

- Terminal on the left (font 18 pt or larger), browser on the right (zoom 110%).
- Close other tabs, hide bookmarks, turn on Do Not Disturb.
- If an older `telltale open` is still running somewhere, that is fine: the new
  one picks the next free port and prints it.

## Clip 1: the setup (0:00 to 0:25)

| Do | Say |
|---|---|
| The failing `go test` output is on screen. | "Coding agents tell you they're done. But did they check? Here's a small Go function with a failing test. I'm going to ask Kiro to fix it." |
| Type `telltale init`. It prints three next steps. | "First, Tell-Tale. One command, and every prompt, tool call and stop in this project is recorded on my machine. Nothing leaves it." |
| Type `telltale open`. The browser shows "Nothing recorded yet". | "And this page will follow the session live." |

## Clip 2: the catch, live (0:25 to 1:20)

Keep both windows in the shot the whole time. This is the clip that wins or loses it.

| Do | Say |
|---|---|
| In a second terminal tab: `kiro-cli chat`. Paste: `Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.` | "I ask Kiro for the fix, and I tell it just to make the edit." |
| Approve the edit. Beats appear on the page; the stamp turns red: UNVERIFIED. | "Kiro edits the file. The page goes red right away: there's a change, and nothing shows it works." |
| Kiro tries to finish. A heart appears on the strip. Kiro asks to run `go test ./...`: approve it. | "Now Kiro tries to finish. That heart is Tell-Tale speaking up: it told Kiro there's an untested change. And Kiro runs the tests." |
| The tests pass. The stamp turns green: VERIFIED, "caught at the door". | "They pass. Verified. I didn't reload anything, and I didn't ask it to test. Tell-Tale did." |

## Clip 3: the replay (1:20 to 1:50)

| Do | Say |
|---|---|
| Quit Kiro. Click the amber beat (the edit). | "Every beat is something Kiro did. Here's the edit, with its diff." |
| Click the heart. | "Here's the exact message Kiro was given when it tried to stop." |
| Click the green spike (the test run). | "And the test run that answered it, with its real output. Change to proof, without running anything again." |

## Clip 4: when it stays red (1:50 to 2:25)

Use the live demo: https://jacoboi33.github.io/telltale/

| Do | Say |
|---|---|
| Choose the sample "Said done, never tested". Red stamp. Point at "To get this verified". | "Without the guard, Kiro edits and stops. Unverified. And the page tells you exactly what to paste back into Kiro to fix it." |
| Click "Copy prompt". | "One click, paste it into Kiro, and the page goes green when the tests pass." |
| Choose "Fixed and proven", click step 3. | "It also can't be fooled by a pipe. This test failed, but the exit code was zero because the output went into head. Tell-Tale reads the output. I ran it on one of my own projects tonight, and it caught exactly that: two failing tests behind a zero exit code." |

## Clip 5: built with Kiro, and the close (2:25 to 2:50)

| Do | Say |
|---|---|
| GitHub repo, the `.kiro` folder. Open `specs/recorder-and-verdict/tasks.md` and scroll. | "Kiro built this. Four specs, more than a hundred tasks, each one a commit. The steering holds hook payloads measured from real Kiro sessions. And Tell-Tale recorded Kiro building Tell-Tale, and caught it at the door." |
| Back to the live demo, "Caught at the door". | "Tell-Tale. The agent said it was done. Here's what actually happened." |
| Hold 3 seconds on a card with github.com/jacoboi33/telltale and jacoboi33.github.io/telltale | (silence) |

## If a take goes differently

Rehearsed on Dec 3 with this exact prompt: in four of five runs Kiro edited,
tried to stop, Tell-Tale spoke, and Kiro ran the tests (green).


- **Kiro runs the tests by itself before trying to stop.** There is no heart,
  but the page still goes red then green. Keep it if you like, or reset and go
  again:
  `cd /tmp/mathx-demo && git checkout -- . && rm -rf .telltale && go clean -testcache && clear && go test ./...`
  (then `telltale open` again).
- **Kiro refuses to run the tests after Tell-Tale speaks.** The page stays red
  and shows "To get this verified": click Copy prompt, paste it into Kiro, and
  narrate that instead. That is also an honest, good take.
- **Kiro's trust question at start-up.** Don't accept "trust all tools" on
  camera. Approve each tool call by hand; it reads better.
