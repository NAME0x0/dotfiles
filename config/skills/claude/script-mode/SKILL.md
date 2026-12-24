---
name: script-mode
description: Use when a task needs several tool calls that could run in parallel or feed each other - the same change across many files, a search whose results need counting or filtering, reading many files to extract a few facts, several independent commands, or many rea/context7 MCP calls whose results feed each other - or when a shell pipeline (xargs, sed, sd, for-loops) fails on Windows paths. Also when Code Mode is unavailable (Desktop Code tab, VS Code, Remote Control, cloud, -p).
---

# Script Mode

Code Mode without REPL tool. One Node script runs through sandboxed runner, stdout carries only answer. Runner snapshots project before + after: every run undoable.

**Skip when:** 1-2 plain commands; edits user wants reviewed as diffs; MCP servers outside policy (Claude Docs, Gmail, Drive, Figma, GitHub MCP: use normal tools or read-only `gh`).

## Safety line (enforced at run time)

| Inside script | Own visible Bash call |
|---|---|
| read, list, search files; `rg fd jq yq eza`; read-only git | push, commit, delete, reset, checkout, clean, rebase |
| create/edit files under root (fs, `sd`, `ruff check\|format`) | tests, builds, config-loading tools (npm, npx, pytest, `node --test`, cargo, go, tsc, prettier, eslint) |
| `node --check <files>` | installs, writes outside root, `.git/` writes, network writes |
| static MCP tools via `mcp()` | rea runtime/device/browser tools, other MCP servers |

Guard refuses right column with `script-mode: blocked <what>: <rule>`. Blocked = do it as own call. Never rewrite script to dodge.

## Recipe

1. Write script with Write tool to session scratchpad dir (none: `<project>/temp/`). Never heredoc.
2. Task deletes files: delete first, own call.
3. Run: `node ~/.claude/skills/script-mode/lib/run.mjs "<script>" "<project root>" [--apply] [--net] [--timeout <s>]`. Script gets root as `argv[2]`. Tree clean at task start: `--apply` directly. Else dry run first.
4. Read trailer: `script-mode: run <id>: N files changed. Undo: ...`.
5. Tests, commit, push: own calls after.

Root = one project folder (not drive root, not home). Nested repos inside root: writes there blocked, not covered; use inner repo as root. First run on big repo: snapshot slow (minutes at ~20k files), later runs ~2-5 s.

## MCP inside scripts

Needs the MCP SDK once: `npm install --prefix ~/.script-mode @modelcontextprotocol/sdk` (or under `SCRIPT_MODE_HOME`).

```js
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const { mcp } = await import(pathToFileURL(`${os.homedir()}/.claude/skills/script-mode/lib/mcp.mjs`).href);
const rea = await mcp('rea');                 // stdio, ~17 s first start
await rea.call('open_binary', { path: 'C:/x/app.exe' });
// ... many static calls, filter in script ...
await rea.call('close_binary', {}); await rea.close();
const c7 = await mcp('context7');             // http: run with --net
```

Allowed: `lib/policy.json` → `mcp.servers` (rea, rea-psp: 132 static tools; context7: all). 1-3 rea calls: normal MCP tools instead (startup cost).

## Undo

- Snapshots: shadow git in `~/.script-mode` (or `SCRIPT_MODE_HOME`), never project `.git`.
- Undo: `/script-rewind <id>` (script-guard mod, when installed; id from trailer) or the trailer's `node .../rewind.mjs <id> --root <root>`; add `--dry-run` to preview. Interrupted run (Esc, killed task) is finalized and rewindable; dry-run it first.
- Claude rewinds only own failed run or on request. Never `--force` (user only; mod blocks it).
- File changed after run = conflict, kept. Exit 3 + `newerRuns` → rewind those first.
- Not covered: `node_modules .venv venv __pycache__ target .next .turbo .cache`, ignored files a run modified, files > 50 MB, nested repos.

## Escape

script-guard is a separate Claude Code mod that sends scratch scripts through the runner. Without it, nothing forces the runner. With it, `# script-guard: allow` in command lets non-runner scratch script run. Only for scripts needing tools outside policy (ffmpeg, Playwright, network writes, writes outside one root).

## Output contract

stdout = one compact JSON: counts, short lists (≤30), residual check after apply. No file bodies, no raw dumps. Runner cuts at 20,000 chars.

## Template

```js
// node <lib>/run.mjs task.mjs <root> [--apply]
import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
const sh = promisify(execFile);
const ROOT = process.argv[2], APPLY = process.argv.includes('--apply');
const { stdout } = await sh('git', ['ls-files', '*.js'], { cwd: ROOT });
const files = stdout.split('\n').filter(Boolean);
const texts = await Promise.all(files.map(f => readFile(path.join(ROOT, f), 'utf8')));
const edits = files.flatMap((f, i) => {
  const next = texts[i].replace(/\bfetchUser\b/g, 'loadUser');
  return next === texts[i] ? [] : [[f, next]];
});
let left = null;
if (APPLY) {
  await Promise.all(edits.map(([f, t]) => writeFile(path.join(ROOT, f), t)));
  const again = await Promise.all(files.map(f => readFile(path.join(ROOT, f), 'utf8')));
  left = again.filter(t => /\bfetchUser\b/.test(t)).length;
}
console.log(JSON.stringify({ apply: APPLY, edited: edits.length, left }));
```

## Common mistakes

| Thought | Fix |
|---|---|
| "Push/rm at end of script, saves a call" | Guard blocks. Own call. |
| "Blocked, rewrite around it" | Blocked op belongs outside script. Own call. |
| "Run tests inside script" | Test runners run project code: own call. |
| "Print all hits, decide after" | Aggregate in script. Print counts. |
| "rg found nothing, script crashed" | rg exits 1 on no match. Catch or `Promise.allSettled`. |
| "Script needs internet" | `--net`: GET/HEAD to listed hosts; MCP hosts any method. |
| "Long rea analysis timed out" | `rea.call(tool, args, { timeout })` (default 10 min). |
