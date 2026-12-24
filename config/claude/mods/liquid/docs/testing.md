# LIQUID: what to type in Desktop to test each stage

Each stage adds to this file. Open a NEW Code tab session in Claude Desktop for every stage, because the mod loads when a session starts. Report what you see back in the build session.

## Stage 1: the engine probe

Goal: answer three questions about the engine before the real water is built. Run 1 (2026-11-26) showed that the probe draws and that the panel numbers fit. Run 2 below adds red bars that show where the app thinks the prompt box is.

1. Open a new Code tab session. If olympus still shows, type `/olympus off`. If the backdrop is not the near-black probe, type `/liquid on`.

2. Type:

   ```
   /liquid probe
   ```

   The reply is `Probe on.`
   - Top of the right strip: a white bar grows by 1 point a second. Under it, a grey bar grows by 1 point for every two value changes. Small ticks count whole minutes.
   - Top of the left strip: a white bar 100 points long. Under it, up to four red bars show the prompt box position.

3. Do not touch the window for at least 3 minutes (three ticks under the white bar). Then take a screenshot of the whole window (Win+Shift+S) and save it as `E:\TOOLS\liquid-proto\shots\probe-2.png`.

4. Collapse the sidebar. Wait 5 seconds. Save a screenshot as `E:\TOOLS\liquid-proto\shots\probe-3.png`.

5. Open the sidebar again. Make the window clearly narrower by dragging its edge. Wait 5 seconds. Save a screenshot as `E:\TOOLS\liquid-proto\shots\probe-4.png`.

6. Type this again to stop the probe:

   ```
   /liquid probe
   ```

7. Tell the build session: "probe screenshots saved". If the white bar ever dropped back to zero while you watched, say when.

Stage 1 result (2026-12-09): done. The water's memory survived 6 minutes of value changes, and the walls follow the prompt box.

## Stage 2: the water

Goal: judge the look. Compare it with prototype B. The pointer, the press rings and the red dots come in Stages 3 and 4, so they are not there yet.

1. Open a NEW Code tab session in Claude Desktop. If the near-black probe still shows, type `/liquid on`.
2. Open prototype B in a browser beside it: `file:///E:/TOOLS/liquid-proto/b-full-fluid.html`.
3. Watch for one minute. Then answer in the build session:
   - Does it look like B? Look for swirls in the strips, rings that roll over the flow, and every dot always there.
   - Is the chat text still easy to read?
   - Does anything blink?
   - Does the water fill within a few seconds of the session start?
   - Does the laptop get hot or loud?
4. Optional: paste one screenshot. Say what feels wrong in plain words, for example "too busy", "too dim" or "swirls too slow".

Stage 2 result (2026-12-09): passed. User: "it looks good."

## Stage 3: the hand

Goal: check how the water answers the pointer.

1. Open a NEW Code tab session in Claude Desktop.
2. Move the pointer slowly through a bare strip (left or right of the chat panel). A soft wake should follow it, and the dot under the pointer should be red.
3. Move the pointer over the chat panel or the sidebar. The red dot and the wake should stop there.
4. Click once in a bare strip. One ring should spread and the flow should push outward. The ring should be gone within about a second.
5. Click fast on one spot for 5 seconds. The water should keep moving: only about two clicks a second make a ring. If the water freezes into a still picture, say so.
6. Tell the build session what you saw, in plain words.

Stage 3 result (2026-12-10): passed after one fix. Round 1: "works but laggy". The fix ran the water at 60 fps and put the red dot on the exact pointer. Round 2: "smoother now".

## Stage 4: a busy turn

Goal: check how the water reacts while Claude works.

1. Open a NEW Code tab session in Claude Desktop.
2. Paste this prompt and send it:
   "Start 3 Explore subagents at the same time. Each one reads 4 different files in ~\.claude\mods, one Read call per file, and reports the first line of each. After they finish, run 6 separate `ls` commands on different folders there."
3. Watch the bare strips while the turn runs:
   - A small red REC dot above the "LIQUID" label breathes. It stops when the turn ends.
   - The currents move faster, then settle over a few seconds after the turn.
   - Each tool result sends one ring from a panel edge. A storm of results becomes a calm train, at most one ring every 0.7 s.
   - While the subagents run, more ring sources show in the water.
4. Check that the water stays live for the whole turn. If it freezes into a still picture, say so.
5. Tell the build session what you saw, in plain words.

Stage 4 result (2026-12-10): passed. User: "it was perfectly fine and worked fine".

## Stage 5: the still picture

Goal: check the picture that shows when the water cannot move (Reduce Motion, the phone app, or a stopped shader).

1. Turn on Reduce Motion: Windows Settings > Accessibility > Visual effects > Animation effects: Off.
2. Fully quit Claude Desktop (tray icon > Quit), then open it again.
3. Open a NEW Code tab session.
4. Look at the backdrop. It should be a still grid of grey dots, dim under the chat panel, with the quoted "LIQUID" label down the right side and 4 small crosshair marks at the corners of the two strips. Nothing moves, and nothing is red.
5. Answer two questions: Does the still grid look finished? Does the label read?
6. Turn Animation effects back On, then quit and reopen Claude Desktop.

Stage 5 result (2026-12-10): passed. User: "it works exactly as intended. on animations off it's stationary and on the animations on, it works properly".

