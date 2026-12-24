---
name: mock-data-factory
description: "Generate realistic mock data, fixtures, or seed datasets that match project schemas and usage patterns. Use when tests, demos, or prototypes need representative data quickly."
---

# Mock Data Factory

## When to use

- The user needs seed data, fixtures, or mocks for development or testing.
- A UI prototype or API demo needs realistic example records.
- Tests require repeatable fixture generation across many cases.
- Schema changes require fixture updates.

## Inputs

- Target schema or models and output format
- Volume requirements and realism level
- Determinism needs (seeded vs random)
- PII or privacy constraints and prohibited sample values

## Process

1. Inspect schemas, types, and existing fixture patterns before generating new data.
2. Define field constraints, relationships, and required edge-case examples.
3. Choose deterministic generation when fixtures are used in tests or snapshots.
4. Generate realistic but synthetic values that avoid sensitive real data.
5. Maintain relationship consistency (foreign keys, nested objects, enums, timestamps).
6. Add reusable fixture factories when the codebase prefers them over static blobs.
7. Validate generated fixtures against schemas or tests when possible.
8. Document generation assumptions and regeneration steps.

## Output

- Fixture or seed files and factory helpers
- Schema and relationship coverage summary
- Validation results
- Regeneration instructions and assumptions

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Match local fixture style (factory helpers vs JSON blobs) rather than inventing a new pattern.
