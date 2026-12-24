---
name: lint-and-fix
description: "Run project linters and formatters, apply safe automated fixes, and report remaining issues with remediation guidance. Use when cleaning code quality issues before review or release."
---

# Lint and Fix

## When to use

- The user asks to lint, format, or autofix the codebase.
- A branch has style or static-analysis failures blocking CI.
- You need safe automated cleanup before manual changes.
- A repo uses multiple linters or formatters that must be coordinated.

## Inputs

- Target scope (changed files, directory, whole repo)
- Preferred commands or tools (if known)
- Risk tolerance for autofixes (safe only vs broad)
- Whether to run tests after fixes

## Process

1. Detect configured linters and formatters from manifests and config files.
2. Run the smallest scope first (changed files or a target directory) when possible.
3. Apply safe autofixes and formatting, then rerun lint to capture remaining issues.
4. Separate style-only fixes from semantic warnings that need manual review.
5. Avoid mass changes across unrelated files unless explicitly requested.
6. Run targeted tests or typecheck after nontrivial fixes.
7. Report exact commands run and which files changed due to autofixes.
8. Summarize unresolved issues and recommended next actions.

## Output

- Lint and format command results
- Auto-fixed files with references
- Remaining issues grouped by tool or severity
- Follow-up validation recommendations

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer repository scripts over ad-hoc tool invocations to match CI behavior.
