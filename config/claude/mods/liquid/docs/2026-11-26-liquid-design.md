# LIQUID: a dot-matrix water theme for the Claude Desktop Code tab

Status: draft for approval, 2026-11-26. No mod code exists yet. The reference is prototype B in `E:\TOOLS\liquid-proto` (`b-full-fluid.html` and `common.js`).

## 1. Intent

The user wants a second Desktop theme next to `olympus`. It is reactive, 3D and monochrome. It uses two aesthetics:

- Nothing OS: the dot matrix and the red accent.
- Off-White: the quoted label and the crosshair marks.

The backdrop is water that never rests. It flows and swirls at random, shimmers, and bounces off "kinetic walls": the edges of the conversation panel and the window. It reacts to the pointer and to Claude's work. It must feel minimal, yet hold the eye.

The user compared two prototypes. They picked B: a real fluid (velocity and pressure) with a ripple layer on top, seen through a dot grid that never goes dark.

Success: the user keeps LIQUID on for daily work. The water looks like prototype B. The text stays as easy to read as with the plain theme.

## 2. Goals, non-goals, anti-goals

Goals:

- The shader matches prototype B: the same flow, ripples, lighting and dot grid.
- Every dot always shows. Light, crests, glints and the pointer only add shine.
- The water reacts to the pointer, to presses, and to Claude's work (section 7).
- The shader never trips the engine flash guard (section 8).
- The user can switch between LIQUID and olympus with commands.

Non-goals:

- The CLI and Windows Terminal background. That is a later project.
- Sound (`theme.sound`) and message restyling (`theme.style`).
- A light-mode version.
- A public release. The Off-White marks are for the user's own copy only.

Anti-goals (a failure even if it works):

- Motion or bright detail behind the conversation panel or the prompt box.
- A grid that goes dark in patches, so that the dots seem to come and go.
- Rings that look like drops of colour falling into water.
- Flicker, or a shader that freezes because of the flash guard.
- A shader that drops frames or makes the laptop hot.

## 3. Constraints

These come from engine 2.1.330 and Desktop 6.28899.6.0. I checked them in the engine type files and `look.md` on 2026-11-23 and 2026-11-26.

- Only the Desktop Code tab and mobile draw a theme. The terminal draws nothing.
- Only one theme shows. The last `$.theme.set` wins, and each call replaces the whole theme.
- The Backdrop answer holds `Box`, `Text`, `Svg` and at most one `Shader`.
- The shader is TypeScript against `'claude-code/shader'`. A shader has at most 24 passes. It runs at 30 or 60 fps.
- A `buffer` keeps its last write between frames. A read gives the last write, so a buffer that reads a buffer defined later gets the previous frame. A buffer can repeat up to 24 times a frame, and `turn` is the repeat index.
- A buffer is 8-bit by default, or `float: 16 | 32`. It is at most 2048 texels a side, and `scale` is at most 2 texels a point.
- The shader takes at most 8 `values`. The app eases each value to its new number and rounds it to 10 bits of its range.
- The app "clears the shader's buffers once many have changed". The docs do not say how many. Send state, never a stream on a timer.
- Presses come through `pointers`. A press is a pointer with `down` 1 and `age` 0. A loop over `pointers` is charged for 4.
- `composer` gives the prompt box as left, bottom, right and top, each 0 to 1. `size` gives the window in points. Shader point space is y-up.
- The flash guard: a spot flashes when it swings lighter and darker more than 3 times a second. If flashing spots in any 340 × 256 point window add up to a patch about 100 points a side, the shader freezes and stops.
- The SVG shows alone on mobile, under Reduce Motion, and when the shader fails, flashes or runs too slowly.
- The SVG is pure vector, at most 131,072 characters, with no images or embedded fonts.
- The cost gate (the olympus rule): `claude plugin validate` must report sharpness on weak GPUs of 1.00 or more.

## 4. Approaches

| Approach | What it gives | Cost |
|---|---|---|
| 1. Faithful port of B (chosen) | B's fluid as engine buffers, the ripple layer and the touch layer on top, and the dot renderer. It looks like the prototype the user picked. | The most GPU work. If the cost gate fails, the fallback lowers detail (section 6.6), not the design. |
| 2. Ripples over painted currents | No pressure solve. Curl noise bent around the panel carries the dots, and ripples ride on top. About half the cost. | The broad lit swirl faces mostly go. That is what made B better than A. |
| Dropped: a pre-recorded loop | Cheap. | It cannot react to the pointer or to Claude's work. |

