# LIQUID in the terminal: water behind the Claude Code CLI text

Status: approved 2026-12-11 (user: "continue please" after the last open question).

## 1. Intent

The user wants the LIQUID water from the Desktop mod behind the text of Claude Code in Windows Terminal. The user asked for "both": a Windows Terminal side and a Claude Code mod side. The user picked smooth, pixel-level water that reacts to Claude through a signal from the mod.

The Desktop mod is done and in daily use. This work brings the same look and the same reactions to the CLI, so the terminal feels like part of one theme.

## 2. Goals, non-goals, anti-goals

Goals:

- The LIQUID dot grid and its moving water fill the terminal window behind the text, at full pixel detail.
- The water reacts to Claude as on Desktop: working or calm, helper count, and one ring for each tool result.
- Text stays as easy to read as it is now.
- The look lives in one Windows Terminal profile. The other profiles do not change, and they keep the retro effect.

Non-goals:

- No Desktop fluid simulation. The shader has no memory between frames (section 3).
- No pointer reactions: no red pointer dot, no touch ripples, no press rings. The shader gets no mouse input.
- No Off-White label and no crosshair marks in the terminal. The terminal side holds no personal art.
- No support for the main-screen (non-fullscreen) layout, other terminals, or other operating systems.

Anti-goals (a failure even if it works):

- Typing or scrolling lags because of the water.
- The water makes text harder to read, or a coloured square shows in a terminal without the shader.
- Flashes that break the Desktop flash rules (section 9).

## 3. Constraints

Verified this session (2026-12-10/11):

- A Windows Terminal (WT) pixel shader is set per profile with `experimental.pixelShaderPath`. It replaces `experimental.retroTerminalEffect` in that profile. Source: WT `samples/PixelShaders/README.md`.
- The shader gets `Time` (seconds since the shader started), `Scale` (UI scale), `Resolution` (pixels) and `Background` (RGBA), plus the drawn terminal as a texture. The WT sample "Rasterbars" draws behind the text where the texture alpha is low. The shader has no buffers, so it has no memory between frames and no mouse input.
- WT on this machine: 1.25.3131.0. `profiles.defaults` sets `experimental.retroTerminalEffect: true`, `opacity: 90`, `useAcrylic: false`.
- Claude Code settings: `"tui": "fullscreen"`, `"theme": "dark-ansi"`. With `dark-ansi`, Claude's colours come from the WT colour scheme.
- The mod engine's `Underlay` component (terminal surface, fullscreen layout only) is a layer under the whole window. It holds `Box`, `Text` and `Raster`. `$.ui.blit` repaints a Raster (`requestId` `"site:underlay"`). A cell shows only where the interface left a blank with no background. A space on the default background is unpainted. The Underlay hides while a dialog, a question, a picker or the exit flow is open, or while a pane has the full window. It is not raised under reduced motion or a screen reader.
- `$.ui.blit`: up to 120 blits a second taken, about 60 shown.
- `$.env.get(name)` reads an environment variable.
- The status line passes only SGR styles and OSC 8 links. Any other escape sequence is dropped, so a mod cannot change the terminal colours with OSC 11.

Assumed, checked at the Stage 1 gate:

- With profile opacity 100, the plain terminal background reaches the shader with alpha 0, and text, fills and Underlay cells reach it with alpha 1.
- WT reloads the shader when its file changes. (If it does not, tuning needs a new tab each time.) Stage 1 gate: it does not; a WT restart shows the change.

Not available: `WT_PROFILE_ID` is not in the WT docs. The profile sets its own variable instead (section 8).

## 4. Approaches

| Approach | What it is | Trade-off |
|---|---|---|
| 1. Ambient water | WT shader only. The water does not know what Claude does. | Smallest job and least risk, but no reactions. |
| **2. Linked water (picked)** | WT shader draws the water. The mod paints signal cells in the `Underlay`, at a fixed window spot. The shader reads them and reacts. | Smooth pixel water at 60 fps on the GPU, with reactions. Waves are computed from the clock, not simulated. The signal hides while dialogs are open. |
| 3. Underlay water | The mod draws the water itself in the `Underlay`, one dot (or 2×4 braille dots) per cell, with a real ripple simulation in the mod. | No WT setup, full reactions, but cell-sized dots (about 9×19 px) and a frame rate set by terminal redraw speed (untested, maybe 15 to 30 fps). |

