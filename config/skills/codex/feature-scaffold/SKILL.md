---
name: feature-scaffold
description: "Generate and wire feature boilerplate inside an existing codebase while matching local conventions for routing, services, models, UI modules, and tests. Use when adding a new feature skeleton without inventing new project patterns."
---

# Feature Scaffold

## When to use

- The repository already exists and a new module/feature must be added.
- The user wants CRUD/endpoints/components scaffolded quickly.
- Convention matching is more important than bespoke architecture.
- Integration wiring (routing/registration/tests) is part of the deliverable.

## Inputs

- Feature name and domain purpose
- Requested operations or user flows
- Target layers (API, DB, UI, background jobs, tests)
- Related entities and integration points
- Constraints from the existing framework/architecture

## Process

1. Inspect the codebase for representative examples in each target layer.
2. Infer conventions (naming, folder structure, validation, error handling, tests, registration patterns).
3. Plan the minimum set of files to create and the exact integration points to edit.
4. Create scaffold files that mirror local patterns instead of introducing new abstractions.
5. Wire registration points explicitly (routes, exports, DI, menus, schemas, feature flags).
6. Add lightweight tests or smoke checks proving the scaffold is connected.
7. Run focused validation commands (targeted tests/typecheck/lint) rather than full suites first.
8. Report created files, modified integration points, and remaining TODOs for business logic.

## Output

- Created/updated files with references
- Convention matching summary
- Validation commands and results
- Follow-up TODOs for implementation details

## Codex Execution Notes

- Use `multi_tool_use.parallel` for example-file discovery across layers.
- Use `apply_patch` for targeted scaffolding and registration edits.
- Prefer minimal diffs that preserve project style and toolchain expectations.
