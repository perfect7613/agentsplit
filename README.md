# AgentSplit

**A/B test the screens AI agents use, with Flagsmith Experimentation.**

More of the people using your product are now AI agents: browser agents and
computer-use agents working through the same screens as human users. A redesign that
looks better to people can quietly make an agent's job slower, more expensive,
or wrong. Teams usually find out from support tickets.

AgentSplit lets you test that before you ship. You put the old and new screens
behind one Flagsmith flag. Real agents then work through real tasks on real
desktops in both variants. Flagsmith's native experiment result tells you
whether the new screen still lets agents finish the job correctly within a
token and time budget.

> **Everything runs on Render:** self-hosted Flagsmith, the apps under test,
> and a controller sandbox that runs the Codex agent and its desktops. A laptop
> only starts runs and reads results. Results of the frozen run are in
> [Results](#results).

---

## The problem, concretely

Ledgerline Ops (`apps/console`) is a made-up order-operations console. The
team wants to ship a **modern** orders table:

|             | `classic` (control)                   | `modern` (treatment)                            |
| ----------- | ------------------------------------- | ----------------------------------------------- |
| Long lists  | numbered pages                        | infinite scroll                                 |
| Search      | text box + **Search** button          | instant filter as you type                      |
| Row actions | labelled **View** button, detail page | icon buttons revealed **on hover**, side drawer |
| Changes     | confirm page before every change      | applied at once, **Undo** toast                 |

People like the modern table. But hover-only icons, infinite scroll and
undo toasts are exactly the patterns that can trip up screenshot-driven
agents, and customers already point agents at this console to issue refunds and
put orders on hold.

**Hypothesis:** the modern table does not lower the share of agent sessions
that leave a fully correct result within the token and time budget.

Every trial is one of six everyday jobs, generated fresh from a seed, in an
easy (36 orders) or hard (96 orders, more look-alikes) world. Each task
targets a UI pattern where the two tables actually differ:

| Task           | Example instruction                                                                                                          | What it stresses                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `refund-line`  | _"Kavya Bhat says the Desk lamp in their order placed on 12 Nov 2026 arrived damaged. Refund that item on that order only."_ | finding one order among same-customer, same-item look-alikes; a line-level action in a detail page vs a drawer                           |
| `hold-stale`   | _"Put on hold every order from Pune that is still "Awaiting payment" and was placed more than 7 days ago."_                  | filtering, then acting on several rows: confirm pages vs hover icons                                                                     |
| `hold-none`    | the same instruction, but **nothing qualifies** (only near misses, one exactly 7 days old)                                   | the balanced negative case: does the agent change nothing? The modern table applies a stray click at once                                |
| `edit-address` | _"Order SO-51871 is going to the wrong address. Change it to …"_                                                             | a form in a page vs a side drawer; the hard order is deep in the list                                                                    |
| `release-hold` | _"Ravi Iyer's order going to Kochi was put on hold by mistake. Release that hold."_                                          | recovering from a mistake; the hard world puts the same customer's legitimate hold in another city                                       |
| `top-unpaid`   | _"Put the single largest order that is still "Awaiting payment" on hold."_                                                   | nothing to search for: the agent must scan every row, by page or by infinite scroll; hard worlds add a bigger order that is already paid |

The server grades the **final state**, including that nothing else changed. The
agent never sees the answer key, and the runner never sees the variant until
after grading. Every task has a reference solution in the tests that passes
its grader, plus tests for its traps, and the generators are checked over
24,000 worlds for exactly one correct answer.

---

## How it works

```mermaid
flowchart LR
  Laptop["Your laptop<br/>start a run · read results"] -. "render sandboxes exec" .-> CLI

  subgraph Render["Render"]
    subgraph SB["Controller: Render Sandbox (8 CPU · 16 GB · egress allow-list)"]
      CLI["agentsplit run"] --> Core["@agentsplit/core<br/>plan · runTrial · runBatch"]
      Core --> Driver["CodexDriver<br/>codex exec + desktop MCP"]
      Driver -- "MCP tool calls" --> Bridge["bridge<br/>validates and logs each action"]
      Bridge --> Ctl["desktopctl"]
      Ctl --> X["one Xvfb + Chromium per worker<br/>1280×800 kiosk · fresh profile per trial"]
      Core --> Sink["FlagsmithSink<br/>trackEvent"]
    end
    App["Target app<br/>Ledgerline Ops / FreshBasket<br/>+ target-kit"]
    FS["Self-hosted Flagsmith<br/>API + task processor"]
    DB[("Postgres<br/>flags + experiment events")]
  end

  X -- "HTTPS" --> App
  App -- "getExperimentFlag → exposure" --> FS
  Sink -- "outcome events" --> FS
  Core -- "open trial / verdict" --> App
  FS --- DB
```

One trial, step by step:

```mermaid
sequenceDiagram
  autonumber
  participant R as Runner (runTrial)
  participant T as Target app
  participant F as Flagsmith (self-hosted)
  participant D as Desktop (Xvfb + Chromium on Render)
  participant A as Agent (Codex)

  R->>T: POST /agentsplit/trials {trialId, task, seed}
  T-->>R: startUrl + instruction (same in every variant)
  R->>D: reset(startUrl): fresh Chromium profile
  D->>T: GET /t/{trialId}/
  T->>F: getExperimentFlag("orders_table", trialId)
  F-->>T: variant (exposure recorded)
  R->>A: instruction + desktop tools only
  loop until the agent stops or hits the limit
    A->>D: screenshot / click / type / scroll (via MCP → bridge)
  end
  R->>T: GET /agentsplit/trials/{id}/verdict
  T-->>R: variant, checks, correct
  R->>F: trackEvent(agent_task_success | correct | tokens | seconds | actions, identity = trialId)
  R->>R: trace.json + every frame the agent saw
```

### What Flagsmith does (and AgentSplit does not)

- **Assignment and exposure:** the target calls `getExperimentFlag` on the
  first render. AgentSplit never randomises.
- **Metrics:** created by `agentsplit provision` on the experiment:

  | Event                | Aggregation | Expected direction | Role                                              |
  | -------------------- | ----------- | ------------------ | ------------------------------------------------- |
  | `agent_task_success` | occurrence  | increase           | **goal**: correct and within budget               |
  | `agent_task_correct` | occurrence  | not decrease       | **guardrail**: correctness at any cost            |
  | `agent_tokens`       | mean        | not increase       | **guardrail**: tokens per trial (input + output)  |
  | `agent_seconds`      | mean        | not increase       | **guardrail**: time from first screen to stop     |
  | `agent_actions`      | mean        | not increase       | **guardrail**: screenshots, clicks, keys, scrolls |

- **Statistics and decision:** the native Bayesian result (chance to beat
  control, 95% credible interval, SRM check). Ending the experiment in
  Flagsmith rolls out the chosen variant on the same flag.
- **Event store:** the "Flagsmith database" warehouse, so self-hosting needs
  no separate analytics stack.
- **Segments:** provisioning creates an **AI agents** segment
  (`client_type = agent`; target apps send that trait). `agentsplit end
--segment "AI agents"` ships the winner to agent traffic only, as a segment
  override, and leaves humans on control.
- **Fixed flags per environment:** a protocol can hold other flags constant
  (the WebMCP experiment fixes `orders_table = modern`). The target evaluates
  them in the same identity call without recording an exposure, so only the
  experiment flag is randomised.

---

## Quick start

### 1. Self-host Flagsmith on Render (one click)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/perfect7613/agentsplit)

`render.yaml` creates Postgres, Flagsmith (pinned `2.295.2`, Experimentation
on), the Flagsmith task processor and the two demo apps. Two settings that
are easy to miss are already handled:

- `PROMETHEUS_MULTIPROC_DIR=/dev/shm`: Render starts containers with an empty
  `/tmp`, and the image's default metrics directory would not exist.
- The "Flagsmith database" warehouse is a `postgres` connection with
  `config: {"source": "flagsmith_database"}`. The provisioner creates it that
  way. A connection of type `flagsmith` is accepted but stores no events.

Open the Flagsmith URL and sign up; the first account is the admin.

Prefer Docker locally? `docker compose -f deploy/docker-compose.yml up` runs the same stack.

### 2. Provision the experiment

```sh
npm ci
export FLAGSMITH_HOST=https://<your-flagsmith>.onrender.com
export FLAGSMITH_ADMIN_EMAIL=... FLAGSMITH_ADMIN_PASSWORD=...

npx agentsplit provision experiments/orders-table.protocol.json --env pilot,eval --start-in pilot
```

This creates (or finds) the project, the multivariate flag with keyed
variations, the five metrics, the "Flagsmith database" warehouse, and a
running experiment. It is safe to re-run. It prints the environment keys to
set on the target app (`FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_URL`).

### 3. Start the controller on Render

The controller is one Render Sandbox. It runs the `agentsplit` runner, the
Codex agent and one Xvfb + Chromium desktop per worker. Its network egress is
an allow-list: OpenAI/ChatGPT for the agent, npm/GitHub for setup, and your
apps on Render.

```sh
npx agentsplit desktop:build          # once: snapshot with Xvfb, Chromium, xdotool, ImageMagick

render sandboxes create --from agentsplit-desktop --plan 8c-16g --idle-timeout 0 \
  --name agentsplit-controller --wait \
  --allow-egress-https chatgpt.com --allow-egress-https '*.chatgpt.com' --allow-egress-https '*.openai.com' \
  --allow-egress-https registry.npmjs.org --allow-egress-https github.com --allow-egress-https codeload.github.com \
  --allow-egress-https <your-app>.onrender.com --allow-egress-https <your-flagsmith>.onrender.com

render sandboxes copy deploy/controller-setup.sh <sbx>:/root/setup.sh
render sandboxes exec <sbx> -- sh /root/setup.sh
render sandboxes exec <sbx> -- codex login --device-auth   # open the link, enter the code, from any browser
```

The agent runs on your ChatGPT sign-in, so no API key is needed. The
sign-in stays inside that sandbox; stop the sandbox when you are done.

### 4. Pilot, freeze, run

```sh
# env file with AGENTSPLIT_TOKEN, FLAGSMITH_API_URL, FLAGSMITH_ENVIRONMENT_KEY
render sandboxes copy run.env <sbx>:/root/run.env
render sandboxes exec <sbx> -- sh -c 'cd /root/agentsplit && set -a && . /root/run.env && set +a &&
  nohup node packages/cli/src/agentsplit.ts run experiments/orders-table.protocol.json --out /root/runs/scored > /root/run.log 2>&1 &'

npx agentsplit results --env-key <key> --experiment <id>    # native Flagsmith result
```

Run a pilot first in a separate `pilot` environment. Set the budget from the
pilot pooled across variants, commit it in the protocol, then run the scored
batch in a fresh environment (see [ADR 4](docs/adr/0004-budget-from-pilot.md)).
Before the first trial, `run` checks that the target keeps trials across
requests: right after a deploy, Render serves from the old and new instance
for a moment.

Other desktops: `--desktop render-sandbox` gives every worker its own Render
Sandbox, driven from wherever the runner is. `--desktop local` uses headless
Chromium on your machine. `--dry-run` skips sending events.

Each run writes `runs/<id>/results.jsonl`, one folder per trial (`trace.json`,
every frame, the raw agent events) and `report/index.html`, with per-variant
costs, the task × difficulty breakdown and a replay page per trial.

---

## Use AgentSplit on your own app

You write the tasks; everything else is shared.

```ts
import { createTargetKit, type TaskDefinition } from '@agentsplit/target-kit';
import { FlagsmithAssigner, connectFlagsmith, connectionFromEnv } from '@agentsplit/flagsmith';

const checkout: TaskDefinition<Cart, Answer> = {
  id: 'apply-coupon',
  generate(seed, difficulty) {
    /* build a world + instruction + answer key */
  },
  grade(world, key) {
    /* return checks; all must pass */
  },
  changes(world) {
    /* what the agent changed, for the replay */
  },
};

const flagsmith = connectFlagsmith(connectionFromEnv()!);
const kit = createTargetKit({
  flag: 'checkout_layout',
  assign: (flag, id) => new FlagsmithAssigner(flagsmith, 'control').assign(flag, id),
  tasks: [checkout],
  token: process.env.AGENTSPLIT_TOKEN!,
  publicUrl: process.env.PUBLIC_URL!,
});

app.use(kit.router); // runner contract
app.get('/t/:trialId/checkout', kit.page, (req, res) => {
  // first render = exposure
  res.send(req.trial!.assignment!.value === 'one_page' ? onePage(req.trial) : steps(req.trial));
});
```

`examples/grocery` is a complete second app in one file: FreshBasket with a
`pack_picker` flag (size dropdown vs size chips) and a task that asks for
_separate_ 500 g packs. It runs through the same runner, desktops and
Flagsmith instance:

```sh
npx agentsplit run experiments/grocery-packs.protocol.json --trials 8
```

On the shared controller and Flagsmith, its 8-trial run (experiment *Pack
picker: reuse demo*, environment `grocery-demo`) graded 8/8 correct, 4 per
variant, with no code changed outside `examples/grocery`. That is too few for
a Flagsmith verdict (it needs 50 identities per arm); it shows the toolkit
works on a second app unchanged.

---

## Repository map

```
packages/
  core/           trial lifecycle, batch scheduler, protocol + plan, outcome events, seams
  target-kit/     Express middleware: runner contract, exposure on first render, auth
  flagsmith/      SDK client with events, FlagsmithAssigner, FlagsmithSink, Admin API, provision()
  desktop/        X11Desktop, RenderSandboxDesktop (+ desktopctl.sh, install.sh), PlaywrightDesktop
  driver-codex/   CodexDriver, desktop MCP server, bridge, tool definitions
  cli/            agentsplit provision | desktop:build | run | results | report
apps/console/     Ledgerline Ops: the orders console under test (classic vs modern orders table)
examples/grocery/ FreshBasket: second target, proves reuse
experiments/      frozen protocols
docs/adr/         decisions (why Flagsmith decides, the three seams, desktops, budget)
CONTEXT.md        domain language
render.yaml       Render Blueprint · deploy/controller-setup.sh · deploy/docker-compose.yml for local
```

Architecture notes: the trial lifecycle lives in one function, `runTrial`. It
sits behind three seams (`Target`, `Desktop`, `Driver`), each with two
adapters in this repo, so the ordering rules (exposure before the agent starts,
outcomes under the exposure identity, failed trials kept in the denominator)
are written and tested once. See [docs/adr](docs/adr).

## Fairness and safety

- **Same everything but the screen.** Identical instruction, model, reasoning
  effort, screen size, Chromium build, fonts, action set and limits in both
  arms. Variant assignment is Flagsmith's, made at first render.
- **Interleaved plan.** Trials are planned in blocks that contain every task ×
  difficulty cell once, so the case mix is balanced at every point of the run.
- **Graded server-side.** Checks run on the final state. Answer keys never
  leave the target, and the runner learns the variant only from the verdict.
- **The agent can only use the screen.** Codex runs with shell, web search,
  apps, plugins and its own browser and computer-use tools disabled, in an
  empty read-only directory. Its only tools are the seven desktop actions, plus,
  when the page registers WebMCP tools, those tools (a second MCP server named
  `website`, listed from the page itself). The bridge rejects off-screen
  coordinates, keys that are not on the allow-list, and website tools the page
  did not register.
- **Contained network.** The controller sandbox's egress is an HTTPS
  allow-list: the apps under test, self-hosted Flagsmith, OpenAI/ChatGPT for
  the agent and the package registries used at setup. (With
  `--desktop render-sandbox`, each desktop gets its own sandbox whose only
  allowed host is the target.)
- **Clean desktop every trial.** Each worker has its own X display and
  Chromium; every trial starts a new browser profile on a world generated
  only for that trial, so nothing carries over between trials.
- **Failed trials count.** Timeouts and wrong answers stay in every
  denominator. Missing usage is reported as missing, never as zero.

## Results

Two experiments on the same six tasks, 144 trials each (6 tasks × easy/hard ×
12), one agent (Codex, `gpt-6.2-astra`, reasoning effort low), the same
160k-token / 35-second budget. The budget was frozen from a variant-blind
pilot (75th percentile of 36 pooled trials) before either scored run. Numbers
in the tables are Flagsmith's own result for the experiment (Bayesian,
chance to beat control and 95% credible interval); per-task counts come
from the run's traces.

