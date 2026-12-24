
# Edge Case Tester

## When to use

- The user asks for edge-case coverage or fuzz-style tests.
- A bug likely depends on boundary values or invalid inputs.
- Critical logic has only happy-path tests.
- You want regression hardening before a refactor or release.

## Inputs

- Target functions, modules, or features
- Test framework and existing test patterns
- Known risk areas (nulls, boundaries, parsing, timing, IO)
- Whether to generate tests only or run them

## Process

1. Inspect target code and nearby tests to infer expected behavior and style conventions.
2. Enumerate edge classes (empty, null, min or max, malformed, duplicate, ordering, timing).
3. Prioritize cases most likely to reveal correctness or safety regressions.
4. Generate focused tests that isolate one edge behavior per case or table row.
5. Use deterministic inputs and fixtures before introducing randomness or fuzzing.
6. Run the new tests and fix setup or assertion issues immediately.
7. Document edges that need integration or system tests beyond unit scope.
8. Summarize the new coverage and remaining gaps.

## Output

- New edge-case tests with file references
- Coverage summary by edge category
- Execution results and failures found
- Remaining risks outside unit-test scope

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer deterministic boundary tests first; add fuzzing only when the repo already supports it.