The user chose approach 1 on 2026-11-26.

## 5. The look

### 5.1 Layout

The prototype measures in CSS pixels, y-down, at 1 px = 1 pt. The mod works in points, y-up. Convert every number below.

```
+--------+----------------------------------------------------------+
| title  | 45 pt                                                    |
+--------+--------------+----------------------------+--------------+
|sidebar | + strip      |                            |      + "  |  |
| 215 pt |  (water)     |    conversation panel      | strip  L  |  |
| (water |              |    916 pt, centred in      | (water)I  |  |
|  under |              |    the pane: a WALL        |        Q  |  |
|  it)   |              |    calm dim dots only      |        U  |  |
|        |              |                            |        I  |  |
|        | +            |    [ prompt box ]          |      + D  "  |
+--------+--------------+----------------------------+--------------+
```

- The panel is a wall. Its width is `max(240, min(916, pane - 2 × 140))`, centred in the pane (window width minus 215). It runs from the title bar to the bottom.
- Water fills everything outside the panel, also under the sidebar and the title bar.
- The dot pitch is 12 pt.

### 5.2 The dots

The render rule is the one in `common.js` RENDER, as it stands on 2026-11-26:

- Each dot has a floor: brightness 0.2 and radius 0.15 pitch.
- `shine = clamp(0.55 × max(lit, 0) + 0.6 × glint + 0.8 × crest + 0.35 × near, 0, 1)`.
- `lit = tanh((n·L − L.z) × 3.5)`, with `L = normalize(−0.45, 0.55, 0.7)` (in y-down CSS axes).
- `glint = pow(max(reflect(−L, n).z, 0), 40)`.
- `crest = smoothstep(0.6, 2.0, w)`, where `w` is the wave height (ripple plus touch) over the wave reference.
- `near = exp(−(d / 70)²)` for the distance `d` to the pointer, over the bare backdrop only.
- `shade = clamp(0.45 × max(−lit, 0) + 0.3 × trough, 0, 0.7)`.
- Brightness is `mix(0.2, 0.95, shine) × (1 − 0.45 × shade)`. Radius is `pitch × (0.15 + 0.17 × shine − 0.02 × shade)`.
- The dot moves off its cell centre by the flow plus the slope: `clamp(flow × flowGain + (−hx, hy) × pitch × 0.35, ±0.42 pitch)`. The dot stays clipped to its cell, as in the prototype.
- Under the panel, dots are calm: brightness `0.055 + 0.015 × sin(t × 0.4 + cx × 0.21 + cy × 0.13)` and radius 0.11 pitch. Nothing else reaches them.

### 5.3 The Off-White touches

- The label `"LIQUID"` with its quotes, in 5 × 7 dot glyphs, each turned a quarter clockwise, reading top to bottom. It is 7 cells wide and 47 cells tall. Its top-left cell is `(floor((W − 26) / 12) − 7, floor(87 / 12))`. Glyphs are in `common.js` `GLYPHS`.
- Label dots: brightness `0.85 + 0.1 × glint`, radius 0.3 pitch. Shine fades within 3 cells of the label, so the label always reads.
- Four crosshair marks, 11 pt, colour `#5A5A5A`, at the corners of the two strips. Positions are in `common.js` `place()`.

### 5.4 Red, and only these three jobs

- The dot under the pointer, over the bare backdrop: Nothing red `#D71921`, radius 0.34 pitch.
- The REC dot, 3 cells right of and 3 cells above the label's top-left cell. It breathes while Claude works: `pulse = working × (0.55 + 0.45 × sin(t × 2.6))`.
- Real errors in the UI, through the danger colour role (section 10.3).

## 6. The water (shader)

### 6.1 The passes

The fluid runs on a grid of 8 pt cells. The ripple and touch layers run on 6 pt cells. All sim buffers are `float: 16`, except the 1 × 1 ring bookkeeping buffer, which is `float: 32`.