Dropped: water in a strip inside Claude Code (it cannot go behind the text); OSC 11 colour signals (dropped by the engine); a signal in the status line (its place on screen moves).

The user picked approach 2 ("smooth pixel water with the signal"). Smoothness mattered on Desktop, where the user asked for 60 fps when 30 felt laggy.

## 5. The look (shader)

### 5.1 Where the water shows

- The shader draws water only where the texture alpha is low: the plain terminal background. Text, Claude's fills, the cursor and selection stay exactly as WT draws them.
- At text, no dot is drawn, so text sits on dark ground (Stage 1 gate ruling, section 8). Near text, the water is calm. The shader reads the texture alpha at a few spots around each pixel (about one cell out). Where text is near, the dots use the Desktop "calm" values: brightness about 0.055, radius 0.11 pitch, slow breathing. Away from text, the water is lively. So the text sits like rocks in the water, and the empty right side of short lines and the empty rows show the most water.
- The ground is `GROUND` (`#0A0A0B`), the same as Desktop.

### 5.2 The dots

- A square dot grid. The pitch is `PITCH` (12) times `Scale`, in pixels.
- Lively dots use the Desktop ranges: brightness 0.2 to 0.95, radius 0.15 to 0.32 pitch. Grey only.
- Red has one job: the REC dot. It shows while Claude works and pulses as on Desktop (`0.55 + 0.45 sin(2.6 t)`). Its place is a fixed dot near the top-right corner.

### 5.3 The water

- Height is a sum of a few slow travelling waves plus a drifting noise field, all computed from `Time` and the pixel position.
- Ambient ripple sources: 3 fixed spots, hashed from the window size, each a radial wave at 6.2 to 9.7 rad/s. Each running helper adds one more source (at most 3 more).
- `working` raises the wave speed by about 70% and the ripple strength by about 60%, as on Desktop.
- A ring is an expanding circle of brighter dots, drawn from its centre and its phase (section 6). It fades out by the end of its life.
- Shine (crest, glint) only adds brightness. Shade removes at most a third. These are the Desktop rules.

## 6. The signal

Update 2026-12-11 (user ruling: still water at rest): the shader no longer reads `Time`, because WT draws every display frame while a shader reads it. The signal grows to four cells (D, C, B, A). Cells C and D carry a 16-bit water clock that the mod advances only while work runs. The README "Terminal" section and `hooks/signal.ts` hold the current layout; where this section disagrees, they win.

Fix 2026-12-11 (cells showed in WT, water still): `Resolution` is the cell grid (cell count x cell size), but the texture is the whole render target, up to a cell larger. A read at a pixel over `Resolution` landed in the strip past the grid, so cell A was never found. The shader now reads texels by integer pixel (`Load`) and maps the text taps by the texture's own size. The 1 px "blend" between cells seen in Task 7 came from the same mis-scaled reads. `bench.exe <shader> check "Basic Render"` reproduces the case on WARP (CPU).

### 6.1 The carrier

- The mod draws a `Raster` in the `Underlay`. Its signal cells are spaces with a background colour, so they paint. Each cell carries 12 bits in its colour: Claude Code draws Raster colours at 4 bits a channel (Task 7 gate: B40CA0 showed as BB1199), so each channel holds one nibble n, sent as n x 17.
- The mod draws the Underlay layer when `WT_PROFILE_ID` is the Command Prompt guid (WT sets it in each tab it starts; section 8), or when no terminal marker is set at all (`WT_PROFILE_ID`, `WT_SESSION` and `TERM_PROGRAM` unset). The second case is a Command Prompt opened from Windows and handed to WT as the default terminal: WT sets no variables then (Task 7 gate, user ruling 2026-12-11). Task 4 spike: WT drops a fragment's `environment`, so the planned `LIQUID_WT=1` never arrived. Another WT profile and a terminal that names itself (VS Code) show nothing. A plain console with no marker shows the two cells as small squares.
- After a hooks reload (compose rewrites `hooks/scene.ts`), `session.start` does not run again, so the first Underlay render starts the terminal side.
- The shader paints water over every pixel whose colour equals a signal colour it read, so the cells never show.

