# 5. The controller runs inside a Render Sandbox

Date: 2026-11-29 · Status: accepted · Amends [ADR 3](0003-render-sandbox-desktops.md)

## Context

ADR 3 kept the agent harness on the operator's machine and drove one Render
Sandbox per desktop with `render sandboxes exec`. Every action then paid a
network round trip (about 1 s, about 2 s for a screenshot), and a run
depended on a laptop staying awake. We wanted the whole experiment on Render.

## Decision

One Render Sandbox (8 CPU, 16 GB) is the controller. It runs `agentsplit run`,
the Codex CLI, and one Xvfb display plus Chromium per worker (`X11Desktop`,
`--desktop x11`). The same `desktopctl` drives each display; `AGENTSPLIT_DISPLAY`
selects it, and each display has its own profile directory, wiped at every
reset. The operator signs Codex in once with `codex login --device-auth`.
Egress is an allow-list (apps, Flagsmith, OpenAI/ChatGPT, package registries).

## Consequences

- Actions are local process calls. Pilot trials took 15–55 s instead of
  30–130 s, so far more trials fit in the same time.
- The ChatGPT sign-in lives in that sandbox. Stop the sandbox after a run.
- The browser shares the controller's allow-list, which is wider than a
  target-only desktop sandbox. `--desktop render-sandbox` is still available
  when a target-only network per desktop matters more than speed.
- Budgets must be measured on the same desktop kind as the scored run: the
  pilot and the scored run both use the controller.
