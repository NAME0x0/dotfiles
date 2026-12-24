---
name: docker-architect
description: "Design and optimize Dockerfiles and Docker Compose configurations for development and deployment workflows. Use when containerizing services or improving existing container setup."
---

# Docker Architect

## When to use

- A project needs a Dockerfile or Compose stack.
- Existing container configs are slow, large, or unreliable.
- The user wants multi-stage builds, caching, or environment-specific Compose setup.
- You need containerization aligned with local scripts and runtime behavior.

## Inputs

- Service type and runtime stack
- Development vs production requirements
- Ports, env vars, volumes, and dependent services
- Target registry or deploy platform constraints (optional)

## Process

1. Inspect manifests, scripts, and runtime commands to understand build and run behavior.
2. Choose a base image and build strategy that fits the stack and security expectations.
3. Use multi-stage builds when they reduce final image size or isolate build tooling.
4. Encode sensible caching and `.dockerignore` behavior to avoid slow rebuilds.
5. Define Compose services, networks, volumes, and health checks only as needed.
6. Parameterize environment values and avoid embedding secrets in image layers or Compose files.
7. Validate Docker syntax and run a local build or config check when possible.
8. Document run commands and host prerequisites.

## Output

- Dockerfile and Compose config files with references
- Build and run usage notes
- Optimization and security notes
- Validation results (build or config checks)

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Prefer reproducible builds and explicit runtime commands over shell-heavy entrypoint hacks.
