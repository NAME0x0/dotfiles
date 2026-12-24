# Skills

Agent skills for Claude Code and Codex. A skill is a folder with a `SKILL.md`. The agent loads it when a
task matches its description.

| Folder | What | Installed to |
|---|---|---|
| `claude/` | 36 own skills for Claude Code | `~/.claude/skills/` |
| `codex/` | 34 Codex versions of the same skills | `~/.codex/skills/` |
| `upstream.json` | Third-party skills and plugins, as a list only | from each source repo |

```powershell
.\install.ps1 -Components agents,skills -SkipPackages   # rules + own skills
.\install.ps1 -Components upstream -SkipPackages        # third-party skills + plugins
```

A changed skill is backed up to `~/.claude/skills-backup/<timestamp>/` (Codex: `~/.codex/skills-backup/`)
before the new copy goes in. The backup is outside the skills folder, because a copy inside it loads as a
second skill with the same name. A skill that is already current is not touched.

## Own skills

accessibility-auditor, api-spec-generator, bug-reproducer, changelog-automator, ci-generator, code-review,
database-migrator, dead-code-purger, deep-dive, dependency-audit, design-to-ship, doc-convert,
docker-architect, environment-manager, fable-gpt, feature-scaffold, free-api-prototype, implement-paper,
internationalisation-checker, license-compliance, lint-and-fix, logging-scaffolder, mock-data-factory,
performance-profiler, progress, readme-and-docs, refactor-suggester, repo-from-idea, schema-visualiser,
script-mode, secrets-guardian, sfx-generator, spec-sync, test-runner, ui-ux-prototype, watchdog.

Notes for the skills that need more than the folder:

- **script-mode** runs Node scripts in a sandbox and snapshots the project for undo. Snapshots go to
  `~/.script-mode` (set `SCRIPT_MODE_HOME` to move them). MCP calls from a script need the SDK once:
  `npm install --prefix ~/.script-mode @modelcontextprotocol/sdk`. The script-guard mod that forces
  scratch scripts through the runner is not in this repo.
- **sfx-generator** makes sound effects with Stable Audio 3 Small SFX. It needs Git Bash, `uv` and an
  NVIDIA GPU (CPU works, slowly). `scripts/setup.sh` installs about 3 GB into `SA3_HOME`
  (default `~/.stable-audio-3`); the model weights (about 3.5 GB) go to the Hugging Face cache.
- **fable-gpt** sends heavy coding work to Codex through the `codex` plugin (in `upstream.json`).
- **design-to-ship** hands showcase sites to `awwwards` and `jury` (in `upstream.json`).

## Third-party skills

These are not copied here. `-Components upstream` installs each one from its own repo with the
[skills CLI](https://github.com/vercel-labs/skills) (`npx skills add <repo> --skill <name> -g`).
A skill that is already installed is skipped. Licences are as GitHub reports them; "none stated" means
the repo has no licence file, so read its terms before you reuse its text.

| Skill | Source | Licence | Agents |
|---|---|---|---|
| `agent-browser` | [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) | Apache-2.0 | Claude |
| `avoiding-unsafe-rust` | [google/rust-skills](https://github.com/google/rust-skills) | Apache-2.0 | Claude |
| `unsafe-rust-review` | [google/rust-skills](https://github.com/google/rust-skills) | Apache-2.0 | Claude |
| `find-skills` | [vercel-labs/skills](https://github.com/vercel-labs/skills) | MIT | Claude |
| `gemini-api-dev` | [google-gemini/gemini-skills](https://github.com/google-gemini/gemini-skills) | Apache-2.0 | Claude |
| `karpathy-guidelines` | [multica-ai/andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) | none stated | Claude, Codex |
| `llm-evaluation` | [wshobson/agents](https://github.com/wshobson/agents) | MIT | Claude, Codex |
| `tailwind-design-system` | [wshobson/agents](https://github.com/wshobson/agents) | MIT | Claude, Codex |
| `logo-generator` | [op7418/logo-generator-skill](https://github.com/op7418/logo-generator-skill) | none stated | Claude, Codex |
| `react-spring-physics` | [freshtechbro/claudedesignskills](https://github.com/freshtechbro/claudedesignskills) | MIT | Claude, Codex |
| `rust-best-practices` | [apollographql/skills](https://github.com/apollographql/skills) | MIT | Claude, Codex |
| `microsoft-foundry` | [microsoft/azure-skills](https://github.com/microsoft/azure-skills) | MIT | Codex |
| `scrolltide-ai-studio` | [scrolltide/ai-studio-skill](https://github.com/scrolltide/ai-studio-skill) | none stated | Claude |
| `sprite-stacking` | [danielwh2/sprite-stacking](https://github.com/danielwh2/sprite-stacking) | MIT | Claude |
| `humanizer` | [blader/humanizer](https://github.com/blader/humanizer) | MIT | Claude, Codex |
| `shadcn` | [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | MIT | Claude, Codex |
| `visualize` | [Aaryan1524/Visualize](https://github.com/Aaryan1524/Visualize) | MIT | Claude |
| `antialgorithm` | [mankidev/antialgorithm](https://github.com/mankidev/antialgorithm) | MIT | Claude |
| `reverse-engineer-anything` | [morluto/rea](https://github.com/morluto/rea) | MIT | Claude |
| `awwwards` | [juliobsz/skills](https://github.com/juliobsz/skills) | MIT | Claude, Codex |
| `jury` | [juliobsz/skills](https://github.com/juliobsz/skills) | MIT | Claude, Codex |
| `anatomy` | [wheresryan22/anatomy](https://github.com/wheresryan22/anatomy) | MIT | Claude |

Also from `-Components upstream`:

- **gstack** ([garrytan/gstack](https://github.com/garrytan/gstack), MIT): the browse, QA, design and
  review pack that the agent rules use for browsing. The installer clones it to `~/.claude/skills/gstack`
  and runs its `setup` (plus `setup --host codex` for Codex). Setup needs [bun](https://bun.sh) and Git Bash.
- **Claude Code plugins**, through `claude plugin install`:
  `caveman@caveman` ([JuliusBrussee/caveman](https://github.com/JuliusBrussee/caveman)),
  `superpowers@claude-plugins-official` ([anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official)),
  `codex@openai-codex` ([openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc)).
- **Codex curated skills** from [openai/skills](https://github.com/openai/skills): the installer only
  prints their names. Install them inside Codex with its built-in `skill-installer` skill.

The author uses some more skills that are not listed here, because their sources are mixed or unknown.