### 6.2 What it carries

| Field | Bits (about) | Meaning |
|---|---|---|
| check | 8 or more | A fixed pattern. It rejects text, fills and borders. A false accept must be rarer than 1 in 4096. |
| working | 4 to 6 | 0 to 1, eased by the mod over about 2 s. The shader has no memory, so the mod does the easing. |
| helpers | 4 to 6 | 0 to 3, eased by the mod, so a source fades in and out. |
| ring phase | 6 | 0 to 1 over the ring's life. 0 means no ring. |
| ring centre | 6 + 6 | x and y as fractions of the window. |

One cell has 12 usable bits (see above). Two cells: A = check 0xA, working (0 to 15), helpers (0 to 15); B = check 0x5, then ring phase (5 bits, 0 = no ring) and ring slot (3 bits), which the shader hashes to one of 8 centres in the right 40%. hooks/signal.ts holds the layout.

### 6.3 Placement

- The cells sit at a fixed spot relative to the window, set with `position: "absolute"` in the Underlay box.
- The shader finds them with a small fixed number of texture reads (target: 16 or fewer for each pixel). The profile sets padding 0, so the cell grid starts at pixel 0,0.
- The spot must be blank in Claude Code's fullscreen layout most of the time. The builder finds it with a spike at the start of Stage 2: watch which cells stay blank in a normal session. The design allows the same signal at two or more spots, and the shader uses the first valid one.

### 6.4 Timing

- The mod blits only when a value changes. While `working` or `helpers` eases, it blits at up to 30 a second. While a ring plays, it blits at up to 60 a second, so the ring grows smoothly.
- Tool rings reuse the Desktop queue from `hooks/state.ts`: `addResult`, `nextRelease`, `RING_GAP_MS` (700 ms), `OWED_MAX` (4). One ring plays at a time. Ring life is 700 ms or less, so a new ring never cuts an old one.
- The ring centre is hashed by the mod. It falls in the right 40% of the window, where lines are short and the water shows.

### 6.5 When the signal is missing

The signal is missing when reduced motion is on, a dialog or picker is open, the layout is not fullscreen, or text covers the spot.

Changed at the Stage 2 gate (2026-12-11, user: "main cmd without claude running ... i want that to look the same as within claude code as well"): a missing signal now draws idle water, moving (working 0, no helpers, no ring). A dialog inside Claude Code shows the idle look too. The paragraphs below are the first decision.

