# claude-mods

Function-hook mods for Claude Code (CLI and app). This is the public copy in the dotfiles repo. Personal mods are not in it.

## Loading

Each mod folder is listed in `env.CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`
(`;`-separated). New sessions load them; `claude plugin list` shows them as `<name>@inline`.
`install.ps1 -Components claude` copies the mods to `~/.claude/mods` and adds the folders to that list.

`liquid` and `olympus` build their pictures from source. After a copy, run `node tools/compose.mjs` in each
of the two folders. The installer does this for you. It needs a Node version that runs TypeScript files directly
(tested with Node 25).

## Checking

- `just check` (or `scripts/check.sh`): validate, test and type-check every mod. Set `TSC` to the path of
  TypeScript's `bin/tsc` first.
- `just test <mod>`, `just validate <mod>`, `just typecheck <mod>`: one mod.
- `just e2e`: headless CLI smoke run (spends a little Haiku usage).

## Mods

| Mod | Kind | What it does |
|---|---|---|
| hub | core | `$.hub` API, hub band above the prompt, `/hub` panel, recent-projects tile |
| quirk-guard | guard | Blocks pkill and backslash heredocs; keeps gstack state out of repos |
| push-guard | guard | Blocks commits/pushes carrying secrets or credential files |
| cli-coach | guard | Rewrites safe grep/find to rg/fd; nudges CLI habits |
| config-sentinel | guard | Parses configs after edits; backs up configs outside git |
| limit-pilot | producer | Paces 5h/7d usage; winds down before the cap |
| server-steward | producer | Tracks and stops dev servers the session started |
| compaction-counter | producer | Counts compactions; nudges at 4 |
| context-diet | producer | Shrinks screenshots; blocks unchanged re-reads |
| temp-janitor | producer | Keeps screenshots in temp/; cleans them at session end |
| codex-pilot | producer | Codex workflow note, remembered model/effort, CLI health |
| olympus | theme | Desktop Code-tab wallpaper: two ASCII marble busts (CC0 sources, see `olympus/art/SOURCES.md`) |
| liquid | theme | Desktop Code-tab wallpaper of dot-matrix water, and the LIQUID Windows Terminal shader (`liquid/terminal/`) |

Keep only one of `olympus` and `liquid` on: both set the theme when a session starts.
