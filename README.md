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
- Generic safety rules for optional external side effects.
- Compact examples and a final report template.

Routing: the skill is triggered when a task spans multiple files or modules,
needs parallel agents or delegation, requires review/acceptance before being
called done, investigates a regression or failed fix, or needs a verified
handoff report. Trivial one-line fixes should skip the full workflow.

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

Requirements: a working [Pi](https://pi.dev) installation (`pi` in `PATH`).

### One-click (fresh Pi environment)

```sh
curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh | sh
```

The script installs the skill package and the companion swarm plugin, then
prints `pi list`. It needs no `sudo`, prints no credentials, and is safe to
re-run. For testing, override the sources with environment variables:

```sh
PI_DEVELOP_SKILL_SOURCE=/path/to/pi-develop-skill \
PI_AGENT_TEAMS_SOURCE=/path/to/pi-agent-teams \
sh install.sh
```

### Manual equivalent

```sh
pi install git:github.com/super617/pi-develop-skill
pi install npm:@tmustier/pi-agent-teams
```

Then verify:

```sh
pi list
```

Both packages should be listed. `pi install` writes package declarations to
`~/.pi/agent/settings.json`; use `pi install --local <source>` for a project
scope if you prefer.

## Companion swarm plugin

The workflow works with any agent or multi-agent setup. For Pi, the optional
companion plugin [`@tmustier/pi-agent-teams`](https://github.com/tmustier/pi-agent-teams)
provides the runtime primitives used by the examples:

- shared task list with statuses and dependencies;
- teammate sessions, direct messages, broadcast, and graceful lifecycle control;
- the `teams` tool and `/swarm` command for agent-driven delegation;
- optional git worktrees and session branching for isolated teammates.

Tested with `@tmustier/pi-agent-teams` version 0.5.5.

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

Paste into a fresh Pi session (with the package installed, or ask the agent to
install it first):

> Install the Pi package at https://github.com/super617/pi-develop-skill
> and its documented swarm plugin, then verify both.

An agent following this instruction should:

1. Run `pi install git:github.com/super617/pi-develop-skill`.
2. Run `pi install npm:@tmustier/pi-agent-teams`.
3. Run `pi list` and confirm both packages appear.
4. Confirm the skill file is installed under the Pi agent directory (or use
   `pi list` to inspect the installed package entries).
5. In a Pi session, verify the plugin responds to `/team id` (and that the
   `teams` tool or `/swarm` is available).
6. If the plugin cannot be installed, report the failure and use the
   single-agent + independent reviewer fallback documented above.

## Visual guide

Open [docs/workflow.html](docs/workflow.html) in a browser for a standalone,
self-contained visual walkthrough of the workflow. It has no external assets.
It is also browsable on GitHub:
`https://github.com/super617/pi-develop-skill/blob/main/docs/workflow.html`.

## License

MIT — see [LICENSE](LICENSE).
