---
name: internationalisation-checker
description: "Audit code for hardcoded user-facing strings and localization gaps, then propose i18n-safe migrations and translation key structures. Use when improving translation readiness or enforcing i18n conventions."
---

# Internationalisation Checker

## When to use

- The user asks to find hardcoded UI strings or missing translations.
- A frontend is being migrated to an i18n framework.
- Translation coverage or key consistency needs review.
- A feature introduces user-facing text that should be localized.

## Inputs

- Target UI scope and framework
- Existing i18n library/config and locale file layout
- Preferred key naming conventions or namespaces
- Report-only vs patch mode

## Process

1. Detect the existing i18n framework and translation file layout before proposing changes.
2. Scan target code for likely user-facing strings and filter obvious false positives.
3. Classify findings by UI role (labels, messages, placeholders, errors, headings).
4. Identify missing translation keys, interpolation issues, and pluralization risks.
5. Propose key names and namespaces that align with project conventions.
6. Patch representative files and locale snippets when actionable migration help is requested.
7. Flag formatting, RTL, date, and number localization concerns beyond string extraction.
8. Summarize coverage gaps and migration priorities.

## Output

- i18n audit findings with file references
- Proposed key map and locale updates
- Example code migrations
- Remaining localization risks and priorities

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Do not treat log messages or internal identifiers as user-facing strings without evidence.
