---
name: license-compliance
description: "Audit third-party dependency licenses and generate compliance notes, notices, or review flags for distribution risk. Use when preparing releases or checking legal compatibility of dependencies."
---

# License Compliance

## When to use

- The user asks for a license audit or compliance review.
- A release or distribution target requires license notices.
- Dependencies include unknown or mixed license terms.
- You need a report of risky or incompatible licenses before shipping.

## Inputs

- Package ecosystems and manifests or lockfiles in scope
- Distribution model (internal, SaaS, desktop, OSS, commercial) if known
- Project policy or prohibited licenses (if provided)
- Report-only vs notice-file generation

## Process

1. Detect package managers and collect dependency metadata from manifests or tooling outputs.
2. Resolve license information for direct and relevant transitive dependencies when available.
3. Normalize license names and flag unknown, custom, or multi-license entries.
4. Compare findings against stated policy or common risk categories.
5. Generate a compliance report and a notice or attribution draft when requested.
6. Separate legal facts from engineering inferences and avoid legal-advice language.
7. Document missing metadata and packages requiring manual verification.
8. Summarize remediation options (replace, isolate, clarify, add notices).

## Output

- License audit report with risk categories
- Notice or attribution draft (if requested)
- List of unknown or ambiguous licenses
- Remediation options and manual review items

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Provide compliance guidance, not legal advice; clearly mark where counsel review is needed.
