---
name: implement-paper
description: "Translate research papers or technical specs into implementation plans, starter code, and validation checkpoints. Use when building a prototype or reproduction from a paper, PDF, or formal document."
---

# Implement Paper

## When to use

- The user wants an implementation from a paper or technical document.
- An algorithm or spec must be converted into code and tests.
- A proof of concept is needed before full reproduction work.
- The task requires extracting assumptions from dense technical text.

## Inputs

- Paper or spec source (URL, PDF path, pasted text, arXiv ID)
- Target language/framework and scope (full, partial, MVP)
- Compute or data constraints and validation targets
- Required fidelity vs the source document

## Process

1. Read the implementation-critical sections first (methods, equations, interfaces, evaluation).
2. Extract inputs, outputs, algorithm steps, assumptions, and evaluation expectations.
3. Separate explicit facts from inferred decisions and list ambiguities early.
4. Produce a phased implementation plan before coding (core logic, validation, optimization).
5. Reuse local utilities and project patterns where they fit the paper requirements.
6. Implement the smallest correct slice first, then add tests tied to examples or invariants.
7. Run lightweight validation and document what remains for full reproduction.
8. Summarize deviations from the paper and why they were made.

## Output

- Implementation plan and scope boundaries
- Code and tests for the implemented slice
- Validation results vs target behavior or invariants
- Ambiguities, assumptions, and next steps

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Clearly label inferred implementation choices so users can distinguish them from source facts.
