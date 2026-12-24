---
name: api-spec-generator
description: "Generate or repair OpenAPI specifications from route handlers, validators, and models in an existing codebase. Use when API docs are missing, stale, or inconsistent with implementation."
---

# API Spec Generator

## When to use

- The code defines API routes but the OpenAPI spec is missing or outdated.
- The user asks for `openapi.yaml` or `openapi.json` generation.
- A service needs endpoint/schema documentation inferred from code.
- You need a code-backed spec before client generation or docs publishing.

## Inputs

- Target service or repository path
- Preferred output format (`openapi.yaml` or `openapi.json`)
- Framework/router and validation libraries (if known)
- Coverage scope (all endpoints or selected modules)

## Process

1. Discover route definitions, handlers, validators, and model/schema sources before drafting the spec.
2. Infer path prefixes, auth middleware, and response helper conventions from representative files.
3. Build an endpoint inventory (method, path, params, request body, responses, auth).
4. Extract reusable schemas/components from shared models or validation schemas.
5. Generate or update the spec while preserving existing naming and structure where possible.
6. Mark uncertain fields conservatively instead of inventing examples or types.
7. Validate the spec with available tooling or structural checks.
8. Report mismatches between code behavior and the generated documentation.

## Output

- Generated or updated OpenAPI spec file(s)
- Endpoint and schema coverage summary
- Validation results and tooling used
- Assumptions or mismatches needing review

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Use code and tests as primary sources; avoid guessing response shapes from endpoint names alone.
