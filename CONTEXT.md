# AgentSplit domain language

Terms used in code, docs and reports. When a name in the code and a word here
disagree, fix one of them.

**Target**
The app under test. It owns the fixtures, evaluates the flag, and grades the
result. It is reached only through the target contract (`POST /agentsplit/trials`,
`GET /agentsplit/trials/:id/verdict`). Example: Ledgerline Ops (`apps/console`).

**Variant**
One version of the screen, selected by a Flagsmith multivariate flag. Reported
as the Flagsmith variation key (`control`, `modern`, ...), which is what
Flagsmith attributes exposures to.

**Task**
A kind of job an agent is asked to do on the target, such as `refund-line`. A
task generates a **world** from a seed and difficulty, writes the
**instruction**, and grades the final world. Tasks never look at the variant.

**Trial**
One agent attempt at one generated world. The trial ID is the Flagsmith
identity, so exposure and outcome events attach to the same identity.
_Avoid_: run (a run is a batch), session.

**Exposure**
The first render of a trial's screen, when the target evaluates the flag with
`getExperimentFlag`. A trial that never renders is never exposed and is not in
any denominator.

**Verdict**
The target's server-side grading of the final world: the variant, a list of
**checks**, and `correct` (all checks pass). The answer key never leaves the
target.

**Budget**
Predeclared token and time limits. A trial is **within budget** when the
driver finished on its own, usage was reported, and both limits held.

**Success**
Correct and within budget. This is the primary metric (`agent_task_success`).

**Limit**
The hard stop for a trial (seconds). Different from the budget: exceeding the
limit kills the agent; exceeding the budget only means "not a success".

**Protocol**
The frozen experiment plan (`experiments/*.protocol.json`): hypothesis, flag,
tasks, difficulties, trial count, seed, agent, budget, limit, concurrency,
desktop. Committed before the scored run.

**Plan**
The ordered trial list built from a protocol by `planTrials`: blocks that
contain every task × difficulty cell once, shuffled within the block.

**Desktop**
A screen the agent sees and acts on: Xvfb + Chromium in a Render Sandbox
(`RenderSandboxDesktop`) or local headless Chromium (`PlaywrightDesktop`).

**Driver**
An agent harness that operates a desktop: `CodexDriver` (Codex CLI with a
ChatGPT sign-in) or `ScriptedDriver` (deterministic, for tests).

**Bridge**
The loopback HTTP endpoint through which the driver's MCP server reaches the
runner's desktop. It validates each action and records it as a **step**.

**Step**
One agent action on the desktop. Screenshots are steps with a **frame**.

**Outcome sink**
Where outcome events go: `FlagsmithSink` (experiment events) or `MemorySink`.
