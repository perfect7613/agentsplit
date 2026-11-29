#!/bin/sh
# desktopctl: the only interface between AgentSplit and a trial desktop.
#
# Runs inside the Render Sandbox. Several desktops can share one machine:
# AGENTSPLIT_DISPLAY picks the X display (default 41), and each display has
# its own Xvfb, Chromium process and profile. Every agent action and every reset goes
# through one of these subcommands, so the agent can do exactly what a person
# at the screen could do and nothing more.
#
#   desktopctl reset <url>          fresh Chromium profile, kiosk window on <url>
#   desktopctl shot                 PNG of the whole screen, base64 on stdout
#   desktopctl click <x> <y> [n]    left click (n=2 for double click)
#   desktopctl move <x> <y>         move the pointer (hover)
#   desktopctl type <text>          type literal text into the focused element
#   desktopctl key <keysym>         press one allow-listed key or chord
#   desktopctl scroll <x> <y> <up|down> <clicks>
#
# Chromium's DevTools port (9200 + display, loopback only) lets the runner list
# and call the WebMCP tools a page registers. The agent never gets the port:
# it only sees the tools the runner chooses to offer.
set -eu
N=${AGENTSPLIT_DISPLAY:-41}
case "$N" in ''|*[!0-9]*) echo "bad display" >&2; exit 2;; esac
export DISPLAY=:$N
W=1280
H=800
STATE=/tmp/agentsplit-$N

ensure_display() {
  if ! xdotool getdisplaygeometry >/dev/null 2>&1; then
    nohup Xvfb :$N -screen 0 ${W}x${H}x24 -nolisten tcp >/tmp/agentsplit-xvfb-$N.log 2>&1 </dev/null &
    i=0
    until xdotool getdisplaygeometry >/dev/null 2>&1; do
      i=$((i + 1)); [ "$i" -lt 100 ] || { echo "display did not start" >&2; exit 1; }
      sleep 0.1
    done
  fi
}

in_screen() { [ "$1" -ge 0 ] && [ "$1" -lt "$W" ] && [ "$2" -ge 0 ] && [ "$2" -lt "$H" ]; }
is_int() { case "$1" in ''|*[!0-9]*) return 1;; *) return 0;; esac; }

cmd=${1:-}; [ $# -gt 0 ] && shift
case "$cmd" in
  reset)
    url=$1
    ensure_display
    pkill -f "chromium.*$STATE/profile" 2>/dev/null || true
    sleep 0.3
    rm -rf "$STATE" && mkdir -p "$STATE"
    nohup chromium --user-data-dir="$STATE/profile" --no-first-run --no-default-browser-check \
      --disable-features=Translate,PasswordManagerOnboarding --disable-sync --password-store=basic \
      --no-sandbox --disable-dev-shm-usage --kiosk --window-position=0,0 --window-size=${W},${H} \
      --remote-debugging-address=127.0.0.1 --remote-debugging-port=$((9200 + N)) \
      --force-device-scale-factor=1 "$url" >"$STATE/chromium.log" 2>&1 </dev/null &
    i=0
    until xdotool search --onlyvisible --class chromium >/dev/null 2>&1; do
      i=$((i + 1)); [ "$i" -lt 200 ] || { echo "browser did not open" >&2; exit 1; }
      sleep 0.1
    done
    sleep 1.5
    echo ok
    ;;
  shot)
    import -window root -depth 8 png:- | base64 -w0
    ;;
  click)
    is_int "$1" && is_int "$2" && in_screen "$1" "$2" || { echo "coordinate outside screen" >&2; exit 2; }
    n=${3:-1}; [ "$n" = 1 ] || [ "$n" = 2 ] || { echo "bad click count" >&2; exit 2; }
    xdotool mousemove "$1" "$2" click --repeat "$n" --delay 80 1
    echo ok
    ;;
  move)
    is_int "$1" && is_int "$2" && in_screen "$1" "$2" || { echo "coordinate outside screen" >&2; exit 2; }
    xdotool mousemove "$1" "$2"
    echo ok
    ;;
  type)
    xdotool type --clearmodifiers --delay 12 -- "$1"
    echo ok
    ;;
  key)
    case "$1" in
      Return|Tab|shift+Tab|Escape|BackSpace|Delete|Up|Down|Left|Right|Home|End|Page_Up|Page_Down|space|ctrl+a|ctrl+f) ;;
      *) echo "key not allowed: $1" >&2; exit 2 ;;
    esac
    xdotool key --clearmodifiers "$1"
    echo ok
    ;;
  scroll)
    is_int "$1" && is_int "$2" && in_screen "$1" "$2" && is_int "$4" || { echo "bad scroll" >&2; exit 2; }
    case "$3" in up) b=4;; down) b=5;; *) echo "bad direction" >&2; exit 2;; esac
    [ "$4" -ge 1 ] && [ "$4" -le 15 ] || { echo "scroll clicks must be 1-15" >&2; exit 2; }
    xdotool mousemove "$1" "$2" click --repeat "$4" --delay 40 "$b"
    echo ok
    ;;
  *)
    echo "usage: desktopctl reset|shot|click|move|type|key|scroll" >&2
    exit 2
    ;;
esac
