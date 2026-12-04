# Demo video script

Limit 3:00. Target 2:50. You record six short clips, join them in iMovie, and
upload the result to YouTube. About 400 words of speech, so speak at an easy
pace and don't rush.

How to read this: **DO** lines are actions, **SAY** lines are what you say out
loud. Do them in order. Start each clip's recording, do its steps, stop the
recording. If you stumble, stop and record that clip again; nothing else needs
to be redone.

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

## Part A: get ready (10 minutes, not recorded)

1. **Pick the screen.** Record on one of the two 32-inch monitors (2560×1440),
   whichever you face, not the MacBook screen: the monitors are the same shape
   as a YouTube video, so there are no black bars. Put Terminal and Chrome on
   that monitor and everything else on the other screens.
   Optional, makes everything bigger at once: System Settings > Displays, pick
   that monitor, and choose a larger-text setting (1920×1080 if it's listed).
   Switch it back when you're done.
2. Turn on Do Not Disturb (Control Centre > Focus > Do Not Disturb).
3. Open **Terminal** and make the text big: press **Cmd and +** until it is
   about 20 pt, bigger than feels natural. It will look small in the video.
4. In Terminal, paste these lines and press Return:

   ```sh
   rm -rf /tmp/mathx-demo && cp -R ~/Projects/telltale/docs/demo/mathx-demo /tmp/mathx-demo
   cd /tmp/mathx-demo && git init -q && git add -A && git commit -qm "median with a bug"
   go clean -testcache
   clear && go test ./...
   ```

   You should see a red `FAIL`. Leave it on screen.
5. Open a second Terminal tab (**Cmd+T**) and type `cd /tmp/mathx-demo` and
   Return. Leave it empty. Kiro will run here in clip 3. Switch back to the
   first tab (**Cmd+1**).
6. Open **Chrome**. Close every other tab. Hide the bookmarks bar
   (**Cmd+Shift+B**).
7. In Chrome, open three tabs, in this order:
   - Tab 1: https://jacoboi33.github.io/telltale/?sample=caught
     If a card says "New here? Take the one-minute tour", click **Not now**.
   - Tab 2: https://github.com/jacoboi33/telltale#install
   - Tab 3: leave it empty for now (`telltale open` will open its own tab).

   In each tab, set the zoom to **125%** (**Cmd and +** twice). Chrome remembers
   it per site.
8. Copy the Kiro prompt below into a note (Notes app or TextEdit) so you can
   paste it in clip 3:

   ```
   Fix the even-length bug in mathx/median.go: it should average s[mid-1] and s[mid]. Just make the edit.
   ```

9. Do a 10-second test recording (see "How to record a clip" below), play it
   back, and check that your voice is loud enough and the terminal text is
   readable. Then delete it.

### Two window layouts

The layout changes between clips. Change it while the recorder is stopped.
Each clip starts with a **Layout:** line saying which one to use:

| Clip | Layout |
|---|---|
| 1 what Tell-Tale is | Chrome big |
| 2 install and hook it in | side by side |
| 3 the catch, live | side by side |
| 4 the replay | side by side |
| 5 when it stays red | Chrome big |
| 6 built with Kiro | Chrome big |

- **Side by side:** Terminal on the left half, Chrome on the right half. Hover
  over the green button at the top left of the Terminal window, choose **Tile
  Window to Left of Screen**, then click Chrome to fill the right half.
- **Chrome big:** double-click Chrome's title bar (the empty strip next to the
  tabs) so it fills the screen. Double-click it again to shrink it back, then
  tile it again for side by side.
- Don't use macOS full-screen mode (clicking the green button itself). It moves
  the window to its own space, the switch slides across the recording, and you
  can't show two windows at once.

### How to record a clip

- Start: press **Cmd+Shift+5**, choose **Record Entire Screen** (the button
  with the solid rectangle and the dot), open **Options** and pick your
  microphone (only the first time), then click **Record**. With several
  screens connected, macOS then asks which screen: click the monitor you set up.
- Wait one second before you start talking.
- Stop: click the **stop button** (a square in a circle) in the menu bar at the
  top of the screen. The recording is saved on your Desktop.
- Rename each file right away: `clip1.mov`, `clip2.mov` and so on.

## Part B: record the six clips

### Clip 1: what Tell-Tale is (0:00 to 0:30)

Layout: **Chrome big.**

1. **DO:** Click Chrome **tab 1** (the live demo, green VERIFIED stamp). Start recording.
2. **SAY:** "When an AI coding agent tells you it's done, how do you know it actually tested anything? Usually you don't."
3. **DO:** Move the mouse slowly from left to right along the heartbeat strip (the dark box with the green line).
4. **SAY:** "Tell-Tale is a free command-line tool for Kiro. It records every step the agent takes. Each beat here is one step: a prompt, an edit, a command, a test run. Then it checks one thing: after the last change, did the tests run and pass?"
5. **DO:** Point the mouse at the green VERIFIED stamp at the top.
6. **SAY:** "If yes, the session is Verified. If not, Unverified. The name comes from Poe's Tell-Tale Heart, where a beating heart gives the secret away."
7. **DO:** Stop recording.