Decided 2026-12-11 (the user said "continue" to the designer's pick): the water goes still. The dots stay at their calm brightness and the motion stops. This matches the Desktop rule for reduced motion ("animations off → stationary"), and a still pause while Claude asks something reads as deliberate. The cost: if text covers the signal spot often, the water stops often. The Stage 2 spike and a second spot keep that rare.

The shader cannot fade between still and moving (it has no memory). When the signal comes back, the motion starts at once; when it goes, the motion stops at once. Only motion changes, not brightness, so this is not a flash.

## 7. Reactions, end to end

| Claude event | Mod | Shader |
|---|---|---|
| Main-loop turn starts or ends | `withTurn`; ease `working` toward 1 or 0 | Wave speed and strength; REC dot |
| `Agent` tool call starts or ends | `withHelper` (+1, −1 in a `finally`); ease `helpers` | Fades helper sources in or out |
| Tool result (not a deny) | `addResult`; `nextRelease` fires one ring every 700 ms or more | Ring from the centre, at the phase |
| New session | Reset values, queue and timers | Calm water |

### 7.1 Commands and other agents (`terminal/pulse/`)

Added 2026-12-12 (user: "ensure this works for codex too and antigravity (agy) and grok too", and "for normal terminal commands too until they have completed"). The user ruled out a helper process per tab ("launching a new exe file per tab will become extremely resource heavy"), and asked for a helper that runs in the background with no window.

- `liquid-pulse.exe` (C++, built by `terminal/pulse/build.cmd`, not tracked) has three roles. The watcher is one process per login: no window, no console, about 2 MB private memory. It sleeps on a single completion port. A worker runs only while a tab works. A client sends hook messages.
- The intro (`~/.config/liquid-intro/intro.mjs`, outside the repo) sends `tab <cmd pid>` over the pipe `\\.\pipe\liquid-pulse-<user>`. If no watcher answers, the intro starts one. A second watcher started in a race exits (mutex `Local\liquid-pulse-watcher`).
- The watcher puts each registered cmd.exe in its own Job Object, on one port. The job allows breakaway and has no kill-on-close, so the tab's processes are never touched.
- A command is a process whose parent is the tab's shell, that is not a GUI program (PE subsystem), and that is alive 300 ms. Agents (claude, codex, grok, agy) are not commands. An agent-named process started by an agent is a helper, not an agent.
- While an agent runs, the tab works only between its hooks: `liquid-pulse.exe on` and `liquid-pulse.exe off`. The hook's tab is the job that holds the hook process, or failing that, the tab of the agent in its parent chain. Claude Code sends no hooks: it draws its own cells.
- The worker attaches to the tab's console and draws the four cells about every 33 ms: save cursor, move to the bottom-right, four spaces with 24-bit backgrounds, restore cursor. If output fills those cells, it skips the frame. Each run starts at clock 0 (rest). It glides to a stop, waits 3 s for the next command, then exits and leaves the cells where they are.
- Output that scrolls moves the cells up with it. The shader hides such a trail: a texel with a check nibble, in the right-most 160 px (× `Scale`), on a row whose last texel is a cell A (`isTrail`). `bench check` covers it.
- Hook files (outside the repo): codex `~/.codex/hooks.json` (`UserPromptSubmit` on; `Stop` and `Interrupt` off; codex asks the user to trust them once); agy `~/.gemini/config/hooks.json` (`PreInvocation` on, `Stop` off); grok `~/.grok/hooks/liquid.json` (`UserPromptSubmit` on; `Stop`, `StopFailure` and `StopCancelled` off; `args` form, no shell). Never put the grok hooks in `~/.claude/settings.json`: grok reads that file too. Grok runs user hooks only in folders the user trusts.
- Probes that failed (2026-12-12): writing through a duplicate of cmd's stdout handle (reports success, shows nothing); OSC 11 as a channel (WT changes the tab colour, but the shader's `Background` stays all zeros).

## 8. Windows Terminal setup

- Changed at the Stage 1 gate (2026-12-11, user: "is it not possible to do this configuration on the cmd profile itself?"): LIQUID goes on WT's own Command Prompt profile, the user's default (`{0caa0dad-35be-5f56-a8ff-afceeeaa6101}`, font Geist Mono). The first build added a new PowerShell profile, "Claude LIQUID"; that profile is gone. (The draft said the default was PowerShell 7 with JetBrains Mono. That was wrong.)
- The fragment's `updates` entry sets `experimental.pixelShaderPath` to the shader in this repo, `padding` 0, `opacity` 100, and the colour scheme "LIQUID". (An `environment` key was tried and dropped: WT ignores it in a fragment.) It does not touch the keys the user set (command line, font, acrylic): WT keeps the user's own settings over a fragment's.
- Text sits on dark ground (also from the Stage 1 gate: "hard to see what command is being written since there is no black highlight behind the text"). A dot with text within 0.6 pitch is not drawn; a dot with text within 1.6 pitch is calm (section 5.1).
- The colour scheme "LIQUID": background `GROUND`, foreground `#D9D9D9` (the Desktop label grey). The ANSI colours keep their hues so diffs and errors stay clear, but they are muted to suit the greys.
- Preferred install: a WT JSON fragment (a file in the WT fragments folder), so `settings.json` is not edited, and deleting the file removes the profile. Fallback: a backed-up edit of `settings.json`. The builder checks fragment support in the WT docs first.
- The Command Prompt profile loses the retro effect: the shader replaces it. The other profiles keep it.

