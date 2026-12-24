# Olympus

A live wallpaper for the Code tab of Claude Desktop. Two marble busts, Zeus and Athena, are drawn in faint ASCII at the sides of the window. Each one stands in front of a fluted column, under a Greek-key band and a sparse field of stars. Clawd sits on Athena's column. The picture is monochrome and dim, so text stays easy to read. A GPU shader adds slow light and small reactions. If the shader cannot play, the still picture shows alone.

The terminal and editors draw no wallpaper. Only the Desktop Code tab (and the mobile app, as a still picture) shows it.

## Use

- The mod loads from `CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`. Open a new Desktop Code tab session after a change.
- `/olympus off` removes the wallpaper and keeps it off in later sessions. `/olympus on` brings it back.
- After you resize the window, open a new session. Desktop may keep the picture laid out for the old size, and the faces can then slide under the conversation panel.
- The layout assumes the sidebar is open. With the sidebar closed, the conversation panel moves left and covers Zeus's face.
- Keep `/custom-theme off` while Olympus is on. The theme-examples plugin also sets a theme when a session starts, and the last theme set wins.

## Sources and licences

The busts come from two CC0 photos from The Metropolitan Museum of Art's Open Access programme. See [art/SOURCES.md](art/SOURCES.md) for each object, photo, licence and the exact conversion options.

## Rebuild

1. Convert a photo: `python tools/ascii_bust.py <photo> --name <name> <options> --out art/<name>.json --preview <png>`. The options for each bust are in `art/SOURCES.md`.
2. Compose the picture: `node tools/compose.mjs`. This writes `hooks/scene.svg.ts` and the layout block in `hooks/scene.ts`. Move things in `hooks/layout.ts` only, never in the generated files. Git ignores `hooks/scene.svg.ts`, so run this once after a fresh clone, before the mod can load.
3. Check: `python -m unittest tools/test_ascii_bust.py`, `node --test checks/svg.check.mjs checks/layout.check.mjs`, `claude plugin test .` and `claude plugin validate .`.

## Clawd

Clawd is Anthropic's artwork, for personal use only. His rows live in `private/clawd.json`, which git ignores, and the built `hooks/scene.svg.ts` that holds him is ignored too. Without that file, the picture has no Clawd. Do not share `private/` or the built picture.
