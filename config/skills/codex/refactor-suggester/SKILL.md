---
name: refactor-suggester
description: "Identify code smells and propose concrete refactors with low-risk sequencing, expected behavior preservation, and validation steps. Use when improving maintainability without changing product behavior."
---

# Refactor Suggester

## When to use

- The user asks for refactor ideas or code smell analysis.
- Code is hard to modify, test, or reason about.
- You need a safe refactor plan before making changes.
- Behavior preservation matters more than feature delivery.

## Inputs

- Target files/modules/functions
- Known pain points (duplication, complexity, coupling, test fragility)
- Risk tolerance and desired scope
- Existing test coverage or validation commands

## Process

1. Read the target code and enough adjacent context to understand responsibilities and dependencies.
2. Identify concrete smells (duplication, long functions, mixed concerns, hidden state, dead branches).
3. Separate cosmetic cleanup from structural refactors with behavioral risk.
4. Propose refactors as sequenced steps with rollback points and validation after each step.
5. Prefer changes that improve readability/testability without changing interfaces unless requested.
6. If implementing, make small commits/patches and run focused checks after each change.
7. Highlight areas where missing tests make refactoring risky and suggest coverage first.
8. Report suggested or applied refactors with rationale and expected impact.

## Output

- Prioritized refactor opportunities
- Step-by-step implementation plan (or applied patches)
- Risk notes and required validation
- Suggested tests for behavior preservation

## Codex Execution Notes

- Use `shell_command` for complexity clues (`rg`, targeted tests) and `apply_patch` for small refactors.
- Keep the user informed when a proposed refactor changes public interfaces or data flow.
