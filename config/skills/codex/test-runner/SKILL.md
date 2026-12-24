---
name: test-runner
description: "Run the smallest relevant tests for changed code, triage failures, and propose fixes or next actions. Use when validating changes, debugging failing tests, selecting efficient test commands, generating unit tests for uncovered code, or adding edge-case and boundary tests."
---

# Test Runner

## When to use

- The user asks to run tests or verify a change.
- A change touches a subset of files and full-suite execution is expensive.
- Tests are failing and need triage with actionable diagnosis.
- You need to choose the right test command for this repo.

## Inputs

- Scope of change (files/dirs/feature)
- Preferred test command (if user specifies one)
- Project stack/test framework (if known)
- Time budget (quick smoke vs thorough run)

## Process

1. Detect the test framework and available commands from manifests/config.
2. Map changed files to the smallest relevant tests (unit/module/path-specific) before running broad suites.
3. Run the focused command first; capture failures and distinguish infra/setup errors from real regressions.
4. Triage failures by root cause category (assertion mismatch, fixture drift, environment, timing/flakiness, dependency).
5. If a fix is requested, patch the likely issue and re-run the same focused test.
6. Expand to broader validation only after focused tests pass or if the change risk requires it.
7. Report exact commands run, pass/fail counts, and any skipped tests.
8. Call out when tests were not runnable due to missing dependencies, services, or permissions.

## Output

- Commands executed and results
- Failure triage summary (or success summary)
- Fix suggestions or applied changes
- Recommended next test scope (broader suite, integration, e2e, etc.)

## Writing new tests

- Generating unit tests for uncovered code → read `references/unit-test-generator.md` and follow it.
- Boundary values, invalid inputs, failure modes → read `references/edge-case-tester.md` and follow it.

## Codex Execution Notes

- Prefer `shell_command` with targeted test selectors over full-suite defaults.
- Use `multi_tool_use.parallel` for parallel discovery (configs/scripts) before execution.
- Re-run the exact failing test after any patch to confirm the fix signal.
