# 1. Flagsmith assigns variants and computes the result

Date: 2026-11-29 · Status: accepted

## Context

AgentSplit could randomise variants itself and compute statistics locally.
That would make Flagsmith decorative and give two sources of truth.

## Decision

The target app evaluates the flag with `getExperimentFlag(flag, trialId)` on
the first render, which records the exposure. The runner sends outcome events
with `trackEvent` under the same identity. The decision is read from the
native Flagsmith result (Bayesian chance to beat control, credible interval).
The local report only explains the result: costs, breakdowns and replays.

## Consequences

- The runner never knows the variant before grading, so it cannot bias the run.
- Shipping the winner is ending the experiment in Flagsmith; the same flag
  then serves the decision to real users.
- Flagsmith's display thresholds (50 identities and 5 conversions per arm)
  set the minimum size of a scored run.
