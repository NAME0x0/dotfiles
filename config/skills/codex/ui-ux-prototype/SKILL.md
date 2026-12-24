---
name: ui-ux-prototype
description: "Prototype UI screens or components in project-native frontend code with accessible interactions and responsive behavior. Use when the user wants working interface code rather than static mockups."
---

# UI UX Prototype

## When to use

- The user asks for a UI screen or component prototype.
- A feature needs quick frontend exploration in real code.
- Accessibility and responsive behavior should be included from the start.
- The deliverable is a component or page scaffold, not a polished production feature.

## Inputs

- Component or page description and target flow
- Frontend framework and styling system
- Interaction states (loading, empty, error, editing, etc.)
- Design references or existing components to match

## Process

1. Inspect the frontend stack, component conventions, styling patterns, and test setup.
2. Define the smallest prototype that proves the interaction or layout intent.
3. Plan file placement and integration points (routes, exports, stories, tests).
4. Implement the UI using local patterns and semantic markup with keyboard and focus support.
5. Include visible state coverage (loading, empty, error, disabled, focus) where relevant.
6. Use mock data or placeholders that are easy to replace with real data later.
7. Run targeted typecheck, lint, tests, or a local build check if available.
8. Summarize what is production-ready vs what remains prototype-only.

## Output

- Prototype UI files and integration changes
- Accessibility and responsive behavior notes
- Validation commands and results
- Follow-up tasks for production hardening

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prioritize clarity and interaction fidelity over premature visual polish.
