# Script Mode v2: sandbox, MCP access and rewind — design

Date: 2026-11-21. Status: approach approved by the user; this document is under review.

> Public copy note: this design was written on the author's machine. `E:\TOOLS\script-mode` below is now
> `~/.script-mode` by default (set `SCRIPT_MODE_HOME` to move it). The guard mods it names (script-guard,
> c-drive-guard, train-guard) are not in this repo.

## 1. Intent

Claude Code's Code Mode lets Claude do batch work in code. It works only in an interactive terminal session. Script Mode v1 (the `script-mode` skill at `~/.claude/skills/script-mode/`) copies the idea: Claude writes one Node script and runs it with one Bash call.

v1 has three gaps:

1. Scripts cannot call MCP tools.
2. The safety line ("boundary A") is only an instruction. Hooks see `node task.mjs`, not the commands inside it.
3. `/rewind` cannot undo script edits.

v2 closes these gaps. The user wants it for long-term use on every surface: terminal, Desktop Code tab, VS Code and Remote Control.

## 2. Goals, non-goals, anti-goals

Goals:

- G1. Scripts can call tools on local stdio MCP servers (rea, rea-psp) and public HTTP MCP servers (context7). A per-server tool policy controls which tools.
- G2. Boundary A is enforced at run time, not by instruction.
- G3. Every script run can be undone. This includes writes by child tools (formatters, builds), created files and deleted files.
- G4. Claude cannot skip the runner by accident.
- G5. It works on Windows 11 with Node 25, from both the Bash tool (Git Bash) and the PowerShell tool.

Non-goals:

- Scripts that call claude.ai connectors (Claude Docs, Gmail, Drive, Calendar), Figma or the GitHub MCP server. Claude holds their authentication. Read-only `gh` covers GitHub.
- Protection against a hostile script. The threat is model drift and mistakes.
- A hook into Claude Code's own `/rewind`.
- Shared state with the MCP server instances of the session.

Anti-goals (failure even if everything else works):

- A rewind that overwrites edits made after the run, by Claude's Edit tool or by the user.
- Any change to the project's own `.git` (index, refs, stash, config).
- Large data on drive C:. The user rule is: large tools, caches and data go on `E:\TOOLS`.
- A guard so strict that the v1 recipe (read, search, edit inside root) fails.
- A silent block. Every blocked operation must fail with a one-line reason that names the rule.

## 3. Constraints (verified on 2026-11-21)

- Node is v25.6.1. With `--permission`, Node blocks writes outside `--allow-fs-write`, blocks child processes without `--allow-child-process` and blocks network without `--allow-net`. A child process that Node allows runs with no limits.
- Mod engine API, as used in `~/.claude/mods/push-guard` and `server-steward`:
  - `on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => ...)` returns `{ deny: string }` or `next(e)`. `e.command` is the command text.
  - Slash commands: `$.command.register({ name, description })` and `on('command.run', { command }, async $ => ({ text }))`.
  - `$.process.run(argv, { timeoutMs })` runs a process.
  - Tests use `claude plugin test <dir>` with `claude-code/testing`.
  - Mod slash commands are not routed in `claude -p`.
  - A hook that does work after `next()` needs `.catch(...)`.
  - Node can strip types from `.ts` files but not from `.tsx` files.
- Mods load through `env.CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`. A new mod must go in its folder and also in that list.
- The Bash tool collapses backslashes in heredocs. Write files with the Write tool.
- `@modelcontextprotocol/sdk` is version 1.32.2 (released 2026-10-23) and needs Node 18 or later.
- MCP configuration in `~/.claude.json`:
  - user `mcpServers.rea`: stdio, `cmd.exe /d /c npx -y rea-agents@6.7.0 mcp`
  - user `mcpServers.rea-psp`: stdio, `wsl.exe -d archlinux -e /home/archuser/opt/rea.sh mcp`
  - user `mcpServers.github` and `figma`: http with OAuth (out of scope)
  - `projects["~"].mcpServers.context7`: http, `https://mcp.context7.com/mcp`, no headers
- The guard mods (push-guard, c-drive-guard, train-guard) match the Bash command text only.

## 4. Approaches