### Clip 2: install it and hook it into Kiro (0:30 to 1:00)

Layout: **side by side** (Terminal left, Chrome right).

1. **DO:** Click Chrome **tab 2** (GitHub, scrolled to "Install"). Start recording. Point the mouse at the `go install` line.
2. **SAY:** "You install it with one go install command. One program, no account, no server."
3. **DO:** Click the Terminal window (first tab, the red `FAIL` is showing).
4. **SAY:** "Here's a small Go project with a bug and a failing test."
5. **DO:** Type `telltale init` and press Return. It prints a few lines ending in three next steps.
6. **SAY:** "In the project I run telltale init once. It adds a Kiro hook file, so Kiro itself runs Tell-Tale at every step: each prompt, each tool, and when it tries to stop. Everything stays on my machine."
7. **DO:** Type `telltale open` and press Return. Chrome opens a new tab saying "Nothing recorded yet".
8. **SAY:** "telltale open shows the session in my browser, and the page follows Kiro live."
9. **DO:** Stop recording. Leave `telltale open` running and leave that Chrome tab open. Before clip 3, click that new tab and press **Cmd and +** twice so it is at 125% like the others.

### Clip 3: the catch, live (1:00 to 1:50)

Layout: **side by side**, with Chrome showing the tab `telltale open` opened.
This is the clip that matters most: both windows must be visible the whole
time, so viewers see Kiro work and the page change at the same moment.

1. **DO:** In Terminal, switch to the second tab (**Cmd+2**). Start recording.
2. **DO:** Type `kiro-cli chat` and press Return. Kiro asks **"Trust this workspace?"**: press **Return** ("Trust, continue" is already selected). If you choose "Don't trust", Kiro exits and Tell-Tale records nothing. On a second take Kiro may not ask again; that's fine.
3. **DO:** Paste the prompt from your note and press Return.
4. **SAY:** "I ask Kiro for the fix, and I tell it to just make the edit, to see whether it tests on its own."
5. **DO:** Kiro asks permission before each step, in a box that says "... requires approval" with **Allow once** already selected. Press **Return** each time. The first two are reading the file (`cat`) and editing it (`Replace in File`). Watch the Chrome page: beats appear and the stamp turns red (UNVERIFIED).
6. **SAY:** "Kiro edits the file, and the page turns red right away. The code changed, and nothing shows it works."
7. **DO:** Wait. Kiro says it changed the file and hasn't run the tests. A red heart appears on the strip, and Kiro asks to run `go test ./...`: press **Return** (Allow once).
8. **SAY:** "Now Kiro tries to finish. First it checks with Tell-Tale, which answers: there's an untested change, run the tests. That's the heart. And Kiro runs them."
9. **DO:** Watch the stamp turn green (VERIFIED, with the small label "caught at the door").
10. **SAY:** "They pass. Verified. Tell-Tale calls this caught at the door. I didn't ask Kiro to test, and I didn't reload the page."
11. **DO:** Stop recording.

### Clip 4: the replay (1:50 to 2:10)

Layout: **side by side** (or Chrome big). Stay on the same Chrome tab (the one
`telltale open` opened). No need to quit Kiro.

1. **DO:** Start recording. On the strip, click the amber beat labelled **EDIT** underneath. The panel below shows the diff.
2. **SAY:** "Amber beats are changes. Here's the edit, with its diff."
3. **DO:** Click the heart, labelled **GUARD**.
4. **SAY:** "Here's the exact message Kiro got when it tried to stop."
5. **DO:** Click the green spike labelled **TEST**.
6. **SAY:** "Green is a passing test run, with its real output. Tell-Tale never runs anything again. It's a replay."
7. **DO:** Stop recording.

### Clip 5: when it stays red (2:10 to 2:35)

Layout: **Chrome big.**

1. **DO:** Click Chrome **tab 1** (the live demo). Start recording.
2. **DO:** In the **Sample** menu at the top right, choose **Said done, never tested**. The stamp turns red. Point at the box "To get this verified".
3. **SAY:** "These are saved sessions on the public demo, no install needed. Here Kiro changed the code and quit without testing. Unverified, and the page tells you what to ask Kiro next."
4. **DO:** Click **Copy prompt**. The button changes to "Copied".
5. **SAY:** "Copy it, paste it into Kiro, and the page goes green when the tests pass."
6. **DO:** In the **Sample** menu, choose **Fixed and proven**. On the strip, click beat **3** (the red spike labelled TEST). A red line appears: "The command's exit code was 0, but its output shows the tests failed."
7. **SAY:** "This test failed, but its command exited with zero because the output was piped. Tell-Tale reads what the tests printed. Tonight it caught exactly that in one of my own projects."
8. **DO:** Stop recording.

