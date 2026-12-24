---
name: code-review
description: "Perform rigorous code review focused on correctness, security, regressions, and maintainability. Use when reviewing files, diffs, or PRs and prioritize actionable findings with evidence."
---

# Code Review

## When to use

- The user asks for a review of a file, diff, branch, or PR.
- You need a risk-focused assessment before merging.
- A bugfix/refactor needs behavioral regression scrutiny.
- Security, performance, or reliability risk is a concern.

## Inputs

- Review scope (files, commit range, branch, PR number)
- Intended behavior/requirements (if known)
- Test status or commands (if available)
- Risk priorities (security, perf, concurrency, compatibility)

## Process

1. Determine scope and gather the exact diff or files under review.
2. Read enough surrounding context to understand behavior, interfaces, and invariants.
3. Look for correctness issues first (logic errors, missing cases, invalid assumptions, error handling gaps).
4. Review security and data-safety risks (authz/authn, injection, secrets, unsafe file/network handling).
5. Check regression risk: API changes, migration impacts, config changes, backward compatibility, tests.
6. Assess maintainability and clarity only after correctness/risk items are covered.
7. Verify findings against code paths; avoid speculative comments without evidence.
8. Report findings in severity order with file references and concrete fixes/tests to add.

## Output

- Prioritized findings (severity + file references)
- Open questions/assumptions blocking certainty
- Brief change summary (secondary)
- Suggested tests or validation steps

## Codex Execution Notes

- Default to a review mindset: findings first, summary second.
- Use `shell_command` for `git diff`, targeted file reads, and test commands if needed.
- Use `multi_tool_use.parallel` for independent file reads when scope is broad.