| # | Buffer | Grid | Reads | Does |
|---|---|---|---|---|
| 1 | `advect` | 8 pt | `vel` (last frame) | Semi-Lagrangian advection, × 0.995 a step. Walls hold 0. |
| 2 | `curl` | 8 pt | `advect` | Vorticity, central differences. Wall neighbours count as 0. |
| 3 | `force` | 8 pt | `advect`, `curl` | Vorticity confinement ε 5. Curl-noise currents. Pointer drag. Press burst. Speed limit 30 cells/s. |
| 4 | `diverge` | 8 pt | `force` | Divergence. Wall neighbours count as 0. |
| 5 | `pressure` | 8 pt | itself, `diverge` | 24 Jacobi steps with `repeat: 24`. It starts each frame from the last frame's answer. A wall neighbour takes the centre value. |
| 6 | `vel` | 8 pt | `force`, `pressure` | Projection: subtract 0.5 × the pressure gradient. |
| 7 | `ring` | 1 × 1 | itself | Tool-ring bookkeeping (section 7.3). |
| 8 | `ripple` | 6 pt | itself | The ambient ring tank. |
| 9 | `touch` | 6 pt | itself, `ring` | The touch tank: pointer wake, presses and tool rings. |
| 10 | `dots` | 12 pt (one texel a dot) | `pressure`, `vel`, `ripple`, `touch` | Each dot's brightness, radius and offset (section 5.2). |
| 11 | `picture` | screen | `dots` | Draws each pixel's dot as a disc, plus the label, the red dots and the crosshairs. |

That is 11 passes, under the limit of 24.

### 6.2 Fluid numbers (from `b-full-fluid.html`)

- Currents: `curl(c / 300, t × 0.07)`, × 26 × (1 + 0.7 × working). Flip y for sim space.
- Pointer drag: add the pointer velocity / 8 × 0.12 × `exp(−(d / 34)²)`.
- Press burst: push outward with 70 × `exp(−(d / 28)²)`, on the press frame only.
- The pressure doubles as the height. The velocity is the flow the dots ride on.

### 6.3 Ripple numbers (the ambient tank)

- Update: `hn = h + (h − h_prev) × 0.997 + 0.035 × lap + 0.015 × (lap − lap_prev) − 0.004 × h`. Walls reflect.
- 4 wandering sources, plus 1 for each running subagent (up to 3 more). Each source is σ 10 pt and breathes at two pitches: `sin(t × (6.2 + 0.4i) + i) + 0.6 × sin(t × (9.2 + 0.5i) + 2i)`. Source paths are in `common.js` RIPPLE.
- Drive: 0.03 × f × (1 + 0.6 × working). Fine shimmer: `0.0015 × gnoise(c / 18, t × 5)`.

### 6.4 Touch numbers (the fast tank)

- Update: `hn = h + (h − h_prev) × 0.90 + 0.12 × lap + 0.01 × (lap − lap_prev) − 0.01 × h`. Walls reflect.
- A ring runs at about 130 pt/s and loses 95% of its height in 0.9 s.
- Pointer wake: `min(|v| / 2000, 0.06)`, σ 12 pt, over the bare backdrop.
- Press: 2.0, σ 12 pt, on the first frame of each press.
- Tool ring: 1.4, σ 12 pt, centred 10 pt outside a random point on a panel edge, between 60 pt below the title bar and 60 pt above the bottom.

### 6.5 Step rate and fixed gains

- The prototype steps 60 times a second, frame-locked. My call: `fps: 30`, with `repeat: 2` on `ripple` and `touch`, so the tanks keep their tuning. The fluid steps once a frame with `dt`.
- The prototype measures its display gains by readback. The mod has no readback, so it uses the idle values measured on 2026-11-26: hGain 0.83, flowGain 0.14, wave reference 0.285, wave slope gain 3.5, touch scale 0.74. They were stable between 10 s and 20 s of warm-up.
- The mod has no warm-up loop. The water starts flat at session start and after a resize. My call: on `fresh`, boost the currents × 3, fading over 3 s, so the water fills fast.

### 6.6 Cost fallback, in this order

If `claude plugin validate` reports sharpness on weak GPUs under 1.00, apply these steps one at a time and stop when it passes:

1. Cut the pressure steps from 24 to 12 (the warm start makes up for most of it).
2. Make the fluid grid 12 pt.
3. Make the ripple and touch grids 8 pt, and retune their wave speed in the prototype.

Steps 2 and 3 change the look. Show the user before each one.

## 7. Reactions

