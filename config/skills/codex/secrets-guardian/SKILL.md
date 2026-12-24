---
name: secrets-guardian
description: "Scan for hardcoded secrets and credential leaks, then add prevention checks and remediation guidance. Use when auditing repositories for secret exposure risk or improving commit-time protections."
---

# Secrets Guardian

## When to use

- The user asks for a secret scan or leakage audit.
- A repo needs pre-commit or CI checks for secret detection.
- A recent incident or suspicious string needs verification.
- You need remediation guidance for exposed credentials or tokens.

## Inputs

- Scope to scan (repo, directory, changed files, or git history if requested)
- Existing secret-scanning tools or hooks in the project
- Whether to report only or also install prevention checks
- Constraints on scanning history or external services

## Process

1. Scan the requested scope for likely secrets using search patterns and available tooling.
2. Differentiate real risk from test fixtures, placeholders, and obvious fake examples.
3. Classify findings by severity and exposure type (committed, untracked, config, docs).
4. Patch obvious hardcoded secrets out of code or config when safe and replace with env vars.
5. Add or improve prevention mechanisms (pre-commit hooks, CI checks, docs) if requested.
6. Avoid printing or re-sharing sensitive values in logs or final responses.
7. If real exposure is likely, provide containment steps (rotate or revoke) with file references.
8. Summarize findings, false positives, and prevention coverage gaps.

## Output

- Secret scan report with prioritized findings
- Remediation patches or env-var migrations (if applied)
- Prevention hook or CI updates (if requested)
- Credential rotation or remediation recommendations

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Never echo suspected secrets back in full; redact values in outputs and summaries.
