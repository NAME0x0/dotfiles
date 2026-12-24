---
name: changelog-automator
description: "Generate changelog entries and release notes from git history with consistent categorization and versioning guidance. Use when preparing releases or summarizing changes between refs."
---

# Changelog Automator

## When to use

- The user asks for release notes or a changelog update.
- A release is being prepared from recent commits or tags.
- Commit history needs structured grouping into Added/Changed/Fixed categories.
- You need a semantic version bump recommendation from recent changes.

## Inputs

- Git range (last tag to HEAD, two refs, or explicit commit range)
- Current version or target release version (optional)
- Changelog format preference (default: Keep a Changelog)
- Repository URL for compare links (optional)

## Process

1. Inspect tags and commit history for the requested range using non-interactive git commands.
2. Classify commits by type and impact (features, fixes, docs, chores, breaking changes).
3. Extract high-signal changes and collapse noisy commits where appropriate.
4. Identify breaking, deprecation, and security notes that need explicit visibility.
5. Draft a changelog section in the repository's existing style and ordering.
6. Generate release-note text separately when the user wants a user-facing summary.
7. Suggest a version bump with brief reasoning based on change impact.
8. Flag ambiguous commits rather than inventing issue IDs or scopes.

## Output

- Changelog entry draft or updated `CHANGELOG.md`
- Release note summary (if requested)
- Version bump suggestion with rationale
- Assumptions and ambiguous commits for review

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer deterministic git ranges and preserve existing changelog formatting when editing in place.
