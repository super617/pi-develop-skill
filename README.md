# pi-develop-skill

A standalone [Pi](https://pi.dev) package containing the generic
`reliable-swarm-workflow` skill, its visual guide, and a one-command installer.
It covers multi-agent (swarm) collaboration and verification: splitting work
into disjoint units, writing contracts, delegating to workers, independent
review, mandatory acceptance gates, failed-fix rework loops, and honest
verified/unverified handoff reports.

The skill is domain-agnostic. It does not depend on any specific repository,
device, account, or external service.

## What it covers

- When a swarm is worth the overhead and when to work alone.
- Task splitting and disjoint file/resource ownership.
- Contracts, delegation packets, and lead responsibilities.
- Independent review, evidence exchange, and consensus.
- Mandatory acceptance gates, rework loops, and stale-task handling.
- Provider-agnostic model capability/cost routing: cost-tier assignment per role,
  cheap-worker vs strong-reviewer tradeoffs, escalation triggers, and budget
  caps.
- Generic safety rules for optional external side effects.
- Compact examples and a final report template.

Routing: the skill is triggered when a task spans multiple files or modules,
needs parallel agents or delegation, requires review/acceptance before being
called done, investigates a regression or failed fix, needs model/cost
assignment or a choice between a cheap worker and a strong reviewer, or needs a
verified handoff report. Trivial one-line fixes should skip the full workflow.

## Repository structure

```text
.
├── package.json                              # Pi package manifest
├── install.sh                                # one-click installer
├── skills/reliable-swarm-workflow/SKILL.md   # the skill (English)
├── docs/workflow.html                        # standalone visual guide
├── README.md
├── LICENSE
└── .gitignore
```

## Install

Requirements:

- A working [Pi](https://pi.dev) installation.
- `pi` must be runnable from your shell. Verify with `command -v pi` and
  `pi --version`.

If `pi` is not found, check common install locations such as
`$HOME/.npm-global/bin/pi` and `$HOME/.local/bin/pi`, then add that directory to
`PATH` (generic example using `$HOME`):

```sh
export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"
```

On macOS with Homebrew, `/opt/homebrew/bin` and `/usr/local/bin` are also common
locations. After updating `PATH`, re-check `command -v pi` and `pi --version`.

### Recommended: one-command install (network-robust)

This is the primary install path: it uses git and npm directly and does not
require fetching a script from `raw.githubusercontent.com`.

```sh
pi install git:github.com/super617/pi-develop-skill && pi install npm:@tmustier/pi-agent-teams && pi list
```

Both packages should appear in the `pi list` output. `pi install` writes package
declarations to `~/.pi/agent/settings.json`; use `pi install --local <source>`
for a project scope if you prefer.

### Convenience: install script

[`install.sh`](install.sh) runs the same two installs and prints `pi list`. It
needs no `sudo`, prints no credentials, and is safe to re-run. Some networks
block `raw.githubusercontent.com` (for example, via a DNS sinkhole), and a
`curl ... | sh` pipeline can hide fetch failures behind a zero shell exit code.
Download the script first, then run it:

```sh
curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
```

If the download fails or `raw.githubusercontent.com` is unreachable, use the
recommended `pi install ... && pi install ...` command above instead.

The script locates `pi` in `PATH` or common locations
(`$HOME/.npm-global/bin/pi`, `$HOME/.local/bin/pi`, `/opt/homebrew/bin/pi`,
`/usr/local/bin/pi`). Set `PI_BIN=/path/to/pi` to override. For testing, override
the package sources with environment variables:

```sh
PI_DEVELOP_SKILL_SOURCE=/path/to/pi-develop-skill \
PI_AGENT_TEAMS_SOURCE=/path/to/pi-agent-teams \
sh install.sh
```

## Companion swarm plugin

The workflow works with any agent or multi-agent setup. For Pi, the optional
companion plugin [`@tmustier/pi-agent-teams`](https://github.com/tmustier/pi-agent-teams)
provides the runtime primitives used by the examples:

- shared task list with statuses and dependencies;
- teammate sessions, direct messages, broadcast, and graceful lifecycle control;
- the `teams` tool and `/swarm` command for agent-driven delegation;
- optional git worktrees and session branching for isolated teammates.

Tested on Linux and macOS (macOS arm64 with Pi 0.73.1 and plugin 0.5.6 from
npm; earlier documentation referenced plugin 0.5.5).

Verify the plugin inside a Pi session:

- `/team id` prints the current team info, confirming the plugin is loaded;
- `/swarm` (optionally `/swarm <task>`) starts a coordinated team;
- an agent can call the `teams` tool to delegate and manage tasks.

The plugin is optional. If it is unavailable or cannot be installed, keep the
skill and use a single agent plus an independent reviewer/verifier instead;
state that limitation in the handoff report.

## Using the skill

Ask Pi to use the skill, or describe a multi-file/task-splitting/review/verified
handoff need and let routing pick it up. Example prompts:

```text
Use reliable-swarm-workflow to plan and split this multi-file refactor, then
delegate to workers with disjoint ownership and verify before accepting.
```

```text
Follow reliable-swarm-workflow for this regression: freeze a baseline, isolate
one variable at a time, review independently, and report verified vs unverified.
```

## Agent instruction example

Paste into a fresh Pi session (with `pi` runnable; if it is missing, check the
PATH locations above first):

> Install the Pi package from https://github.com/super617/pi-develop-skill and
> its documented swarm plugin, then verify both.

An agent following this instruction should:

1. Run the one-command install:

   ```sh
   pi install git:github.com/super617/pi-develop-skill && pi install npm:@tmustier/pi-agent-teams && pi list
   ```

2. Confirm both packages appear in the `pi list` output and that the skill
   file is installed under the Pi agent directory.
3. In a Pi session, verify the plugin is loaded: `/team id` prints the current
   team info, an agent can call the `teams` tool, and `/swarm` is available.
4. If the plugin cannot be installed or is unavailable, state that limitation
   and use the single-agent + independent reviewer fallback documented above.

If `pi` is not on `PATH`, add the common location first (for example
`export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"`) and verify with
`command -v pi` and `pi --version`.

## Visual guide

Open [docs/workflow.html](docs/workflow.html) in a browser for a standalone,
self-contained visual walkthrough of the workflow. It has no external assets.
It is also browsable on GitHub:
`https://github.com/super617/pi-develop-skill/blob/main/docs/workflow.html`.

## License

MIT — see [LICENSE](LICENSE).