### Experiment 1: does the modern table hurt agents? (`orders_table`, classic vs modern)

Environment `scored`, experiment _Orders table redesign: 6 agent tasks (scored)_.
Flagsmith counted 76 control and 75 modern identities (7 more than 144: an
aborted first start exposed them; they are kept, intention-to-treat).

| Metric                          | Role      | Lift (modern vs classic)              | 95% CI           | Chance to beat control |
| ------------------------------- | --------- | ------------------------------------- | ---------------- | ---------------------- |
| Success (correct within budget) | goal      | **+11.3%**                            | −11.7% to +34.3% | 83%                    |
| Correct at any cost             | guardrail | 0% (every trial correct in both arms) |                  | held                   |
| Tokens per trial                | guardrail | −6.8%                                 |                  | 81%                    |
| Seconds per trial               | guardrail | −3.8%                                 |                  | 71%                    |
| Actions per trial               | guardrail | **−24.9%**                            | −41.2% to −8.6%  | **99.9%**              |

| Task         | classic: success, tokens | modern: success, tokens |
| ------------ | ------------------------ | ----------------------- |
| refund-line  | 12/12 · 88k              | 11/12 · 99k             |
| hold-stale   | 5/11 · 178k              | 6/13 · 169k             |
| hold-none    | 12/13 · 63k              | 10/11 · 67k             |
| edit-address | 9/11 · 117k              | 11/13 · 115k            |
| release-hold | 12/12 · 82k              | 12/12 · 83k             |
| top-unpaid   | **1/13** · 193k          | **6/11** · 140k         |

