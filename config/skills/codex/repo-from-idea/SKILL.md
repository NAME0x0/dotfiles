---
name: repo-from-idea
description: "Bootstrap a new repository from a product idea by selecting a stack, scaffolding core files, and verifying a minimal working setup. Use when starting a project from scratch rather than modifying an existing codebase."
---

# Repo From Idea

## When to use

- The user wants a new project scaffold from a concept.
- A greenfield repo needs initial structure, configs, and docs.
- You need a minimal runnable foundation for a new app, service, or library.
- Stack and layout decisions must be translated into actual files quickly.

## Inputs

- Project idea and target product type (CLI, API, web app, library, etc.)
- Preferred language, framework, or package manager
- Constraints (license, testing, linting, CI, deployment target)
- Whether to use generators or manual scaffolding

## Process

1. Check the target directory for existing files and repository collisions first.
2. Clarify only structural decisions that materially affect the scaffold.
3. Plan a minimal runnable starter layout consistent with the chosen stack.
4. Use generators or manual file creation based on speed and reproducibility.
5. Create core files (manifest, entrypoint, README, ignore files, test stub, config templates).
6. Wire basic scripts or commands so the repo can be built or tested immediately.
7. Run the smallest meaningful verification command and report the result.
8. Summarize the generated structure and next implementation steps.

## Output

- Initial repo scaffold files with references
- Verified setup, build, or test command results
- Assumptions and chosen defaults
- Suggested next implementation tasks

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Optimize for a clean first commit: minimal runnable scaffold, not maximal boilerplate.
