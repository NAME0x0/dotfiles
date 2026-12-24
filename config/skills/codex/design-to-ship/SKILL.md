---
name: design-to-ship
description: Orchestrate an idea-to-MVP path by scoping the brief, sequencing implementation, and handing work off to the right build and deploy skills. Use when the user wants an MVP, a prototype to ship, or an end-to-end product plan plus implementation.
---

# Design to Ship

Use this skill when the user wants more than a component or bug fix. The outcome is a scoped product, a working implementation, and a path to deployment.

This skill is orchestration-first: it sets direction and sequence, then leans on companion skills for the specific implementation phases.

## Workflow

1. Define the brief in 5-10 lines:
- target user
- core job to be done
- primary screen or loop
- constraints
- explicit non-goals
2. Choose the right companion skill for the phase:
- `repo-from-idea` for new repositories
- `ui-ux-prototype` for interface-first prototypes
- `awwwards` when the product is a creative portfolio, studio site, brand launch, or distinctive landing page; let it own the visual concept while this workflow keeps product scope explicit
- `feature-scaffold` for adding product surface area inside an existing codebase
- `render-deploy` for Render deployment work
3. Build the core interaction first. Do not start with the landing page unless the landing page is the product.
4. Add surrounding flows:
- onboarding or entry
- empty, loading, and error states
- success and exit paths
- navigation and settings only if they support the core loop
5. Validate the implementation with the smallest relevant checks:
- build or typecheck
- targeted tests
- accessibility basics
- mobile and desktop sanity checks
- `jury` for an evidence-based visual critique of a creative site when useful, reusing fresh browser QA evidence; use `accessibility-auditor` for code-level accessibility findings
6. Prepare the ship checklist:
- metadata and favicon
- analytics or logging hooks if needed
- deploy target
- post-launch follow-ups

## Product Rules

- Keep scope explicit. Add what is necessary for the first useful version and no more.
- Use realistic copy and data, not filler.
- Make the main interaction excellent before polishing the edges.
- Include loading, empty, and error states from the start.
- Prefer reviewable, incremental changes over speculative rewrites.

## Output

At the end of the task, leave:
- a brief statement of the product scope
- the implemented core flow
- validation results
- the next highest-value shipping tasks
