---
name: logging-scaffolder
description: "Add structured logging and consistent error context across code paths while matching existing observability patterns. Use when improving debuggability or standardizing logging."
---

# Logging Scaffolder

## When to use

- The user asks to add or standardize logging.
- A service lacks contextual logs around failures or workflows.
- A refactor requires consistent request or job tracing fields.
- You need structured logs without rewriting business logic.

## Inputs

- Target modules, routes, or workflows
- Current logging library and conventions
- Required fields (request IDs, user IDs, job IDs, durations, etc.)
- Whether to patch code directly or provide a rollout plan

## Process

1. Inspect current logging patterns, helpers, and error handling before adding code.
2. Define the minimum standard log events and fields for the target workflow.
3. Add structured logs at boundaries and failure points, not on every line.
4. Preserve sensitive-data hygiene by avoiding secrets or PII in log fields.
5. Align error logging with existing exception wrapper and propagation patterns.
6. Add correlation fields and timing where they materially improve debugging.
7. Run tests, lint, or typecheck to ensure logging changes do not break behavior.
8. Document the logging schema or conventions introduced by the patch.

## Output

- Logging scaffold patches with file references
- Defined event and field conventions
- Validation results
- Rollout notes and sensitive-data warnings

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer a small set of well-placed structured logs over noisy line-by-line instrumentation.