### 7.1 Values (3 of 8)

| Value | Range | Set by |
|---|---|---|
| `working` | 0 to 1 | `turn.start` and `turn.complete` of the main loop (`agentId === undefined`), as olympus does. |
| `helpers` | 0 to 3 | `tool.call` on `Agent`: +1 at the start and −1 when the call ends, in a `finally`. Held to 0..3. |
| `ring` | 0 to 1 | Flips between 0 and 1 for each released tool ring (section 7.3). |

### 7.2 What each one does

- `working` speeds the currents by 70% and the ripple drive by 60%. The REC dot breathes. The app eases the value, so the change settles over a few seconds.
- `helpers` adds one ambient ripple source for each running subagent. Source `4 + i` has the weight `clamp(helpers − i, 0, 1)`, so the eased value fades a source in and out.
- Each flip of `ring` sends one tool ring from a panel edge.

### 7.3 The tool-ring queue

- In the mod: each answered tool call (not a deny) adds 1 to `owed`, held to at most 4. A `$.clock.after` timer releases one ring every 0.7 s while `owed` is above 0. Each release flips `ring`.
- In the shader: the `ring` buffer keeps the side of 0.5 that `ring` was on last frame. When the side changes, `touch` fires one ring at turn 0, at a position hashed from `time`.

### 7.4 The pointer

- Loop over `pointers`. A pointer with `over` 0 is over the bare backdrop. It gets the wake, the shine halo and the red dot.
- The pointer velocity is `(at − was) / dt`, in points a second.
- A press fires once, on `down` 1 and `age` 0, at turn 0. It sends the fluid burst and the touch ring.

## 8. Flash safety

### 8.1 Measured in the prototype

On 2026-11-26 I added a flash meter to prototype B (`?flash=N`). It applies the engine rule to each pixel. A flash is a rise and then a fall of relative luminance by 0.1 (the WCAG 2.3.1 figure). A pixel is flashing while its last 4 flashes fit in 1 s. The meter finds the worst 340 × 256 window. "Strict" counts an 8 px block as a whole if any pixel in it flashes.

| Scenario (1700 × 764, 6 s) | Pixel | Strict | Frames over the limit (strict) |
|---|---|---|---|
| Idle | 14 pt | 50 pt | 0 |
| Busy turn (working, 3 helpers, a tool ring every 0.7 s) plus a stirring pointer and a press every 1.5 s | 16 pt | 67 pt | 0 |
| Presses at one spot, 2 a second | 21 pt | 82 pt | 0 |
| Presses at one spot, 5 a second (the positive control) | 41 pt | 111 pt | 34 of 90 |

The limit is a patch about 100 pt a side. Normal use stays under it with margin. Only press spam at one spot trips the strict reading.

### 8.2 Rules

- Every touch (wake, press, tool ring) goes into the touch tank, which forgets it within 1 s.
- The ambient ripple sources stay at 6.2 to 9.7 rad/s (about 1 to 1.5 pulses a second at a spot).
- At most 7 ambient sources and one tool ring every 0.7 s.
- Before any change to a rate, a strength or a gain, run the prototype meter on the busy scenario. The strict reading must stay under 80 pt.

## 9. The still picture (SVG)

The SVG shows on mobile, under Reduce Motion, and whenever the shader stops. It must look finished alone:

- Ground `#0A0A0B`.
- The dot grid as one `<pattern>`: 12 pt pitch, radius 0.15 pitch, brightness 0.2. Under the panel, the dim dots.
- The quoted label and the four crosshair marks, as in the shader.
- No red. Nothing moves, so there is no pointer dot and no REC dot.
- `preserveAspectRatio="xMidYMid slice"`, as olympus does.

## 10. The mod

### 10.1 Files

The same shape as olympus, in `~\.claude\mods\liquid`:

- `.claude-plugin/plugin.json`, `hooks/hooks.json`, `tsconfig.json`, `package.json`, `README.md`.
- `hooks/register.tsx`: the commands and hooks.
- `hooks/state.ts`: pure functions for the values and the ring queue.
- `hooks/look.ts`: the colours and the glass.
- `hooks/layout.ts`: every layout number, shared by the shader and the SVG.
- `hooks/scene.ts`: the shader.
- `hooks/scene.svg.ts`: the still picture.
- `tests/liquid.test.tsx`: `claude plugin test`.

