# Demo video script

Limit 3:00. Target 2:50. Six clips, joined in iMovie. About 400 words of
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
| Move the mouse slowly along the heartbeat strip. | "Tell-Tale is a free command-line tool for Kiro. It records every step the agent takes. Each beat here is one step: a prompt, an edit, a command, a test run. Then it checks one thing: after the last change, did the tests run and pass?" |
| Point at the stamp. | "If yes, the session is Verified. If not, Unverified. The name comes from Poe's Tell-Tale Heart, where a beating heart gives the secret away." |

## Clip 2: install it and hook it into Kiro (0:30 to 1:00)

| Do | Say |
|---|---|
| Browser: the README's Install section, the `go install` line, for two seconds. | "You install it with one go install command. One program, no account, no server." |
| Terminal: the failing `go test` output is on screen. | "Here's a small Go project with a bug and a failing test." |
| Type `telltale init`. It prints three next steps. | "In the project I run telltale init once. It adds a Kiro hook file, so Kiro itself runs Tell-Tale at every step: each prompt, each tool, and when it tries to stop. Everything stays on my machine." |
| Type `telltale open`. The browser shows "Nothing recorded yet". | "telltale open shows the session in my browser, and the page follows Kiro live." |

## Clip 3: the catch, live (1:00 to 1:50)

Keep both windows in the shot the whole time. This is the clip that matters most.

| Do | Say |
|---|---|
| In a second terminal tab: `kiro-cli chat`. Paste: `Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.` | "I ask Kiro for the fix, and I tell it to just make the edit, to see whether it tests on its own." |
| Approve the edit. Beats appear on the page and the stamp turns red: UNVERIFIED. | "Kiro edits the file, and the page turns red right away. The code changed, and nothing shows it works." |
| Kiro tries to finish. A heart appears on the strip. Kiro asks to run `go test ./...`: approve it. | "Now Kiro tries to finish. First it checks with Tell-Tale, which answers: there's an untested change, run the tests. That's the heart. And Kiro runs them." |
| The tests pass. The stamp turns green: VERIFIED, "caught at the door". | "They pass. Verified. Tell-Tale calls this caught at the door. I didn't ask Kiro to test, and I didn't reload the page." |

## Clip 4: the replay (1:50 to 2:10)

| Do | Say |
|---|---|
| Quit Kiro. Click the amber beat (the edit). | "Amber beats are changes. Here's the edit, with its diff." |
| Click the heart. | "Here's the exact message Kiro got when it tried to stop." |
| Click the green spike. | "Green is a passing test run, with its real output. Tell-Tale never runs anything again. It's a replay." |

## Clip 5: when it stays red (2:10 to 2:35)

Switch to the live demo tab.

| Do | Say |
|---|---|
| Choose the sample "Said done, never tested". Red stamp. Point at "To get this verified". | "These are saved sessions on the public demo, no install needed. Here Kiro changed the code and quit without testing. Unverified, and the page tells you what to ask Kiro next." |
| Click "Copy prompt". It says "Copied". | "Copy it, paste it into Kiro, and the page goes green when the tests pass." |
| Choose "Fixed and proven", click step 3 (the red test run). | "This test failed, but its command exited with zero because the output was piped. Tell-Tale reads what the tests printed. Tonight it caught exactly that in one of my own projects." |

## Clip 6: built with Kiro, and the close (2:35 to 2:55)

| Do | Say |
|---|---|
| GitHub repo, the `.kiro` folder. Open `specs/recorder-and-verdict/tasks.md` and scroll. | "Kiro built Tell-Tale from specs. They're all in the repo's .kiro folder: four specs and nearly a hundred and fifty tasks." |
| Back to the live demo, "Caught at the door". | "Tell-Tale. The agent said it was done. Here's what actually happened." |
| Hold 3 seconds on a card: "Try it: jacoboi33.github.io/telltale" and "Code: github.com/jacoboi33/telltale". | (silence) |

## If a take goes differently

Rehearsed on Dec 3 with this exact prompt (logs kept locally): in four of five runs Kiro edited,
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