**Reading it.** The hypothesis was a non-inferiority one ("does not lower
success"), and the data supports it: no guardrail moved the wrong way and
correctness never dropped. The modern table needs a quarter fewer actions
(confidently), and the one big per-task gap favours it: on _top-unpaid_,
paging through numbered pages blew the budget almost every time, while
infinite scroll let the agent scan everything in fewer screenshots. The
patterns we feared (hover-only icons, undo toasts) did not trip this agent.
**Decision:** ship `modern`; it is safe for agents.

### Experiment 2: WebMCP tools vs computer use only (`webmcp_tools`, off vs on)

Environment `webmcp`, experiment _WebMCP tools vs computer use only_. The
layout is held at `modern` in both arms (a fixed flag value in that
environment), so the only difference is whether the page registers WebMCP
tools (`search_orders`, `get_order`, `hold_order`, `release_hold`,
`refund_item`, `change_address`). The tools can do exactly what the screen
can (the search is the same text search, with no sorting), and the agent
keeps its desktop in both arms.

Flagsmith counted 67 off / 77 on (random split; p ≈ 0.4). Every "on" trial
was offered the tools and every "off" trial none (recorded per trial in
`page-tools.json`); 72 of 77 "on" agents used them.

| Metric                          | Role      | Lift (on vs off)                      | 95% CI           | Chance to beat control |
| ------------------------------- | --------- | ------------------------------------- | ---------------- | ---------------------- |
| Success (correct within budget) | goal      | **+16.6%** (92.2% vs 79.1%)           | +0.2% to +32.9%  | **97.7%**              |
| Correct at any cost             | guardrail | 0% (every trial correct in both arms) |                  | held                   |
| Tokens per trial                | guardrail | **−30.0%** (85k vs 122k)              | −37.2% to −22.8% | **100%**               |
| Seconds per trial               | guardrail | −8.5%                                 | −35.4% to +18.4% | 73%                    |
| Actions per trial               | guardrail | **−49.6%** (7.8 vs 15.5)              | −57.4% to −41.8% | **100%**               |

| Task         | off: success, tokens | on: success, tokens |
| ------------ | -------------------- | ------------------- |
| refund-line  | 11/13 · 116k         | 11/11 · 93k         |
| hold-stale   | **4/11** · 193k      | **13/13** · 86k     |
| hold-none    | 11/11 · 82k          | 10/13 · 92k         |
| edit-address | 8/10 · 116k          | 13/14 · 74k         |
| release-hold | 9/9 · 91k            | 14/15 · 75k         |
| top-unpaid   | 10/13 · 125k         | 10/11 · 95k         |

**Reading it.** Same correctness, a third fewer tokens and half the
actions, and success went up with 97.7% probability. The win is largest
where pixels are most expensive: _hold-stale_ (filter a long list, act on
several rows) went from 4/11 to 13/13 at less than half the tokens. The
hypothesis asked for a ≥20% relative lift in success; the point estimate is
+16.6% and the interval reaches +32.9%, so the tokens part is confirmed and
the 20% bar is not yet. The three _hold-none_ "on" misses were all correct
but over time: two were the run's first, cold-start trials and one was a
harness stall after the agent had already answered in 11 s. They stay in
the denominator.
**Decision:** ship `on`, to the **AI agents** segment (`client_type = agent`)
first: `agentsplit end --env-key <key> --experiment <id> --ship on --segment "AI agents"`.

### What this means

For an app that agents use, a cleaner layout is worth a little (−25%
actions). Giving agents the app's own tools through WebMCP is worth much more
(−30% tokens, −50% actions, higher success), and it is a change you can put
behind a Flagsmith flag, test against real agents and roll out to agent
traffic only, like any other feature. Screenshots of both results pages are
in [`docs/results/`](docs/results/).

### Limits

One agent and model; 144 trials per experiment, so per-task cells are small
(~12) and only the pooled numbers carry the claims. The time budget includes
page loads from a small self-hosted Flagsmith on Render; both arms pay it
equally.

## Tests

```sh
npm test         # core lifecycle with fakes, graders, both UI variants in Chromium, MCP bridge
npm run typecheck
```

## License

MIT

## AI usage

Claude was used to help with parts of making this project.
