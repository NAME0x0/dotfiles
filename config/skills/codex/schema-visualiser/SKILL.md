---
name: schema-visualiser
description: "Generate Mermaid diagrams from schemas, models, or service relationships using source-backed names and links. Use when visualizing databases or architecture from real project artifacts."
---

# Schema Visualiser

## When to use

- The user asks for an ERD or architecture diagram.
- Schema or model relationships need a readable Mermaid representation.
- Docs need a visual generated from code rather than a hand-drawn sketch.
- A system overview is required for onboarding or review.

## Inputs

- Diagram type (ERD, architecture, flow, sequence) or source to infer from
- Target source files or directories (schemas, models, config, docs)
- Output location (`.md`, `.mmd`, or embedded doc section)
- Detail level and naming or style preferences

## Process

1. Identify authoritative sources for entities, components, and relationships.
2. Extract entities, fields (if needed), and links while tracking uncertain edges separately.
3. Choose the diagram form that matches the source material and audience.
4. Generate Mermaid text with stable naming and readable grouping or ordering.
5. Patch docs or create a diagram file in the requested location.
6. Validate syntax visually or with a renderer if available.
7. Annotate limitations when relationships are dynamic or inferred.
8. Report source files used and any intentionally omitted details.

## Output

- Mermaid diagram file or embedded doc section
- Source-backed entity and relationship summary
- Validation result (syntax or render check)
- Assumptions and omitted dynamic relationships

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer accurate, maintainable diagrams over exhaustive unreadable dumps of every field.