1. **Run-time sandbox (chosen).** It combines the Node permission model, a preloaded guard, shadow-git snapshots and a mod that forces the runner. Node itself enforces the write limit. The preload checks child commands. Rewind covers all writes.
2. **Static scan only.** The mod reads the script text and denies bad patterns, and `git stash` gives the undo. Rejected: computed strings defeat a text scan, and there is no undo outside git or for untracked files.
3. **Copy and apply.** Each script runs on a copy of the project (container or WSL), and the diff is applied back. Rejected: every run is slow, and Docker or WSL adds friction on Windows.

The user chose approach 1 on 2026-11-21. The user then asked to close the rewind gaps for child-tool writes. For that reason this design uses shadow-git snapshots instead of a per-write journal: the snapshots cover writes from the script and from its children.

## 5. Design

### 5.1 Layout

- `~/.claude/skills/script-mode/`
  - `SKILL.md` (updated)
  - `lib/run.mjs`, `lib/guard.mjs`, `lib/mcp.mjs`, `lib/snapshot.mjs`, `lib/rewind.mjs`, `lib/policy.json`
  - `lib/tests/*.test.mjs` (run with `node --test`)
  - `docs/` (this document)
- `E:\TOOLS\script-mode\`
  - `node_modules\` (MCP SDK)
  - `shadow\<rootKey>.git\` (one bare repository per project root)
  - `runs\<runId>.json` (one record per run)
- `~/.claude/mods/script-guard/` (mod: hook, `/script-rewind`, `/script-runs`, tests)

### 5.2 Runner (`run.mjs`)

Usage: `node ~/.claude/skills/script-mode/lib/run.mjs <script> <root> [--apply] [--net] [--timeout <s>] [-- <script args>]`

Steps:

1. Resolve `<root>` to an absolute path. It must exist. Refuse a drive root, the user home folder and any folder under `C:\Windows` or `C:\Program Files`.
2. Make a run id in the form `YYYYMMDD-HHMMSS-<4 hex>`.
3. Take the "pre" snapshot (5.5).
4. Start `process.execPath` with these arguments: `--permission --allow-fs-read=* --allow-fs-write=<root> --allow-child-process [--allow-net] --import <guard.mjs> <script> <root> [--apply] [script args]`. Set these environment variables: `SCRIPT_MODE_ROOT`, `SCRIPT_MODE_RUN`, `SCRIPT_MODE_POLICY` and `SCRIPT_MODE_NET` (`0` or `1`).
5. Pass stdout and stderr through. Cap stdout at 20,000 characters and add a note when the cap applies.
6. When the script ends for any reason (normal exit, error, crash or timeout), take the "post" snapshot. Compute the changed paths and write `runs/<runId>.json`.
7. Print one trailer line on stderr: `script-mode: run <id>: <n> files changed. Undo: /script-rewind <id> or node <lib>/rewind.mjs <id>`. If nothing changed, print `script-mode: run <id>: no changes`.
8. Exit with the script's exit code. The default timeout is 600 seconds.

### 5.3 Guard (`guard.mjs`, preloaded with `--import`)

Child processes:

- Wrap `spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync` and `fork` in `node:child_process`. Then call `module.syncBuiltinESMExports()`, so that ESM named imports get the wrapped functions.
- Put the decision logic in a pure exported function: `decide(argv, { root, policy, shell }) -> { ok: true } | { deny: string }`. Unit tests cover it.
- Command strings (`exec`, or `shell: true`): reject shell metacharacters (`;`, `&`, `|`, `>`, `<`, backtick, `$(`) and newlines. Otherwise split the string into argv and decide on that.
- Allow these commands. The allowlist lives in `policy.json`.
  - `git`, read-only subcommands only: `status`, `log`, `diff`, `show`, `ls-files`, `ls-tree`, `grep`, `rev-parse`, `blame`, `cat-file`, `describe`, `shortlog`, `merge-base`, `branch` (listing only), `remote -v`, `remote show`, `config --get`.
  - `rg`, `fd`, `eza`, `jq`, `yq`.
  - `node --check` and `node --test`.
  - Formatters and fixers, but only when every path argument resolves inside root: `sd`, `prettier`, `eslint`, `ruff check`, `ruff format`, `cargo fmt`.
  - Checkers and test runners: `tsc --noEmit`, `pytest`, `python -m pytest`, `python -m unittest`, `python -m py_compile`, `cargo check`, `cargo test`, `cargo clippy`, `go vet`, `go test`.
  - `npm test` and `npm run <name>`, only when `<root>/package.json` is unchanged since the script started. The guard hashes the file at preload time.
  - `npx <bin>`, only when `<root>/node_modules/.bin/<bin>` exists, and never with `-y`, `--yes` or `-p`.
  - Read-only `gh`: `gh api` with no `-X` or `--method` other than GET, and no `-f`, `-F`, `--field`, `--raw-field` or `--input`. Also `gh issue`, `gh pr`, `gh repo`, `gh run` and `gh release` with `list`, `view`, `diff` or `checks`, and `gh search`.
  - The exact argv of an MCP server that `mcp.mjs` starts (5.4).
- Deny everything else. This includes shells (`cmd`, `powershell`, `pwsh`, `bash`, `sh`, `wsl`), except as an exact MCP server argv.

File system:

- Node enforces the write root.
- The guard also blocks deletes inside root: it wraps `rm`, `rmdir` and `unlink` (sync, callback and promise forms) to throw. Boundary A keeps deletes out of scripts.
- `rename` inside root stays allowed.

Network:

- Without `--net`, Node blocks all network use.
- With `--net`, the guard wraps `fetch` and the `http` and `https` request functions. It allows only GET and HEAD, and only to hosts in `policy.net.getHosts`.
- `mcp.mjs` gets the unwrapped `fetch` through a private handle, and only for hosts of configured MCP HTTP servers.

Every block throws `Error('script-mode: blocked <what>: <rule>')` and writes the same line to stderr.

### 5.4 MCP helper (`mcp.mjs`)

API:

```js
import { mcp } from '<lib>/mcp.mjs'
const rea = await mcp('rea')                 // connect
const tools = await rea.tools()              // names + schemas
const r = await rea.call('binary_overview', { path: 'C:/x/app.exe' })
await rea.close()
```

Behavior:

- Read server settings from `~/.claude.json` in this order: the user `mcpServers`, then `projects[<root or a parent>].mcpServers`, then `projects[<user home>].mcpServers`, then `policy.mcp.extraServers`. The home step makes context7 work for roots on `D:\` and `E:\`. (Decision 8.4.)
- Allow only servers listed in `policy.mcp.servers`.
- Connect stdio servers with `StdioClientTransport`, using the exact configured command, args and env. The guard allows exactly that argv.
- Connect HTTP servers with `StreamableHTTPClientTransport`. There is no OAuth support. A server that needs a login fails with a clear message.
- Tool policy for each server is either `allow: "*"` (context7 only) or an explicit `allow` list. A call to a tool that is not allowed throws before anything is sent.
- For rea and rea-psp, the allow list holds only static-analysis tools: tools that read files that are already on disk, and tools that annotate the analysis database (comments, names, bookmarks, unknowns). Everything else is denied. That includes any tool that runs, attaches to, observes or drives a process, device, browser or Electron target (`observe_*`, runtime `trace_*`, `capture_*`, `*frida*`, `*gdb*`, `*rizin_debug*`, `*_adb_*`, `instrument_*`). It also includes raw-command tools (`execute_rizin_command`, `cutter_command`) and tools that pull, extract or export files (`pull_*`, `extract_*`, `export_*`, `import_*`). The builder makes the exact list from `rea.tools()` (names and descriptions), records it in `policy.json` and writes a test for every denied family. (Decision 8.5.)
- Return `structuredContent` when the server sends it. Otherwise return the parsed text content.
- MCP servers run as unrestricted child processes, the same as under Claude. Their own file writes are outside the Node permission model and outside the snapshot when they go outside root.
- Load the SDK from `E:\TOOLS\script-mode\node_modules` by absolute path. Scripts never import it directly.

### 5.5 Snapshots (`snapshot.mjs`)

- There is one bare shadow repository per root at `E:\TOOLS\script-mode\shadow\<first 16 hex of sha1(lower-case root)>.git`.
  - Config: `core.autocrlf=false`, `core.safecrlf=false`, `core.longpaths=true`, `core.quotepath=off`, `gc.auto=0`.
  - `info/exclude` lists `.git/`, `node_modules/`, `.venv/`, `venv/`, `__pycache__/`, `target/`, `.next/`, `.turbo/` and `.cache/`.
- To take a snapshot, run `git --git-dir=<S> --work-tree=<root> add -A` with `GIT_INDEX_FILE=<S>/index`, then `write-tree`. The result is a tree id. The shadow index keeps a stat cache, so later snapshots are fast. The `.gitignore` files in root apply.
- Do not store files larger than 50 MB. Rewind reports them as "not covered".
- Ignored files: at pre and at post, list the ignored files that exist outside the excluded folders, with size and mtime. The run record keeps both lists.
- Refs `refs/runs/<runId>/pre` and `refs/runs/<runId>/post` point at the two trees, so that garbage collection keeps them.
- Pruning: keep runs for 14 days or the last 200 runs per root, whichever keeps more. Prune when the runner starts, and run `git gc --prune=now` at most once a day per shadow repository.
- The project's own `.git` is never read for writing and never changed.

### 5.6 Rewind (`rewind.mjs`)

- `rewind.mjs --list [--root <r>]` prints the runs: id, time, root, script, number of changed files and rewind state.
- `rewind.mjs <runId> | --last [--root <r>] [--dry-run] [--force]` undoes one run:
  - For each path in `diff-tree -r --name-status --no-renames pre post`, hash the current file with `git hash-object --no-filters`.
  - If the current file matches post (or both are absent), restore pre. Write the pre blob's raw bytes from `cat-file`, or delete the file if pre does not have it.
  - Otherwise there is a conflict. Skip the file and report it, unless `--force` is given.
  - Ignored files that the run created: delete each one if its size and mtime still match the post list.
  - Ignored files that the run changed: report them as "not restorable". This is the residual gap.
- Mark the run as rewound in its record. Rewinding the same run again does nothing.
- If a newer run touched the same files, those files show as conflicts. The report tells the user to rewind the newer runs first.
- Rewind is a deliberate, visible command. A script never calls it.

### 5.7 Mod `script-guard`

Hook on `tool.call` for Bash and PowerShell:

- Deny `node` or `node.exe` running a `.mjs`, `.js` or `.cjs` file in the session scratchpad, in `%TEMP%` or in `<cwd>/temp/`, unless the command runs `run.mjs`. The message gives the exact runner command.
- Deny `node -e`, `--eval`, `-p` and `--print` when the code mentions `child_process`, `spawn`, `exec`, `writeFile`, `appendFile`, `rm(`, `rmSync`, `unlink`, `rename` or `fetch(`.
- Deny `run.mjs` with a root that the runner would refuse (5.2, step 1).
- Deny `rewind.mjs` with `--force` from a Bash or PowerShell call. Only the user can force a rewind, through `/script-rewind --force`. (Decision 8.3.)
- Escape: a command that has the comment `# script-guard: allow` goes through. This is for helper scripts that need tools outside the policy, such as ffmpeg, Playwright, network writes or writes outside one root. The deny message explains the escape and says when it is correct. This follows the `# push-guard: allow` pattern. (Decision 8.2.)
- Let everything else through, such as a project's own `node scripts/x.js` and `npm run`.
- If the hook itself fails: deny commands that match the script patterns, and let all others through.

Slash commands:

- `/script-rewind [<id> | last] [--force] [--dry-run]` runs `rewind.mjs` and returns its output.
- `/script-runs` runs `rewind.mjs --list` for the session's working folder.

Tests use `claude plugin test`. The mod goes in `CLAUDE_CODE_PLUGIN_DIRS`.

### 5.8 Skill and CLAUDE.md

- `SKILL.md`: the recipe uses the runner. Add short sections on MCP use, rewind and the `--net` flag. Keep the safety table. Keep it under about 600 words.
- The `CLAUDE.md` trigger line names the runner.

## 6. Verification the builder must run

1. Unit tests: at least 40 `decide()` cases, covering allowed and denied commands, path arguments, metacharacter strings, `gh` variants, `npx` and `npm run` with a changed `package.json`.
2. Integration on a throwaway repository with a local bare "origin":
   - A write outside root fails with `ERR_ACCESS_DENIED`, and nothing is written.
   - `execFile('git', ['push'])`, `exec('git commit -m x')`, `spawn('cmd', ['/c', 'del x'])` and `fs.rmSync` are each blocked.
   - An in-process edit of 19 files, rewound, is byte-identical to before. Include CRLF files.
   - Edits by a child writer (`sd`), rewound, are restored.
   - A created tracked-folder file and a created ignored file are both deleted by rewind.
   - An edit after the run (as if from the Edit tool) shows as a conflict and is kept. `--force` restores it.
   - The project's `.git` is untouched: the `.git/index` hash and `git status` are the same before the run, after the run and after the rewind.
   - A root without git works.
3. MCP: context7 `resolve-library-id` from a script. rea `binary_overview` on a small Windows exe, then close. A denied rea tool throws.
4. Mod: test-kit cases for every deny and allow pattern, and for the slash command text.
5. End to end: one headless `claude -p` run of the v1 fixture prompt. It must use `run.mjs`, the trailer must show the run id, and `rewind.mjs` must undo it.
6. Speed: time the first and the second snapshot on a real repository. A spike on 2026-11-21 measured a 496-file repository: 6.8 s for the first snapshot and 0.18 s for later ones, and the project index was untouched.
7. Surfaces: test the hook and `/script-runs` in a Desktop Code tab local session. The user does this step, because Claude cannot drive the Desktop app here. Record the result for VS Code as "not verified" unless the user tests it.

## 7. Left to the builder

- `--allow-fs-write` syntax: a spike on 2026-11-21 showed that the plain folder, the folder with `\*` and the forward-slash form all work. Nested folders are allowed, and a sibling folder with the same name prefix (`root2`) is denied. Use the plain folder.
- How to skip files larger than 50 MB in the snapshot.
- Whether the cross-spawn inside `StdioClientTransport` wraps `cmd.exe` again on Windows. Adjust the exact-argv match to what really spawns.
- The output cap and the default timeout values.

## 8. Decisions after the builder review (Claude's calls, for the user to check)

8.1. **Surfaces.** The official mods overview says mods run in Desktop Code tab local sessions, except WSL and SSH sessions. Remote Control sessions run on this computer, so the hooks run there too. Cloud sessions do not get this mod. VS Code is not verified. Where the mod does not run, `rewind.mjs` still works through a Bash call. G4 is weaker on such a surface, and the skill text says so. No second mechanism is built now.

8.2. **Hook scope.** The rule stays broad: every Node script in the scratchpad, `%TEMP%` or `<cwd>/temp/` must use the runner. Helper scripts from other workflows (render, capture, browser) use the visible `# script-guard: allow` escape. Reason: a narrow rule would need Claude to mark its own scripts, and Claude would forget. An escape that is visible in the transcript keeps the user able to audit.

8.3. **Who may rewind.** Claude may run `rewind.mjs` without `--force`, but only for its own run when that run failed partway, or when the user asks. A plain rewind never overwrites later edits, because of the conflict check. `--force` is for the user only, through `/script-rewind --force`. The hook denies `--force` from Bash.

8.4. **context7 from other roots.** The lookup adds `projects[<user home>]` and `policy.mcp.extraServers` (see 5.4). Verification step 3 uses a root on `D:\`.

8.6. **No project-code runners inside scripts (ruling during Task 1 review).** Test runners, build tools and config-loading tools run code that the script itself can write inside root: `node --test`, pytest, `python -m`, cargo, go, npm, npx, tsc, prettier and eslint. The child process runs that code without Node's limits, which breaks G2. So the default `policy.json` does not allow them. Tests and builds run as visible Bash calls after the script. `decide()` keeps the mechanism, so the user can add a family back to `policy.json` and accept that gap. Still allowed: read-only git (with option denials), `rg`, `fd`, `jq`, `yq`, `eza`, `sd`, `ruff check|format` (with option denials and path checks) and `node --check <files>` with no other flags. Task 3 must also deny script writes under `<root>/.git/`. Otherwise a script could plant `core.fsmonitor` or hooks that later git calls run.

8.5. **rea policy.** rea uses an allow list of static-analysis tools, not a deny list. Reason: analysis targets can be hostile, and a tool call inside a script is not seen by permission prompts or auto mode. This follows boundary A: read and analyse inside the script, and keep anything that runs or changes things as a visible call. Runtime and device tools stay normal MCP calls.