## 9. Flash safety

The Desktop rules hold:

- The ambient sources stay at 6.2 to 9.7 rad/s.
- At most one tool ring every 0.7 s. A ring fades out within its life (0.7 s or less).
- At most 3 base sources plus 3 helper sources.
- The busy scenario must stay under 80 pt "strict" on the flash meter.

The terminal has no flash meter. The builder ports the shader's wave function to a small browser preview (a GLSL twin of the same maths). The preview runs the Desktop flash meter, and it is also the fast place to tune the look.

## 10. Files (in `liquid/`)

| File | Job |
|---|---|
| `terminal/liquid.hlsl` | The WT shader. Tracked. A LAYOUT block holds the numbers (ground, red, pitch, signal layout), written by `tools/compose.mjs` from `hooks/layout.ts` and `hooks/signal.ts`. No personal art. |
| `hooks/signal.ts` | Pure functions: encode the values into cell colours, and decode them (for tests). The signal layout numbers. |
| `hooks/terminal.tsx` | The `Underlay` hook: the env check, the Raster, the blit loop, the easing. Reuses the state in `hooks/state.ts` and the hooks in `hooks/register.tsx`. |
| `terminal/fragment.json` (or the settings edit) | The profile and the colour scheme. |
| `terminal/preview.html` | The GLSL twin with the flash meter. Not used at run time. |
| `terminal/pulse/pulse.cpp`, `build.cmd` | `liquid-pulse.exe`: the watcher, worker and hook client for commands and other agents (section 7.1). The exe is not tracked. |
| `tests/`, `checks/` | Mod tests (test-kit, terminal surface) and checks (encode/decode round trip, compose `--check` for the HLSL block, an HLSL compile if a compiler is found). |

## 11. Stages and gates

1. **Ambient water.** The shader without the signal, the profile and the scheme. Gate (by eye): water behind the text, text easy to read, smooth, no typing lag, other profiles unchanged. This gate also checks the alpha and reload assumptions (section 3).
2. **The signal.** Spike for the spot (section 6.3), then the mod side, the shader decode and the reactions. Gate: working and calm, the REC dot, helpers, one ring per tool result, dialogs, and a terminal without the profile shows nothing.
3. **Docs.** README section and the test script in `docs/testing.md`.

## 12. Calls made by the designer (for review)

- Calm water near text, lively water away from it (5.1).
- REC dot near the top-right corner; red has no other job (5.2).
- Ring centres in the right 40% of the window (6.4).
- The profile stays a shell, not `claude` itself; the mod knows its tab by `WT_PROFILE_ID` (8).
- Install by WT fragment, with a backed-up settings edit as the fallback (8).
- A GLSL preview page for tuning and the flash meter (9).
- The work lives in the existing `liquid` mod, which reuses its state code.

## 13. Left to the builder

- The exact wave and noise maths, and the tuning at the gates.
- The signal bit split, the check pattern and the spot (after the spike).
- The number of texture reads for the "near text" test, inside the cost target.
- How to compile-check the HLSL on this machine.

## 14. Risks

- The alpha assumption may fail. If text cells reach the shader as opaque blocks, the water shows only in fully empty cells. That still works, but it looks coarser.
- Claude Code may draw near the signal spot more often than expected. Then reactions drop out often. Two spots reduce this.
- GPU cost: the shader runs for every pixel at 60 fps. Keep the texture reads low and check for typing lag at the Stage 1 gate.
- The `Underlay` and `blit` behaviour comes from the engine types, not from a test on this machine.
