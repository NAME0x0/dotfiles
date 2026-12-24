# LIQUID

A live wallpaper for the Code tab of Claude Desktop: dark, still-looking water drawn as a grid of dots. A GPU shader runs a small fluid simulation and two ripple tanks under the grid. The dots ride the currents and catch the light on the waves. Under the conversation panel the water is calm and dim, so text stays easy to read. A quoted dot-matrix "LIQUID" label runs down the right side, with thin crosshair marks at the corners of the two strips beside the panel.

The water reacts to the session:

- While Claude works, the currents move faster and a red REC dot breathes above the label.
- Each running subagent adds one ripple source, up to 3.
- Each tool result sends one ring from a panel edge. Rings leave at most once every 0.7 s, so a burst of results becomes a calm train.
- Over the bare strips, the pointer leaves a wake and shows as a red dot. A click sends one ring. Over the panel and the sidebar, the pointer does nothing.

Red marks only the pointer, the REC dot and errors. The rest of the palette is monochrome.

The terminal and editors draw no wallpaper. Only the Desktop Code tab shows the water, and the mobile app shows the still picture.

## Use

- The mod loads from `CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`. After a change, open a new Desktop Code tab session.
- `/liquid off` removes the wallpaper and keeps it off in later sessions. `/liquid on` brings it back.
- Under Reduce Motion (Windows: Settings > Accessibility > Visual effects > Animation effects off), Desktop shows a still picture: the same grid, label and marks, with nothing moving.

## Switch between LIQUID and Olympus

Both mods set the theme when a session starts, and the last theme set wins. Keep only one of them on. Both commands persist across sessions.

1. To use LIQUID: run `/olympus off` once, then `/liquid on`.
2. To use Olympus: run `/liquid off` once, then `/olympus on`.
3. Open a new session after you switch.

Keep `/custom-theme off` too. The theme-examples plugin also sets a theme when a session starts.

## Window size and the sidebar

The water's walls follow the prompt box, so a resize or a closed sidebar moves them with the panel. Until Desktop measures the prompt box, the walls use the layout constants in `hooks/layout.ts`.

The still picture cannot read the prompt box. It assumes a window at least 1411 pt wide with the sidebar open. With the sidebar closed, its calm area sits to one side of the real panel. This shows only when the water is not running.

## Flash safety and tuning

Desktop stops the shader and shows the still picture if any spot flashes more than about 3 times a second. The water stays under that limit: a click counts only 0.5 s after the last one, and tool rings leave at most every 0.7 s.

The reference is prototype B, `E:\TOOLS\liquid-proto\b-full-fluid.html` with `common.js`. A frozen copy is in `E:\TOOLS\liquid-proto\ref-2026-11-26\`. The prototype has a flash meter.

Before you change any rate, strength or gain in `hooks/scene.ts`:

1. Make the same change in the prototype.
2. Run the busy meter (Claude works, 3 subagents, a ring every 0.7 s, a moving hand):

   ```sh
   "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --user-data-dir="E:/TOOLS/liquid-proto/.edge-profile" --disable-extensions --use-angle=swiftshader --enable-unsafe-swiftshader --enable-logging=stderr --v=0 --window-size=1724,856 --virtual-time-budget=1500 --dump-dom "file:///E:/TOOLS/liquid-proto/b-full-fluid.html?warm=600&pre=3&flash=6&busy=1&hand=1" 2>&1 >/dev/null | rg -o "DEBUG FLASH.*"
   ```

3. Keep the strict reading under 80 pt. Each click or tool ring must be gone within 1 s.

The shader runs at 60 fps. `claude plugin validate .` must report "runs on any GPU" and a weak-GPU sharpness of 1.00 or more.

## Rebuild

1. Move things in `hooks/layout.ts`. Change the shader in `tools/scene.template.ts`. Never edit the built files.
2. Compose: `node tools/compose.mjs`. This builds `hooks/scene.ts` (the shader) and `hooks/scene.svg.ts` (the still picture). Git ignores both, so run it once after a fresh clone, before the mod can load.
3. Check, from the `mods` folder:
   - `node --test "liquid/checks/*.check.mjs"` (the folder form fails on Node 25)
   - `claude plugin test liquid`
   - `claude plugin validate liquid`

## Terminal (Windows Terminal)

The same water runs behind the Claude Code text in Windows Terminal. A WT pixel shader, `terminal/liquid.hlsl`, draws it in WT's own Command Prompt profile. Text sits on dark ground, so it stays easy to read. The other profiles do not change, and they keep the retro effect.

Install:

1. Run `node tools/terminal.mjs install`. This writes a WT fragment to `%LOCALAPPDATA%\Microsoft\Windows Terminal\Fragments\LIQUID\`. The fragment updates the Command Prompt profile (shader, padding 0, the "LIQUID" colour scheme) and adds the scheme. WT's own `settings.json` does not change. A key set there (for example the font) still wins.
2. Restart Windows Terminal.
3. Open Command Prompt and run `claude`. You can also open `cmd` from Win+R or from the Explorer address bar. WT opens these consoles with the Command Prompt profile, so the water shows there too.

Remove: run `node tools/terminal.mjs remove`, then restart WT.

Transparency: the shader draws the dots and the text, and leaves the ground between them clear. WT shows its own background there: the scheme background (`#0A0A0B`, the same colour as the ground) at the profile's opacity. The fragment does not set the opacity, so the profile keeps its own (90 from the defaults on this machine). To make the terminal opaque, set `"opacity": 100` on the Command Prompt profile in `settings.json`.