### 10.2 Commands and switching

- `/liquid on | off`, stored in `$.store` key `off`, as `/olympus` does.
- Only one theme shows, and the last `$.theme.set` wins. One mod cannot read the other's store. So the README says: run `/olympus off` once, then `/liquid on`. Both settings persist.
- The mod joins `CLAUDE_CODE_PLUGIN_DIRS` only after the user approves that change.

### 10.3 Colours (`makeColors`, dark only)

- Surfaces and text: the olympus near-black greys (`#0A0A0B` to `#1C1C1F`, text `#E8E6E3`, `#BDBAB5`, `#8F8B86`).
- Accent: off-white, `#E8E6E3`.
- Danger: Nothing red, `#D71921`.
- Success, warning and pro: greys of different lightness (my call: `#C8C8C8`, `#A8A8A8`, `#8C8C8C`).
- Glass: blur 16, tint `#0A0A0B`, opacity 0.6. The prototype mock used the same glass.
- Work until `makeColors` reports no line that starts with "Desktop won't paint".

## 11. Build order

1. **Engine spike (gate).** Before the real shader, test three unknowns on Desktop with a throwaway mod:
   - Does flipping a value 1.4 times a second for 3 minutes clear the buffers? Watch a buffer that brightens a little each frame.
   - Does `composer` track the panel? Compare it with a screenshot. If it does, the walls follow `composer` (left and right edges plus a measured inset). Then a collapsed sidebar and a resize keep the walls right.
   - Run `claude plugin validate` on a skeleton with all 11 passes and real loop counts.
2. **The water.** Passes 1 to 6, 8 and 10 to 11, with the gains from section 6.5. Visual gate: the user compares it with prototype B.
3. **The touch layer and the pointer.** Passes 7 and 9, the red pointer dot, the press. Visual gate.
4. **Reactions.** `state.ts`, the ring queue, the hooks, and the values wiring. Tests first. Visual gate: a busy turn with subagents.
5. **The SVG, the colours and the commands.** Visual gate: the still picture alone (Reduce Motion), and the switch from olympus.
6. **A full session.** The user works for a day with LIQUID on. Watch for freezes and heat.

If step 1 shows that value changes clear the buffers, use this fallback: drop `ring`. While `working` is 1, the shader sends its own tool-like ring every 1.5 s from a random panel edge. Ask the user first.

## 12. Calls made without the user

- `fps: 30`, with `repeat: 2` on the tanks (section 6.5).
- The touch tank and its numbers. The prototype's long-lived click ring would trip the flash guard.
- The tool-ring queue: at most 4 owed, one every 0.7 s.
- A tool ring starts just outside a random point on a panel edge, so the wall seems to pulse.
- Subagent sources stop at 3.
- The spin-up boost after start and resize.
- The dot renderer as a one-texel-a-dot buffer plus the picture pass, instead of `shapes`. It keeps the prototype's exact look at one texel read a pixel.
- The SVG has no red and no motion.
- Greys for the success, warning and pro colours.
- Dark mode only.

## 13. Left to the builder

- Converting the prototype's CSS-pixel, y-down numbers to points, y-up.
- How the passes size their buffers (`scale` or `size`), within the engine limits.
- The source wander paths and the hash for tool-ring positions, copied or adapted from `common.js`.
- The exact easing of the spin-up boost. The time since `fresh` can live in the 1 × 1 `ring` buffer, next to the ring side.
- If the picture pass costs too much, draw the dots with `shapes` and `draw: 'points'` instead.

## 14. Risks

- **The buffer clear rule is not documented.** If many value changes clear the buffers, the water resets in busy turns. Build step 1 tests this first, and section 11 holds the fallback.
- **The flash numbers come from a prototype on a software GPU.** The engine may measure in another way. The busy scenario has about 33% margin on the strict reading, but only Desktop gives the real answer.
- **The cost on a weak GPU is not known yet.** The fallback in section 6.6 lowers detail. Steps 2 and 3 change the look.
- **The fixed gains come from one window size (1700 × 764).** On a much larger or smaller window, the lighting may look stronger or weaker than in the prototype.
- **The walls come from measured constants** unless `composer` works. A collapsed sidebar would then put the walls in the wrong place.
- **The water starts flat** at each session start and resize. The spin-up boost shortens this, but the user will see it.
