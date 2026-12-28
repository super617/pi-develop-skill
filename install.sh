#!/bin/sh
# Install the reliable-swarm-workflow Pi skill package and its companion plugin.
set -eu

SKILL_SOURCE="${PI_DEVELOP_SKILL_SOURCE:-git:github.com/super617/pi-develop-skill}"
TEAMS_SOURCE="${PI_AGENT_TEAMS_SOURCE:-npm:@tmustier/pi-agent-teams}"

if ! command -v pi >/dev/null 2>&1; then
  echo "error: 'pi' CLI was not found in PATH." >&2
  echo "Install Pi first (https://pi.dev), then rerun this script." >&2
  exit 1
fi

echo "Installing Pi skill package: $SKILL_SOURCE"
pi install "$SKILL_SOURCE"

echo "Installing companion swarm plugin: $TEAMS_SOURCE"
pi install "$TEAMS_SOURCE"

echo "Installed packages:"
pi list
