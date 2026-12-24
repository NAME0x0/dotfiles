# Olympus: ASCII live wallpaper for the Claude Desktop Code tab

Status: draft for approval, 2026-11-23. No code exists yet.

## 1. Intent

The user wants a live wallpaper for the Code tab of Claude Desktop. The subject is the Greek gods. The look is premium, mostly monochrome, and drawn in ASCII. Clawd, the Claude Code mascot, appears in the scene. The wallpaper must move and react, but it must never make text harder to read.

Success: the user keeps the wallpaper on for daily work. The text stays as easy to read as it is on the plain theme.

## 2. Goals, non-goals, anti-goals

Goals:

- The still picture (the SVG layer) is a finished, premium image without the shader.
- The shader layer makes the picture live. It reacts to the pointer, to Claude's activity and to the time of day.
- Every pixel behind text stays inside the contrast budget in section 5.

Non-goals:

- The CLI and Windows Terminal background. That is a separate project after this one.
- Sound (`theme.sound`) and message restyling (`theme.style`).
- A light-mode version (my call: see section 9).
- A public release. Clawd is Anthropic's artwork, so the mod stays in the user's own copy.

Anti-goals (a failure even if it works):

- Motion or bright detail behind the conversation column or the prompt box.
- Flicker, fast loops, or anything that pulls the eye while the user reads.
- A cheap "photo with an ASCII filter" look.
- A shader that drops frames or makes the laptop hot.

## 3. Constraints

These come from engine 2.1.330 and Desktop 6.28899.6.0.

- Only the Desktop Code tab and mobile draw a theme. The terminal draws nothing.
- `$.theme.set` runs once, at `session.start`. Each call replaces the whole theme. `$.theme.clear()` runs only when the user asks.
- The Backdrop answer holds `Box`, `Text`, `Svg` and at most one `Shader`.
- The SVG is pure vector, at most 131,072 characters. It may not contain images, `data:` URLs, base64, `foreignObject`, `@font-face`, `@import`, external `url()` or `href`, DOCTYPE, CDATA or backslashes in style. Every `id` contains a hyphen.
- The shader is TypeScript against `'claude-code/shader'`. It takes at most 8 `values`. The mod sends state changes only, never a stream on a timer.
- The shader has no wall clock and no knowledge of Claude's activity. The mod sends both as `values`.
- The engine freezes a shader that flashes: no spot may flip more than 3 times a second over a patch of about 100 points.
- The SVG shows alone on mobile, under Reduce Motion, and when the shader fails, flashes or runs too slowly.

## 4. Approaches

| Approach | What it gives | Cost |
|---|---|---|
| A. SVG only | A still ASCII picture with slow CSS loops. Safe everywhere. | No reaction to the pointer or to Claude. Loops repeat. |
| B. SVG + shader (chosen) | Everything in A, plus light, ripples and reactions on the GPU. Falls back to A by itself. | Most of the work and most of the risk is in the shader. |
| C. Shader only, procedural | Full freedom of motion. | Still needs an SVG for the fallback, so it costs more than B. |

The user chose B on 2026-11-23, after the `koi-pond` shader test passed on this machine.

## 5. The picture (SVG layer)

Layout, dark mode, about 1600 × 1000 points:

```
 ╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═╦═  Greek-key band
  .      *         .        ·           .        *       ▐▛██▜▌    Clawd on a
 ┃┃  @@%#*                                         *#%@@  ┃┃       column capital
 ┃┃ @@%%#*+=    ZEUS           conversation      =+*#%%@@ ┃┃
 ┃┃  @%#*+=-    faces right    column: stars     -=+*#%@  ┃┃  ATHENA
 ┃┃   %#*+=     ->             only, very faint  <-  =+*#%  ┃┃  faces left
 ┃┃  fluted                                        fluted   ┃┃
 ┃┃  column     ·        [  prompt box  ]     .    column   ┃┃
```

Parts:

