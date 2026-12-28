#!/bin/sh
# Install the reliable-swarm-workflow Pi skill package and its companion plugin.
set -eu

SKILL_SOURCE="${PI_DEVELOP_SKILL_SOURCE:-git:github.com/super617/pi-develop-skill}"
TEAMS_SOURCE="${PI_AGENT_TEAMS_SOURCE:-npm:@tmustier/pi-agent-teams}"

find_pi() {
  if [ -n "${PI_BIN:-}" ]; then
    if [ -x "$PI_BIN" ]; then
      PI="$PI_BIN"
    elif command -v "$PI_BIN" >/dev/null 2>&1; then
      PI="$(command -v "$PI_BIN")"
    else
      echo "error: PI_BIN='$PI_BIN' is not executable and not in PATH." >&2
      exit 1
    fi
    return
  fi
  if command -v pi >/dev/null 2>&1; then
    PI="$(command -v pi)"
    return
  fi
  for candidate in \
    "${HOME:-}/.npm-global/bin/pi" \
    "${HOME:-}/.local/bin/pi" \
    "/opt/homebrew/bin/pi" \
    "/usr/local/bin/pi"; do
    if [ -x "$candidate" ]; then
      PI="$candidate"
      return
    fi
  done
  echo "error: 'pi' CLI was not found in PATH or common locations." >&2
  echo "Checked: \$HOME/.npm-global/bin/pi, \$HOME/.local/bin/pi, /opt/homebrew/bin/pi, /usr/local/bin/pi." >&2
  echo "Install Pi first (https://pi.dev), add it to PATH, or set PI_BIN=/path/to/pi." >&2
  exit 1
}

find_pi
PI_DIR="$(dirname "$PI")"
case ":$PATH:" in
  *":$PI_DIR:"*) ;;
  *) PATH="$PI_DIR:$PATH"; export PATH ;;
esac

echo "Using pi: $PI"
echo "Installing Pi skill package: $SKILL_SOURCE"
"$PI" install "$SKILL_SOURCE"

echo "Installing companion swarm plugin: $TEAMS_SOURCE"
"$PI" install "$TEAMS_SOURCE"

echo "Installed packages:"
"$PI" list
