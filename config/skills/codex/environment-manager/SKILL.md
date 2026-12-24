---
name: environment-manager
description: "Audit environment variable usage and align `.env` templates, config loaders, and docs across environments. Use when configuration drift causes setup or runtime failures."
---

# Environment Manager

## When to use

- The project has env var drift between code and templates.
- Setup fails due to missing or undocumented environment variables.
- The user wants `.env.example` or config docs updated.
- A refactor changed configuration keys and needs cleanup.

## Inputs

- Scope of audit (repo-wide or selected services)
- Config loading frameworks or patterns in use
- Existing env templates and deployment manifests
- Whether to report only or patch templates/docs

## Process

1. Search the codebase for environment variable reads and config schema definitions.
2. Build an inventory of keys, defaults, required status, and usage locations.
3. Compare the inventory against `.env` templates, docs, and deployment config files.
4. Identify missing keys, stale keys, naming inconsistencies, and duplicate aliases.
5. Patch templates and docs to reflect actual usage without inserting real secrets.
6. Highlight environment-specific differences and unsafe defaults.
7. Run config validation or startup smoke checks when the repo supports them.
8. Report the final env contract and remaining unknowns.

## Output

- Updated env templates/docs or an audit report
- Environment variable inventory with statuses
- Drift findings (missing, stale, inconsistent keys)
- Validation results and follow-up actions

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Never write real secrets into templates; use placeholders and explicit setup notes.
