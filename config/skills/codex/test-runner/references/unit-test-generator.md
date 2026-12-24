
# Unit Test Generator

## When to use

- The user asks for unit tests for specific files/functions/classes.
- A bugfix needs regression tests.
- A refactor requires coverage before structural changes.
- New logic was added without tests.

## Inputs

- Target code paths/functions/modules
- Test framework (or let Codex detect it)
- Behaviors to prioritize (happy path, edge cases, errors, mocks)
- Existing test style/conventions to match

## Process

1. Inspect target code and existing tests to infer patterns (naming, fixture style, mocking helpers, assertions).
2. Enumerate testable behaviors and split them into deterministic units.
3. Prioritize high-signal cases: expected behavior, boundary inputs, error handling, and regressions.
4. Generate tests that mirror local conventions and avoid over-mocking implementation details.
5. Keep each test focused on one behavior; use table-driven patterns when the repo already favors them.
6. Run the new tests (or nearest test target) and fix syntax/setup issues immediately.
7. Add notes where full coverage requires integration/e2e tests instead of unit tests.
8. Report generated tests, coverage intent, and any assumptions about external dependencies.

## Output

- New/updated test files with references
- Behavior coverage summary (what is tested)
- Commands run and results
- Gaps that require integration/system tests

## Codex Execution Notes

- Use `multi_tool_use.parallel` to read target code and a few nearby test files concurrently.
- Use `apply_patch` for test creation and `shell_command` for test execution.
- Prefer deterministic fixtures and minimal mocking unless the repo uses heavier patterns.