- **Busts.** Zeus is on the left and faces right. Athena is on the right and faces left. Each bust is about 70 columns × 90 rows of glyphs. A nested `<svg>` pins each bust to its side, so the busts stay at the edges at any window width.
- **Source.** Each bust comes from a public-domain or CC0 photo of a real marble bust. Met Open Access is the first choice. The photo is a profile or a three-quarter view with even light and a plain background. It is mirrored if needed. The README records each source URL and its licence.
- **Conversion.** An offline script turns each photo into glyph rows with a density ramp (for example ` .:-=+*#%@`). Each bust has up to 3 tone layers, one fill colour per layer, so the SVG holds no per-glyph colour.
- **Font.** The font stack is Consolas, Cascadia Mono, ui-monospace, monospace. Each row has a fixed `textLength`, so the grid holds in any monospace font.
- **Frame.** Faint fluted columns stand behind each bust. A thin Greek-key band runs along the top. About 120 sparse star glyphs (`.` `·` `*` `+`) fill the sky.
- **Clawd.** Clawd sits on the right column capital, top right. Clawd uses the block-character shape from the Claude Code start screen, in terracotta `#D97757`. This is the only colour in the scene.
- **No CSS animation (my call).** The SVG is a still picture, as in the shipped `koi-pond` scene. All motion comes from the shader. Reasons: the docs do not say whether the shader sees CSS motion in the SVG, so motion could double; and Reduce Motion needs a still picture anyway.

Contrast budget (checkable numbers):

- The ground is `#0A0A0B`. Text is near-white, about `#E8E6E3`.
- Bust glyphs are 6% to 22% grey (`#0F0F0F` to `#383838`).
- The middle 50% of the width holds stars only, at 10% grey (`#1A1A1A`) or less.
- After the shader adds its light, no pixel goes above 28% grey (`#474747`). Text on `#474747` still has a contrast of about 7.8:1, even with no glass. Clawd and the gods' eyes are the only exceptions, and they stay outside the conversation column.
- Glass is on: blur 16, opacity 0.6, a near-black tint. It frosts the panels over the picture.

Size budget: the whole SVG stays at or under 100,000 characters, which leaves room under the 131,072 limit.

## 6. The life (shader layer)

The shader reads the SVG picture with `scene.sample` and changes its light. It does not redraw the glyphs. The SVG text stays crisp, and the fallback looks the same as the live picture at rest.

Motion (the timings are starting targets; the motion-design skill sets the final easing):

| Effect | What the user sees | Limit |
|---|---|---|
| Light | Light falls on the busts from one side. A pseudo-normal from the brightness gradient gives the marble shape. | Peak +6% grey. |
| Light sweep | A soft band of light crosses the scene once every 40 s or so. | Peak +6% grey. |
| Shimmer | Each glyph cell changes brightness slowly, like dust in light. | ±10% of the cell's own value. Under 0.5 changes a second. |
| Pointer glow | A soft glow of about 120 pt follows the pointer over the bare backdrop only. | +4% grey. None over the app. |
| Press ripple | One sand ring per press on the bare backdrop. It grows to about 240 pt and fades within 0.9 s. Glyphs shift by 3 pt at most. | +8% grey. Each spot sees the ring once. |
| Prompt-box fade | Glyphs fade to nothing near the prompt box, from the shader's `composer` rectangle. | Zero inside the box plus a 24 pt margin. |
| Claude working | The gods' eyes glow with a slow pulse of about 2.4 s. Clawd walks along the capital. | Eyes stay in the side bands. |
| Time of day | Morning light comes from the left. Evening light comes from the right. At night the scene is 20% dimmer and the light comes from above. | Changes ease over seconds. |

Values sent by the mod (5 of the 8 allowed):

- `working` 0–1: set to 1 at `turn.start` and to 0 at `turn.complete`.
- `hour` 0–24: the local hour. The mod sets it at `session.start` and refreshes it at each turn event. This is a state change, not a timer.
- `helpers` 0–4: the number of running subagents. Each one adds a little light to the eyes.
- `waiting` 0–1: Claude waits for the user (for example, a permission prompt). Clawd stops and looks out.
- `trouble` 0–1: the last tool call failed. The light turns a little colder until the next good result.