## Stage 6: the switch and a day of use

1. In a Code tab session, run `/liquid off`, then `/olympus on`. Open a NEW session. Olympus shows.
2. Run `/olympus off`, then `/liquid on`. Open a NEW session. LIQUID shows.
3. Work with LIQUID on for a day. Note any of these:
   - the water freezes into the still picture;
   - the laptop gets hot or loud;
   - text is hard to read at some moment.
4. Tell the build session what you saw.

## Full test script (all stages)

Run each part in a NEW Desktop Code tab session, LIQUID on, Olympus off, sidebar open.

1. The look. The water moves slowly in the bare strips. Under the chat panel the dots are dim and calm. The "LIQUID" label runs down the right side. Four crosshair marks sit at the strip corners. Nothing is red.
2. The walls. Collapse the sidebar: the calm area follows the panel. Open it again.
3. The hand. Move the pointer through a bare strip: a red dot rides the pointer and a wake follows it. Over the panel or the sidebar: no dot, no wake.
4. Clicks. Click once in a bare strip: one ring, gone within about 1 s. Click fast on one spot for 5 s: the water keeps moving.
5. A busy turn. Send: "Start 3 Explore subagents at the same time. Each one reads 4 different files in ~\.claude\mods, one Read call per file, and reports the first line of each. After they finish, run 6 separate `ls` commands on different folders there." Check:
   - The REC dot breathes above the label during the turn only.
   - The currents quicken, then settle after the turn.
   - Each tool result sends one ring from a panel edge, as a calm train.
   - The subagents add ripple sources.
   - The water never freezes.
6. The still picture. Turn Windows Animation effects off, then quit and reopen Desktop. The same grid, label and marks show, still, with no red. Turn Animation effects back on, then quit and reopen Desktop.
7. The switch. `/liquid off`, `/olympus on`, new session: Olympus. `/olympus off`, `/liquid on`, new session: LIQUID.
8. A day of use. No freezes, no heat, text always easy to read.

## Terminal stage T1: the water in Command Prompt

1. In `liquid`, run `node tools/terminal.mjs install`. Then close Windows Terminal (WT) fully.
2. Press Win+R, type `cmd`, and press Enter. The water moves behind the prompt.
3. Type a command. The text is easy to read.
4. Open PowerShell from the WT dropdown. No water shows there.

## Terminal stage T2: the water reacts to Claude

1. In `terminal/liquid.hlsl`, set `#define DEBUG_SIGNAL 1`. Then close WT fully and open `cmd` again.
2. Run `claude`. No red frame shows. Four grey bars and three swatches show at the top left. The third swatch is white.
3. Send a prompt that runs a tool. During the turn, the first bar fills, the fourth bar grows and the REC dot pulses. Each tool result makes the third bar sweep. After the turn, the fourth bar stops.
4. Type `/model`. The red frame shows and the water stands still at clock 0. Press Esc. The bars come back.
5. Set `#define DEBUG_SIGNAL 0`. Close WT fully.

## Terminal stage T3: transparency and cost

1. Run `node tools/terminal.mjs install`. Then close WT fully and open `cmd` again.
2. The desktop shows faintly through the ground, as in the other profiles (opacity 90). The dots and the text stay solid.
3. The water stands still at the prompt: the same dots as before, the same calm dots by the text, but no motion. Run `claude` and send a prompt: the water moves during the turn and stops after it.
4. Open Task Manager, Details tab, with the GPU column on. WindowsTerminal.exe shows about 0% at rest and rises only during a turn.
5. In `terminal/bench`, run `build.cmd` once. Then run `compare.ps1` with the new shader first and an older copy second, in `-Mode idle` and in `-Mode live`. The new shader is not slower than the old one.

## Full terminal test script

Run each part in Command Prompt. Set `DEBUG_SIGNAL 1` for the parts that use the bars, and close WT fully after each change to the shader.

1. The plain prompt. The water stands still. Nothing is red.
2. A turn. Run `claude` and send a prompt. The water starts to move and the REC dot pulses. After the turn, the water slows and stops in about 2.5 s.
3. Rings. Each tool result sends one ring, at most one every 0.7 s. Deny a tool: no ring.
4. Helpers (only if you allow subagents for the test). Each running subagent adds a ripple source.
5. Zoom. Press Ctrl and turn the mouse wheel. The bars stay and no red frame shows.
6. Resize. Drag the window edge. The bars stay.
7. Split panes. Press Alt+Shift+D and run `claude` in the new pane. Each pane shows its own water and bars.
8. The main-screen layout. Start `claude` with the fullscreen layout off. The water stands still and does not react.
9. The switch. Type `/liquid off`: still water, no reactions. Type `/liquid on`: the reactions come back.
10. A selection. Drag the mouse over the bottom-right corner. While the selection stays, the water stands still at clock 0. Clear the selection: the reactions come back.
11. Debug off. Set `DEBUG_SIGNAL 0` and close WT fully. No bars, no swatches, and no coloured square in the bottom-right corner.
12. A day of use. The water never freezes, the laptop stays cool, and the text is always easy to read.
13. Transparency. The desktop shows faintly through the ground at the profile's opacity. Set `"opacity": 100` on the profile: the ground is solid. Remove it again.
