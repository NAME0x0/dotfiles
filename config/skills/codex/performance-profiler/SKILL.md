---
name: performance-profiler
description: "Identify and prioritize performance bottlenecks using measurements and focused experiments, then propose or apply low-risk optimizations. Use when a feature is slow or performance has regressed."
---

# Performance Profiler

## When to use

- The user reports slowness, high resource use, or performance regressions.
- A hot path needs profiling before optimization work.
- You need measured evidence to prioritize improvements.
- A change may affect throughput or latency and needs validation.

## Inputs

- Target workflow, function, endpoint, or job and symptoms
- Metric of interest (latency, throughput, CPU, memory, IO)
- Available profiling tools or benchmark harnesses
- Time budget (quick triage vs deeper profiling)

## Process

1. Reproduce the performance symptom with a stable input or workload baseline.
2. Measure before changing code and record the baseline command and conditions.
3. Identify hot paths via profiling tools, timing instrumentation, or focused benchmarks.
4. Separate algorithmic issues from IO, caching, allocation, or configuration bottlenecks.
5. Propose optimizations in priority order by impact vs implementation risk.
6. Apply small changes when requested and re-measure under the same conditions.
7. Avoid overfitting to a single synthetic case without stating the limitation.
8. Report measured improvements and remaining bottlenecks.

## Output

- Profiling findings with evidence and hotspots
- Optimization recommendations or applied changes
- Before and after measurements (when changes were made)
- Benchmark limitations and next experiments

## Codex Execution Notes

- Start with an explorer pass when repository structure or conventions are unclear.
- Use `multi_tool_use.parallel` for independent discovery (searches, file reads, config inspection).
- Prefer `apply_patch` for targeted text edits and `shell_command` for tool execution/validation.
- Run the smallest relevant validation command before widening scope.
- Always record baseline conditions so performance claims are reproducible.
