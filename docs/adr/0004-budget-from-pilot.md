# 4. The scoring budget is set from pooled pilot data, before the scored run

Date: 2026-11-29 · Status: accepted

## Context

In the pilot, the agent completed almost every task correctly in both
variants. A correctness-only metric would not separate the designs; what
differs is how much effort the agent spends.

## Decision

The primary metric is "correct within budget". The token and time budgets are
set from the pilot pooled across variants (variant-blind), committed in the
protocol, and never changed after the scored run starts. Pilot data is kept
in a separate Flagsmith environment (`pilot`) and never mixed with `eval`.

## Consequences

- The metric answers the question teams actually ask: does the new screen let
  agents finish the job without burning more tokens and time?
- Correctness, tokens and seconds are still reported as separate metrics, so
  a reader can see whether a loss came from errors or from cost.
