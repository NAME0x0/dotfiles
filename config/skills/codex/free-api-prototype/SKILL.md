---
name: free-api-prototype
description: "Research current free or public APIs and implement a minimal integration prototype with tradeoffs and setup notes. Use when prototyping features without committing to paid providers."
---

# Free API Prototype

## When to use

- The user asks for a free or public API recommendation and prototype integration.
- A feature needs real data quickly without paid infrastructure.
- Multiple API options must be compared before choosing one.
- You need a working adapter plus setup guidance for a prototype.

## Inputs

- Desired functionality or data and expected usage pattern
- Target runtime or project context
- Auth constraints (no auth, API key, OAuth)
- Reliability and rate-limit expectations

## Process

1. Inspect the local project to see where integrations and config live.
2. Research candidate APIs and verify current free-tier details from primary docs.
3. Compare candidates on auth, limits, schema quality, CORS, and licensing fit.
4. Smoke-test the chosen API with a simple request before writing integration code.
5. Implement a minimal client or adapter matching local error handling and config patterns.
6. Add a small test or mock-based check if live calls are unstable or require secrets.
7. Document setup steps, env vars, and prototype limitations.
8. Report alternatives considered and why they were rejected.

## Output

- API recommendation with tradeoff summary
- Prototype integration code and config docs
- Smoke or test results
- Limitations and upgrade-path notes

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Treat API pricing and free-tier facts as time-sensitive and verify them before recommending.
