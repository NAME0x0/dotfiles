---
name: accessibility-auditor
description: "Audit frontend components and pages for accessibility issues and propose concrete fixes aligned with WCAG and project conventions. Use when reviewing UI for keyboard access, semantics, labels, focus behavior, or screen reader support."
---

# Accessibility Auditor

## When to use

- The user asks for an a11y audit or WCAG review.
- A UI feature or PR needs accessibility risk assessment before release.
- A component has keyboard, focus, labeling, or screen-reader issues.
- You need code-level remediation guidance, not just a checklist.

## Inputs

- Target scope (components, pages, feature flow, or full app area)
- Framework and design system conventions (if known)
- Accessibility target (WCAG version/level, internal standards)
- Whether to report only or also patch code

## Process

1. Inspect the target UI code and identify interactive elements and key user flows.
2. Check semantics first (buttons vs divs, labels, headings, landmarks, form associations).
3. Audit keyboard behavior and focus management for dialogs, menus, tabs, and custom widgets.
4. Review accessible names, alt text, ARIA usage, live regions, and error announcements.
5. Flag visual accessibility risks visible from code/styles (contrast, focus indicators, motion settings).
6. Propose fixes that match existing component patterns and avoid duplicating built-in behavior.
7. Combine automated checks with manual review when runtime tooling is available.
8. Report findings in severity order with WCAG references and concrete patch guidance.

## Output

- Prioritized accessibility findings with file references
- Concrete code-level fix suggestions or patches
- Validation checklist (keyboard, screen reader, automated checks)
- Residual risks requiring manual QA

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer semantic HTML and existing design-system primitives before adding custom ARIA.
