---
name: bug-reproducer
description: "Turn bug reports, errors, and flaky failures into minimal reproducible cases and failing tests. Use when debugging regressions or isolating root causes before implementing a fix."
---

# Bug Reproducer

## When to use

- The user provides a stack trace, log excerpt, flaky failure, or bug description.
- A failure is hard to reproduce or mixes multiple unrelated factors.
- You need a failing test before fixing a regression.
- You need to narrow a bug to a specific input/state combination.

## Inputs

- Observed behavior and expected behavior
- Error messages, logs, stack traces, screenshots, or failing commands
- Environment/runtime versions (if relevant)
- Candidate files or code paths (if known)
- Preferred repro format (test case, script, or manual steps)

## Process

1. Extract the exact failure signal and separate it from surrounding noise.
2. Reproduce once using the smallest available command before making changes.
3. Trace the likely code path with targeted search/read operations (`rg`, focused file reads).
4. Minimize the repro by removing unrelated setup, data, and timing dependencies.
5. Encode the repro as a failing test when possible; otherwise create a small script/CLI sequence.
6. Re-run to confirm the failure is deterministic and attributable to the intended bug.
7. Document a root-cause hypothesis and likely fix surface without overcommitting.
8. If blocked (missing secrets/services/data), produce the closest offline repro and list blockers.

## Output

- Minimal reproduction steps or failing test file(s)
- Failure summary (observed vs expected)
- Likely trigger conditions and root-cause hypothesis
- Blockers, assumptions, and next debugging steps

## Codex Execution Notes

- Use `multi_tool_use.parallel` for log search + code path search in parallel.
- Prefer targeted test execution via `shell_command` over full test suites initially.
- Use `apply_patch` to add the failing test once the repro is minimized.
