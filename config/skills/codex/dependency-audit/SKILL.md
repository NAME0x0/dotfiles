---
name: dependency-audit
description: "Audit dependencies for vulnerabilities, outdated packages, risky transitive deps, and upgrade paths. Use when assessing supply-chain risk or planning safe dependency updates."
---

# Dependency Audit

## When to use

- The user asks for dependency security review or upgrade guidance.
- The project has stale dependencies or recent CVE concerns.
- A release requires supply-chain risk assessment.
- You need a safe upgrade plan instead of blind mass updates.

## Inputs

- Package ecosystem(s) in scope (npm, pip, cargo, etc.)
- Manifest/lockfiles and current branch state
- Upgrade constraints (major-version freezes, compatibility requirements)
- Whether network/package audit commands are available

## Process

1. Detect package managers and lockfiles present in the repository.
2. Collect dependency inventories (direct and, when available, transitive) using project-native tooling.
3. Run ecosystem audit commands when possible; otherwise inspect lockfile age and versions as a fallback.
4. Group findings by severity and exploitability, not just by count.
5. Distinguish direct dependencies from transitive ones and identify who introduces risky transitive packages.
6. Propose upgrade paths in safe batches (patch/minor first, major upgrades with compatibility notes).
7. Flag license/pinning/reproducibility concerns that affect upgrade strategy.
8. Summarize exact commands run, findings, and recommended remediation order.

## Output

- Dependency audit report with prioritized findings
- Recommended upgrade batches and rationale
- Commands run and any tool/network limitations
- Residual risks and follow-up validation steps

## Codex Execution Notes

- Prefer project-native audit commands via `shell_command` (`npm audit`, `pip-audit`, `cargo audit`, etc.) when available.
- If tooling is unavailable, provide a structured manual audit based on manifests/lockfiles and clearly label limitations.
