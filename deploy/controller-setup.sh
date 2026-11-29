#!/bin/sh
# Turn a Render Sandbox (started from the agentsplit-desktop snapshot) into an
# AgentSplit controller: Codex CLI, this repo and its dependencies.
#
#   render sandboxes copy deploy/controller-setup.sh <sbx>:/root/setup.sh
#   render sandboxes exec <sbx> -- sh /root/setup.sh [repo-url]
set -eu
REPO=${1:-https://github.com/perfect7613/agentsplit.git}
CODEX_VERSION=${CODEX_VERSION:-0.169.0}
node -v
npm i -g "@openai/codex@$CODEX_VERSION" >/tmp/codex-install.log 2>&1
codex --version
if [ -d /root/agentsplit/.git ]; then git -C /root/agentsplit pull -q; else git clone -q "$REPO" /root/agentsplit; fi
cd /root/agentsplit && npm ci --omit=dev >/tmp/npm.log 2>&1
# Two desktops side by side prove the X11 path works.
AGENTSPLIT_DISPLAY=41 sh packages/desktop/desktopctl.sh reset about:blank >/dev/null
AGENTSPLIT_DISPLAY=42 sh packages/desktop/desktopctl.sh reset about:blank >/dev/null
echo "controller ready. Next: codex login --device-auth"