If no engine event reports `helpers`, `waiting` or `trouble`, the builder drops that value. `working` and `hour` are required.

Clawd's walk: the shader copies Clawd's resting pixels to a moving spot on the capital and fills the resting spot with the ground colour. Clawd therefore rests on plain ground, with no stars behind. With no shader, Clawd sits still.

The eye and Clawd positions come from the same layout numbers as the SVG. A test checks that the shader and the SVG use the same numbers.

## 7. The mod

- Name: `olympus`. Folder: `~\.claude\mods\olympus\`. The user's other 16 mods live in the same place.
- Theme: one `$.theme.set` at `session.start`, with a scene backdrop, glass, and a dark-only palette from `makeColors`. The work stops only when `makeColors` reports no "Desktop won't paint" problems.
- Backdrop hook: on `desktop`, it returns `<Shader module="./scene.ts" values={...}><Svg .../></Shader>`. On `mobile`, it returns the same tree, and mobile shows the SVG.
- Events: `turn.start`, `turn.complete` and the tool-call result update the values, then call `$.ui.invalidate('ui.render')`.
- Command (my call): `/olympus off` clears the theme and remembers the choice in `$.store`. `/olympus on` sets it again.
- Loading in Desktop: verified 2026-11-23. The user ran `/script-runs` in a Desktop Code tab session, and `script-guard` answered. So the Desktop Code tab loads mods from `CLAUDE_CODE_PLUGIN_DIRS`. `olympus` joins that list in `~/.claude/settings.json`.
- Build files: source photos, the conversion script and its output go to `E:\TOOLS\olympus-build\`. The mod holds only the generated SVG text.

## 8. Build order

Each step ends with something the user can see or test. The build can stop after step 3.

1. **Probe.** A 10-line shader that only darkens the picture checks the mod's own load path and the cost report. (The Desktop load path for `CLAUDE_CODE_PLUGIN_DIRS` passed on 2026-11-23.)
2. **Sources.** Pick the two photos, convert them, and show the user a preview of the ASCII busts before they go into the mod.
3. **SVG layer.** The full still picture, the palette, glass and the `/olympus` command. The user reviews it in Desktop with a screenshot. If the busts sit under the side panels, the layout moves.
4. **Shader, light.** Light, light sweep, shimmer and the prompt-box fade.
5. **Shader, touch.** Pointer glow and press ripple.
6. **Shader, state.** `working`, `hour`, `helpers`, `waiting`, `trouble`, the eye glow and Clawd's walk.
7. **Checks.** `tsc -p`, `claude plugin validate` (the shader cost and the SVG rules) and `claude plugin test`. Tests cover: one `theme.set` at start, the Backdrop tree on each surface, value changes on turn events, the off command, the SVG size, and hyphenated ids.

## 9. Calls made without the user

- **Dark mode only.** Windows is set to dark. A palette with only `dark` inputs makes Desktop dark while the theme is on.
- **Zeus and Athena.** They are the most recognisable busts with good public-domain photos. Other gods are a swap of source photos.
- **No CSS animation in the SVG.** See section 5.
- **No glyph redraw in the shader.** The shader changes light only. A shader that redraws glyphs costs more and looks different from the fallback.
- **Ripples and glow on the bare backdrop only.** A ripple under text would pull the eye while the user selects text.
- **The `/olympus on|off` command.**

## 10. Left to the builder

- The exact photos, within the rules in section 5.
- The glyph ramp, the cell size and the tone thresholds.
- The shader's pass structure and the final easing curves.
- The conversion script's language and its tools.
- The test fixtures.

## 11. Risks

- **Busts under the side panels.** The Code tab may cover the window edges. Glass blurs what is under it, so step 3 checks the layout in Desktop.
- **Shader cost.** The pseudo-normal light needs several samples a pixel. `claude plugin validate` reports the cost at each step. If the cost is too high, the light becomes a flat sweep.
- **Photo quality.** A bust photo with a busy background converts badly. Step 2 shows the result before the build goes on.
- **Clawd's licence.** Clawd is Anthropic's artwork. If the mod is ever shared, replace Clawd with an original figure.
