# Demo video script

Limit 3:00. Target 2:50. Six clips, joined in iMovie. About 430 words of
speech, so speak at an easy pace and don't rush.

## What the video has to get across

Someone who has never heard of Tell-Tale should know, by 0:30:

1. **The problem.** AI coding agents say "done" without proving the code works.
2. **What Tell-Tale is.** A free tool that runs on your own machine next to
   Kiro. It records what the agent does and checks one thing: after the last
   change to the code, did the tests run and pass?
3. **What you get.** A verdict (green VERIFIED or red UNVERIFIED), a nudge
   that sends the agent back to test when it tries to quit early, and a replay
   of the whole session in your browser.

Everything after 0:30 shows those three things happening for real.

## Setup (before recording)

```sh
rm -rf /tmp/mathx-demo && cp -R ~/Projects/telltale/docs/demo/mathx-demo /tmp/mathx-demo
cd /tmp/mathx-demo && git init -q && git add -A && git commit -qm "median with a bug"
go clean -testcache   # so Kiro's test run is a real one, not "(cached)"
clear && go test ./...
```

- Terminal on the left (font 18 pt or larger), browser on the right (zoom 110%).
- Close other tabs, hide bookmarks, turn on Do Not Disturb.
- Have the live demo open in a second browser tab:
  https://jacoboi33.github.io/telltale/?sample=caught

## Clip 1: what Tell-Tale is (0:00 to 0:30)

| Do | Say |
|---|---|
| Browser, live demo tab: the green VERIFIED stamp and the heartbeat strip. | "When an AI coding agent tells you it's done, how do you know it actually tested anything? Usually you don't." |
| Hover slowly along the heartbeat strip. | "Tell-Tale is a free tool that runs next to Kiro on your own machine. It records everything the agent does, and it checks one thing: after the last change to the code, did the tests run, and did they pass?" |
| Point at the stamp. | "If yes, you get Verified. If not, Unverified. And if the agent tries to finish without testing, Tell-Tale tells it to go back and run the tests. Let me show you." |

## Clip 2: set it up (0:30 to 0:45)

| Do | Say |
|---|---|
| Terminal: the failing `go test` output is on screen. | "Here's a small Go project with a bug and a failing test." |
| Type `telltale init`. It prints three next steps. | "One command sets Tell-Tale up. Nothing leaves my machine." |
| Type `telltale open`. The browser shows "Nothing recorded yet". | "And this page will follow the session live." |

## Clip 3: the catch, live (0:45 to 1:40)

Keep both windows in the shot the whole time. This is the clip that matters most.

| Do | Say |
|---|---|
| In a second terminal tab: `kiro-cli chat`. Paste: `Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.` | "I ask Kiro for the fix, and I tell it to just make the edit." |
| Approve the edit. Beats appear on the page and the stamp turns red: UNVERIFIED. | "Kiro edits the file, and the page turns red right away. The code changed, and nothing shows it works." |
| Kiro tries to finish. A heart appears on the strip. Kiro asks to run `go test ./...`: approve it. | "Now Kiro tries to finish. That heart is Tell-Tale speaking up. It told Kiro there's an untested change. So Kiro runs the tests." |
| The tests pass. The stamp turns green: VERIFIED, "caught at the door". | "They pass. Verified. I didn't ask Kiro to test, and I didn't reload the page. Tell-Tale caught it." |

## Clip 4: the replay (1:40 to 2:05)

| Do | Say |
|---|---|
| Quit Kiro. Click the amber beat (the edit). | "Every beat is something Kiro did. Here's the edit, with its diff." |
| Click the heart. | "Here's the exact message Kiro got when it tried to stop." |
| Click the green spike. | "And here's the test run that answered it, with its real output. Tell-Tale doesn't run anything again. It's a replay." |

## Clip 5: when it stays red (2:05 to 2:30)

Switch to the live demo tab.

| Do | Say |
|---|---|
| Choose the sample "Said done, never tested". Red stamp. Point at "To get this verified". | "Here Kiro changed the code and stopped without testing. Unverified. The page tells you what to ask Kiro next." |
| Click "Copy prompt". It says "Copied". | "Copy it, paste it into Kiro, and the page goes green when the tests pass." |
| Choose "Fixed and proven", click step 3. | "Tell-Tale reads what the tests printed, so an exit code can't fool it. Tonight, in one of my own projects, it caught two failing tests that still reported an exit code of zero." |

## Clip 6: built with Kiro, and the close (2:30 to 2:50)

| Do | Say |
|---|---|
| GitHub repo, the `.kiro` folder. Open `specs/recorder-and-verdict/tasks.md` and scroll. | "Kiro built this, from four specs and more than a hundred tasks, each one a commit. Tell-Tale even recorded Kiro building Tell-Tale." |
| Back to the live demo, "Caught at the door". | "Tell-Tale. The agent said it was done. Here's what actually happened." |
| Hold 3 seconds on a card with github.com/jacoboi33/telltale and jacoboi33.github.io/telltale | (silence) |

## If a take goes differently

Rehearsed on Dec 3 with this exact prompt: in four of five runs Kiro edited,
tried to stop, Tell-Tale spoke, and Kiro ran the tests (green).

- **Kiro runs the tests by itself before trying to stop.** There is no heart,
  but the page still goes red, then green. Keep it if you like, or reset and go
  again (stop `telltale open` with Ctrl+C first):
  `cd /tmp/mathx-demo && git checkout -- . && rm -rf .telltale .kiro && go clean -testcache && clear && go test ./...`
- **Kiro refuses to run the tests after Tell-Tale speaks.** The page stays red
  and shows "To get this verified": click Copy prompt, paste it into Kiro, and
  narrate that instead. That is an honest take too.
- **Kiro asks you to trust all tools at start-up.** Say no, and approve each
  tool call by hand; it reads better on camera.