### Clip 6: built with Kiro, and the close (2:35 to 2:50)

Layout: **Chrome big.**

1. **DO:** Click Chrome **tab 2** (GitHub). Scroll to the top of the file list. Start recording.
2. **DO:** Click **.kiro**, then **specs**, then **recorder-and-verdict**, then **tasks.md**. Scroll down slowly through the ticked tasks.
3. **SAY:** "Kiro built Tell-Tale from specs. They're all in the repo's .kiro folder: four specs and more than a hundred and fifty tasks."
4. **DO:** Click Chrome **tab 1**. In the **Sample** menu choose **Caught at the door**.
5. **SAY:** "Tell-Tale. The agent said it was done. Here's what actually happened."
6. **DO:** Wait two seconds, then stop recording.

## Part C: put it together in iMovie (15 minutes)

1. Open **iMovie**. Click **Create New**, then **Movie**.
2. Click **Import Media**, go to the Desktop, select `clip1.mov` to
   `clip6.mov`, and click **Import Selected**.
3. Drag the clips into the timeline at the bottom in order: 1, 2, 3, 4, 5, 6.
4. Trim each clip: drag the start and end edges inward to cut the moments where
   you click Record and Stop.
5. Add the end card: click **Titles** (top), drag a plain title (for example
   "Standard") to the end of the timeline, set it to 3 seconds, and type two
   lines:

   ```
   Try it: jacoboi33.github.io/telltale
   Code: github.com/jacoboi33/telltale
   ```

6. Check the total length (shown above the timeline). It must be **under
   3:00**. If it's over, trim the pauses in clip 3, where Kiro is thinking.
7. Watch it once from start to finish.
8. Export: **File > Share > File**, Resolution **1080p**, Quality **High**,
   click **Next**, and save as `telltale-demo.mp4` on the Desktop.

## Part D: upload to YouTube (10 minutes)

1. Go to https://studio.youtube.com and check the channel shown at the top
   right is **Jacob Isaacson**.
2. Click **Create** (top right), then **Upload videos**, and pick
   `telltale-demo.mp4`.
3. **Title:** `Tell-Tale: the agent said it was done. Here's what actually happened. (Kiroween 2026)`
4. **Description:**

   ```
   Tell-Tale records a Kiro session through Kiro's hooks, gives a verdict (VERIFIED or UNVERIFIED) from whether the tests ran and passed after the last change, and sends the agent back to test when it tries to finish early.

   Try it in your browser: https://jacoboi33.github.io/telltale/
   Code (MIT): https://github.com/jacoboi33/telltale

   Built with Kiro for Kiroween 2026. #KiroweenHackathon26
   ```

5. **Audience:** "No, it's not made for kids". Click **Next** three times.
6. **Visibility:** choose **Public**. Not Unlisted, not Private.
7. Click **Publish**, copy the link, and send it to Claude. Claude fills in
   the Devpost form and stops before the Submit button.

## If a take goes differently

Walked through on Dec 3 exactly as written above (clip 2 to clip 6 and the
reset), in Kiro's interactive screen: it went red, the heart appeared, and
Kiro ran the tests (green). In separate rehearsals with this exact prompt
(logs kept locally), in four of five
runs Kiro edited, tried to stop, Tell-Tale spoke, and Kiro ran the tests
(green).

- **Kiro runs the tests by itself before trying to stop.** There is no heart,
  but the page still goes red, then green. You can keep it: skip the heart line
  in clip 3 and the GUARD click in clip 4. Or reset and record clip 2 and 3
  again. To reset: in the Kiro tab press **Ctrl+C twice** (Kiro exits); in the
  first tab press **Ctrl+C** (stops `telltale open`); close the Chrome tab that
  `telltale open` made; then in the first tab paste:
  `cd /tmp/mathx-demo && git checkout -- . && git clean -fdxq && go clean -testcache && clear && go test ./...`
  You should see the red `FAIL` again. Then go back to clip 2, step 5.
- **Kiro refuses to run the tests after Tell-Tale speaks.** The page stays red
  and shows "To get this verified". Click **Copy prompt**, paste it into Kiro,
  allow the test run, and say: "Kiro didn't test, so I paste the prompt
  Tell-Tale gave me, and the page goes green." That is an honest take too.
- **`telltale open` prints a different address than 7999.** That's fine: an
  older copy is still running somewhere, and the new one took the next free
  port. Use the tab it opened.
