# Demo video script (target 2:45)

Narration runs at about 150 words a minute. **On screen** is what to show while
saying each part.

---

### 0:00–0:20 · Hook

**On screen:** a trial replay (the report page) of an agent clicking through the
orders console.

> "More and more of the people using your product aren't people. They're AI
> agents, clicking through the same screens your customers do. So when you
> ship a redesign, how do you know you didn't just make every agent slower,
> more expensive, or wrong? This is AgentSplit: A/B testing for the screens AI
> agents use, built on self-hosted Flagsmith Experimentation."

### 0:20–0:45 · The setup

**On screen:** Ledgerline Ops, classic table, then the modern table. Then the
`orders_table` flag in Flagsmith with its two variations.

> "Here's Ledgerline Ops, an order-operations console. The team wants to
> replace the classic table (pages, a search button, labelled buttons) with
> a modern one: infinite scroll, hover icons, undo toasts. Both versions sit
> behind one Flagsmith flag, `orders_table`. Flagsmith decides which version
> each agent sees, and records the exposure on the first render."

### 0:45–1:15 · How a trial works

**On screen:** the README architecture diagram, then a replay page with frames
and the grader's checks.

> "Every trial is a real job: refund this item, hold every stale order, find
> the largest unpaid order. Each is generated fresh, in easy and hard
> versions. A real Codex agent works on its own virtual desktop on Render.
> When it stops, the server grades the final state, including that nothing
> else changed. AgentSplit then sends the outcome to Flagsmith as events:
> success within a token and time budget, correctness, tokens, seconds and
> actions. Every trial has a replay of exactly what the agent saw."

### 1:15–1:45 · Experiment 1 result

**On screen:** Flagsmith → `scored` environment → Experiments → *Orders table
redesign*. Scroll through the Analysis table.

> "We ran 144 trials. This is Flagsmith's own result. Correctness held at
> one hundred percent in both arms. The modern table needed a quarter fewer
> actions, with a 99.9% chance to beat control. On the hardest scanning
> task, paging blew the budget 12 times out of 13. So the redesign is safe
> for agents."

### 1:45–2:20 · Experiment 2: WebMCP vs computer use

**On screen:** the `webmcp_tools` flag. Then a replay where the agent calls
`website.search_orders`. Then Flagsmith → `webmcp` → *WebMCP tools vs
computer use only*.

> "Then we asked a bigger question. What if the page also gives agents
> tools? With a second flag, `webmcp_tools`, the page registers WebMCP tools
> that can do exactly what the screen can do, nothing more. Same tasks, same
> agent, same budget. The result: tokens down 30%, actions down by half,
> success up to 92% from 79%, with a 97.7% chance to beat control.
> Correctness held."

### 2:20–2:35 · Ship it to agents only

**On screen:** click **End Experiment** on the WebMCP experiment and choose
`on`. Or, in the terminal:
`agentsplit end … --ship on --segment "AI agents"`. Then show the segment
override on the flag.

> "So we ship it, but only to the AI agents segment. Humans stay on the
> current page. It's a normal Flagsmith rollout."

### 2:35–2:50 · Reuse and close

**On screen:** the README Quick start, the Render Blueprint, then
`examples/grocery`.

> "Everything is open source and runs on Render: Flagsmith, the apps and the
> agents. Write tasks for your own app, add the target kit, and test your
> next redesign on agents before your customers' agents find the problems.
> That's AgentSplit."

---

## Checklist before recording

- Log in to Flagsmith and click **Refresh** on experiments #4 and #6 so the
  results are current.
- Replays are copied locally under `runs/` (gitignored). For 1:45–2:20, put
  the same task side by side (*hold-stale*, hard):
  - computer use only: `runs/webmcp/report/as261129093209-0019.html`
    (26 actions, 155k tokens, over budget)
  - with WebMCP tools: `runs/webmcp/report/as261129093209-0011.html`
    (8 actions, 74k tokens, 20 s)
  - The overview tables are in `runs/webmcp/report/index.html` and
    `runs/scored/report/index.html`.
- End only the WebMCP experiment on camera. End the orders-table one with
  `--ship modern` afterwards.
