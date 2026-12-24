---
name: readme-and-docs
description: "Create or refresh repository documentation by inspecting code, scripts, and existing docs for accurate setup and usage guidance. Use when documentation quality is the primary deliverable."
---

# Readme and Docs

## When to use

- The user asks for README or documentation creation or updates.
- Setup or usage instructions are stale or missing.
- A feature or release needs documentation updates.
- Contributor onboarding docs need alignment with current repo behavior.

## Inputs

- Target docs to update (`README.md`, `CONTRIBUTING.md`, `docs/*`)
- Intended audience (users, contributors, operators, API consumers)
- Style or tone preferences and required sections
- Whether to include runnable examples and commands

## Process

1. Inspect manifests, scripts, entrypoints, and existing docs before writing anything.
2. Verify commands against actual repo scripts or files instead of documenting assumptions.
3. Identify missing essentials (purpose, install, quick start, config, development, testing).
4. Preserve accurate existing content and update only stale or incomplete sections.
5. Add practical examples and placeholders only when facts are available.
6. Structure docs for the target audience and keep setup steps easy to scan.
7. Cross-check references to file paths, scripts, and environment variables.
8. Summarize documentation changes and unresolved factual gaps.

## Output

- Updated documentation files with references
- Accuracy-checked commands and examples
- Assumptions or unresolved doc gaps
- Suggested follow-up doc improvements

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Documentation should be executable and verifiable, not aspirational.
