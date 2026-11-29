# 2. Three seams: Target, Desktop, Driver

Date: 2026-11-29 · Status: accepted

## Context

The value of AgentSplit is reuse: another team should bring its own app and
keep everything else. The parts that vary are the app, where the screen runs,
and which agent drives it.

## Decision

`@agentsplit/core` defines three interfaces and owns the trial lifecycle
(`runTrial`) and batch scheduling (`runBatch`) behind them:

| Seam    | Adapters in this repo                              |
|---------|----------------------------------------------------|
| Target  | `HttpTarget` + `@agentsplit/target-kit`; console, grocery |
| Desktop | `RenderSandboxDesktop`, `PlaywrightDesktop`        |
| Driver  | `CodexDriver`, `ScriptedDriver`                    |

Outcome sinks (`FlagsmithSink`, `MemorySink`) are a fourth, smaller seam.
Every seam has at least two adapters, so none is hypothetical.

## Consequences

- A new app needs one file of task definitions plus `createTargetKit`.
- `runTrial` is tested with fakes for every seam; ordering bugs (exposure
  before drive, outcomes under the exposure identity) are caught once.
