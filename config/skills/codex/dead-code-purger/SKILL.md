---
name: dead-code-purger
description: "Identify and remove unused imports, functions, variables, modules, and stale files with behavior-preserving validation. Use when reducing noise or safely cleaning a codebase."
---

# Dead Code Purger

## When to use

- The user asks to find or remove dead code.
- A codebase has stale modules, unused exports, or bloated imports.
- Refactoring work benefits from reducing unused paths first.
- You need safe cleanup with verification, not aggressive deletion.

## Inputs

- Target scope (files, directories, or whole repo)
- Language or framework and available static-analysis tools
- Risk tolerance (report only vs patch removals)
- Validation commands (lint, typecheck, tests, build)

## Process

1. Use search and project tooling to identify likely unused code paths and imports.
2. Distinguish true dead code from reflection, dynamic imports, or registration hooks.
3. Prioritize low-risk removals first (unused imports, locals, obvious orphan helpers).
4. Make small cleanup patches and avoid changing behavior while removing references.
5. Re-run targeted checks after each cleanup batch.
6. Treat file deletions conservatively and verify no runtime registration depends on them.
7. Document uncertain candidates instead of deleting them when dynamic usage is plausible.
8. Summarize what was removed, what was only flagged, and why.

## Output

- Cleanup patches or a dead-code candidate report
- Validation results confirming safe removal
- Deferred or uncertain candidates
- Dynamic-usage risk notes

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Use framework awareness to avoid deleting code referenced indirectly by configuration or reflection.
