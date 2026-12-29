#!/bin/sh
# Install the reliable-swarm-workflow skill package and its standalone teams package.
set -eu

SKILL_SOURCE="${PI_DEVELOP_SKILL_SOURCE:-git:github.com/super617/pi-develop-skill}"
TEAMS_SOURCE="${PI_AGENT_TEAMS_SOURCE:-npm:@tmustier/pi-agent-teams@0.5.5}"

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

find_pi() {
  if [ -n "${PI_BIN:-}" ]; then
    if [ -x "$PI_BIN" ]; then
      PI="$PI_BIN"
    elif command -v "$PI_BIN" >/dev/null 2>&1; then
      PI="$(command -v "$PI_BIN")"
    else
      fail "PI_BIN='$PI_BIN' is not executable and not in PATH."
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
  printf 'error: pi CLI was not found in PATH or common locations.\n' >&2
  printf 'Checked: $HOME/.npm-global/bin/pi, $HOME/.local/bin/pi, /opt/homebrew/bin/pi, /usr/local/bin/pi.\n' >&2
  printf 'Install Pi first (https://pi.dev), add it to PATH, or set PI_BIN=/path/to/pi.\n' >&2
  exit 1
}

find_pi
PI_DIR="$(dirname "$PI")"
case ":$PATH:" in
  *":$PI_DIR:"*) ;;
  *) PATH="$PI_DIR:$PATH"; export PATH ;;
esac

run_install() {
  label="$1"
  source="$2"
  printf 'Installing %s: %s\n' "$label" "$source"
  install_status=0
  "$PI" install "$source" || install_status=$?
  if [ "$install_status" -ne 0 ]; then
    printf 'error: pi install failed for %s (exit status %s).\n' "$source" "$install_status" >&2
    exit "$install_status"
  fi
}

query_list() {
  list_status=0
  LIST_OUTPUT="$("$PI" list)" || list_status=$?
  if [ "$list_status" -ne 0 ]; then
    printf 'error: pi list failed (exit status %s).\n' "$list_status" >&2
    exit "$list_status"
  fi
}

run_list() {
  list_status=0
  "$PI" list || list_status=$?
  if [ "$list_status" -ne 0 ]; then
    printf 'error: pi list failed (exit status %s).\n' "$list_status" >&2
    exit "$list_status"
  fi
}

package_in_list() {
  list_text="$1"
  mode="exact"
  npm_prefix=""
  canon=""
  case "$TEAMS_SOURCE" in
    npm:*)
      mode="npm"
      spec="${TEAMS_SOURCE#npm:}"
      case "$spec" in
        @*)
          rest="${spec#@}"
          scope="${rest%%/*}"
          if [ "$rest" = "$scope" ]; then
            pkg_name="@$scope"
          else
            remainder="${rest#*/}"
            leaf="${remainder%%@*}"
            pkg_name="@$scope/$leaf"
          fi
          ;;
        *)
          pkg_name="${spec%%@*}"
          ;;
      esac
      npm_prefix="npm:$pkg_name"
      ;;
    /*|./*|../*|"~"*)
      mode="local"
      case "$TEAMS_SOURCE" in
        "~"*)
          expanded="${HOME}${TEAMS_SOURCE#\~}"
          ;;
        *)
          expanded="$TEAMS_SOURCE"
          ;;
      esac
      case "$expanded" in
        /*) ;;
        *) expanded="$PWD/$expanded" ;;
      esac
      if [ -d "$expanded" ]; then
        canon="$(cd "$expanded" && pwd -P)"
      fi
      ;;
  esac

  printf '%s\n' "$list_text" | awk \
    -v mode="$mode" \
    -v npm_prefix="$npm_prefix" \
    -v exact="$TEAMS_SOURCE" \
    -v canon="$canon" '
      function trim(s) {
        sub(/^[ \t\r]+/, "", s)
        sub(/[ \t\r]+$/, "", s)
        return s
      }
      {
        line = $0
        gsub(/\033\[[0-9;]*m/, "", line)
        line = trim(line)
        sub(/ \(filtered\)$/, "", line)
        if (line == "") next
        if (line == exact) found = 1
        if (mode == "npm" && npm_prefix != "") {
          if (line == npm_prefix) found = 1
          else if (index(line, npm_prefix "@") == 1) found = 1
        }
        if (mode == "local" && canon != "" && line == canon) found = 1
      }
      END { exit found ? 0 : 1 }
    '
}

printf 'Using pi: %s\n' "$PI"
run_install "Pi skill package" "$SKILL_SOURCE"

query_list
if package_in_list "$LIST_OUTPUT"; then
  printf 'Pi agent teams package is already present in pi list; skipping install.\n'
else
  run_install "Pi agent teams package" "$TEAMS_SOURCE"
fi

printf 'Installed packages:\n'
run_list
