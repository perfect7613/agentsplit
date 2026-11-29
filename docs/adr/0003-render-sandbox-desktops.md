# 3. Agent desktops are Render Sandboxes; the agent harness stays on the controller

Date: 2026-11-29 · Status: accepted

## Context

A screenshot-driven agent needs a real display and browser. Running the
browser on a laptop is not reproducible; putting agent credentials (a ChatGPT
sign-in) on a shared remote machine is a needless risk.

## Decision

Each worker gets a Render Sandbox started from a filesystem snapshot with
Xvfb, Chromium, xdotool and ImageMagick. Egress is an HTTPS allow-list of the
target host only. The agent harness runs on the controller; its MCP server
forwards each validated action through the bridge to `desktopctl` in the
sandbox. Credentials never enter the sandbox.

## Consequences

- Screens are identical across arms and runs (1280×800, same fonts, same
  Chromium build).
- Each action costs one `render sandboxes exec` round trip (about 1 s for an
  action, about 2 s for a screenshot). That latency is the same for both
  variants, so it adds to both arms equally and is reported in seconds.
- Sandboxes have a hard lifetime and are stopped at the end of a batch.
