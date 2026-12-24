---
name: ci-generator
description: "Generate or update CI/CD configuration by detecting project stack, test/build commands, and deployment constraints. Use when adding pipelines or fixing stale CI workflows."
---

# CI Generator

## When to use

- The project has no CI pipeline yet.
- Existing CI is broken, outdated, or missing important checks.
- A new language/toolchain/test matrix needs to be added.
- The user asks for GitHub Actions, GitLab CI, Jenkins, or similar pipeline config.

## Inputs

- CI platform (or let Codex infer from repo conventions)
- Target branch strategy and trigger rules
- Build/test/lint/typecheck commands
- Cache and matrix requirements
- Deployment or artifact steps (if any)

## Process

1. Detect the project stack and commands from manifests and scripts (`package.json`, `pyproject.toml`, `Cargo.toml`, etc.).
2. Inspect existing CI files and repo conventions before generating a new workflow.
3. Choose the smallest pipeline that enforces quality first (build/test/lint/typecheck) before adding extras.
4. Encode caching, matrix builds, and OS/runtime versions only when justified by the repo.
5. Add failure visibility (artifact upload, logs, or annotations) where the platform supports it.
6. Preserve secrets usage and avoid embedding credentials; use placeholders with notes.
7. Validate syntax where possible and run at least local command smoke checks for referenced commands.
8. Summarize the pipeline stages and any environment variables/secrets the user must configure.

## Output

- New or updated CI config files with references
- Stage/job summary and trigger behavior
- Required secrets/variables and setup steps
- Validation status and known gaps

## Codex Execution Notes

- Start with an explorer pass to inspect manifests/scripts and existing workflow files.
- Use `apply_patch` for workflow edits and `shell_command` for local command verification.
- Prefer minimal, maintainable YAML over maximal matrices unless explicitly requested.
