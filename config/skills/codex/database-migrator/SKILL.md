---
name: database-migrator
description: "Create or review schema migrations with safety checks, rollback notes, and project-native migration conventions. Use when models, tables, indexes, or constraints change."
---

# Database Migrator

## When to use

- Schema or model changes require a migration file.
- The user asks to generate, review, or repair a migration.
- A migration needs rollback guidance or deployment safety notes.
- You need to reconcile model changes with migration state.

## Inputs

- ORM or migration framework (if known)
- Requested schema changes (tables, columns, indexes, constraints, types)
- Environment constraints (zero-downtime, prod-safe rollout, backfill limits)
- Whether database access is available for diff or dry-run checks

## Process

1. Detect the migration framework and inspect recent migrations to match local patterns.
2. Compare requested or observed schema/model changes to current migration state.
3. Classify risk (additive, backfill-required, destructive, locking/index-heavy).
4. Prefer framework-native generators when available, then patch output for safety.
5. Include rollback/down migration steps or explicitly document rollback limitations.
6. Update related model/schema snapshots or fixtures when the repo expects them.
7. Run dry-run or status checks and targeted migration tests when possible.
8. Report rollout risks, backfill requirements, and manual deployment steps clearly.

## Output

- Migration file(s) and related schema or model changes
- Risk classification and rollout/rollback notes
- Dry-run or test validation results
- Manual steps required for deployment

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Do not run destructive migrations or production-targeted commands without explicit user intent.