Cost: WT draws a frame on every display frame (59 Hz on this laptop) while the shader reads `Time`, even when nothing changes. The shader does not read `Time`, so WT draws a frame only when the terminal changes: typed text, the cursor blink, or a blit of the mod's water clock. Keep it that way, and keep each frame cheap:

- Never read `Time`. At rest the water stands still and costs nothing. During work the mod moves the water: it blits a water clock into the signal cells about 30 times a second, so WT draws about 30 frames a second. A check fails if the compiled shader reads `Time`.
- Keep loops out of the compiled shader. fxc keeps a loop that it cannot unroll, with its sines and reads, for every pixel. A check compiles the shader as WT does (ps_5_0, O3) and fails on a loop.
- The signal costs one texture read without Claude Code. Only with cell A present does the shader read the other cells, and only then does it take the path with the ring, the helpers and the REC dot.
- Measure a change with `terminal/bench` (below). The 2026-12-11 bench, full screen 1920×1200 on the Intel UHD: one frame took about 3 ms (0.34× of the first shader's 8.9 ms). The first shader drew 59 frames a second all the time, about 17% of the GPU. Now no frames are drawn at rest except for the cursor blink, and 30 a second during a turn.

What the water shows:

- At rest (a plain prompt, or Claude Code between turns), the water stands still.
- During a turn, the water starts to move and the REC dot pulses. After the turn, the water slows and stops in about 2.5 s.
- Each tool result sends one ring, at most one every 0.7 s. A denied tool sends no ring.
- Each running helper (subagent) adds a ripple source, up to 3. A helper on its own also moves the water.

How the mod tells the shader:

- The mod draws four cells (D, C, B, A) in the bottom-right corner of the `Underlay`. Their background colours carry the working level, the helper count, the ring and the water clock. `hooks/signal.ts` holds the layout.
- Claude Code draws `Raster` colours at 4 bits a channel. Thus each channel carries one 4-bit value n, sent as n × 17. The red value of each cell is its check value.
- The water clock counts 1/64 s steps of water time in 16 bits, so it wraps after 1024 s. Every speed in the `WATER` block is a whole number of turns in 1024 s, so the wrap shows no jump. The clock keeps its value over a new session and over `/liquid off` and on.
- The shader reads cell A at the grid's last pixel: WT passes the grid size (cell count × cell size) as `Resolution`. With A there, it reads 13 points to the left. For any cell 6 to 38 px wide at a UI scale of 1 to 2, at least one point lands inside each of B, C and D. Then it paints water over all four cells.
- The mod draws the cells only in the Command Prompt profile (`WT_PROFILE_ID` is its guid), or in a console with no terminal marker (no `WT_PROFILE_ID`, `WT_SESSION` or `TERM_PROGRAM`). WT sets no marker in a console from Win+R or Explorer.
- The cells show only in Claude Code's fullscreen layout (`"tui": "fullscreen"`), and only when no dialog or picker is open.
- If the shader finds no signal, it draws the water at rest, at clock 0. Thus a dialog, a picker, `/liquid off`, the main-screen layout, or a selection over the corner gives the still water at clock 0.

Debug view: set `#define DEBUG_SIGNAL 1` in the shader, then restart WT.

- Four grey bars at the top left show the working level, the helper count, the ring phase and the water clock.
- A red frame shows when the shader reads no signal.
- Three swatches to the right of the bars show the corner pixel (cell A), the cell B colour that the shader found, and the stage that it got to. The stage is grey: 0.75 = cell A is there but a read did not find B, C or D, 1 = a valid signal. Without cell A, the shader takes the path for the water at rest and shows the red frame only. The bottom strip of each swatch shows the alpha as grey.

Known limits:

- One column of 4 rows at the bottom-left corner can show dark.
- In a console that is not in WT and has no marker (for example the old console host), no shader runs. Four small coloured cells then show in the bottom-right corner.

Tune:

- Change the water in the `WATER` block of `terminal/liquid.hlsl`. Run `node tools/compose.mjs` after each change: it copies the block into `terminal/preview.html` and fills the `LAYOUT` block.
- Run the checks: `fxc` must compile the shader with no warning.
- Look at the result in the browser preview: serve `terminal/` (for example `python -m http.server 8765`) and open `preview.html`. Flags: `?working=1`, `?helpers=3`, `?ring=1`, `?still=1` (still water, which WT no longer uses). Add `?flash=6` to run the flash meter. The strict reading must stay under 80 pt.
- Set `#define FORCE_WORKING 1` in the shader to see the working look in WT. WT does not reload the shader when you save it: restart WT to see a change.
- Measure the cost: run `terminal/bench/build.cmd` once (it needs MSVC). Then run `terminal/bench/compare.ps1 -Shaders <new.hlsl>, <old.hlsl> -Mode idle -Adapter Intel`, and again with `-Mode live`. `bench.exe` draws the shader over a fake Claude Code screen at 1920×1200 the way WT 1.25 does, and times it on the GPU. Compare ratios: open WT windows share the GPU and slow single runs.

## The Off-White marks

The quoted label and the crosshair marks borrow Off-White's design language. They are for personal use only, so they live in `private/art.json`, which git ignores. Compose lays them over the public defaults in `hooks/layout.ts`. Without that file, the mod builds a plain `LIQUID` label with no marks. Do not publish or share the built files or `private/`.
