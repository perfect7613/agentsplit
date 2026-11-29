#!/bin/sh
# Installs the AgentSplit trial desktop into a Render Sandbox (Debian base image).
# Xvfb gives a real X11 screen; Chromium shows the app under test; xdotool and
# ImageMagick perform the agent's clicks and screenshots.
set -eu
export DEBIAN_FRONTEND=noninteractive
SUDO=""; [ "$(id -u)" = 0 ] || SUDO="sudo"
$SUDO apt-get update -qq
$SUDO apt-get install -y -qq --no-install-recommends \
  xvfb xdotool imagemagick chromium fonts-dejavu-core fonts-noto-core ca-certificates >/dev/null
chromium --version
