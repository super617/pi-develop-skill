# Engineering discipline extension

The engineering discipline extension adds a high-priority policy gate for file
placement and module boundaries. It exists to make an agent check existing
repository conventions before editing, create a convention document when none
exists, and justify every new file before creating it.

This is a policy guard against accidental shortcuts, not a sandbox or security
boundary. It does not guarantee model compliance, does not inspect file
contents for correctness, and does not block arbitrary writes performed inside
`bash` commands, scripts, or external tools.

## Hard gate rules

The gate covers `edit` and `write` calls. Other tools pass through.

| Condition | Decision |
|---|---|
| Gate disabled (environment or `/engineering-discipline off`) | Allow |
| `read` or a recognized read-only `bash` command accesses a convention file | Mark conventions read; allow |
| `edit`/`write` before any convention was read, and conventions exist | Block; list relative convention paths to read |
| `edit`/`write` before any convention was read, and none exist | Allow only a `write` to `AGENTS.md`, `README.md`, or `docs/conventions.md`; unlock after that write succeeds. Block everything else and ask for a convention document first |
| `edit`/`write` to an existing file after conventions were read | Allow without `placement_check` |
| `write` to a new file after conventions were read, without approval for that path | Block; require `placement_check` for the exact workspace-relative path |
| `write` to a new file with `placement_check` approval for that path | Allow |
| `edit`/`write` outside the workspace | Block |
| `placement_check` tool call | Allow; the tool validates its own parameters |

Convention paths are matched case-insensitively: `AGENTS.md`, `README.md`,
`CONTRIBUTING.md`, `docs/**/*.md`, `skills/README.md`, `skills/**/SKILL.md`,
`.pi/extensions/*`, and `.agents`/`.claude` skill documents. Discovery is
bounded to fixed candidate probes plus optional directory listing of `docs` and
`skills`; it does not recursively scan every directory.

Bash detection is heuristic. Read-only commands such as `cat`, `sed -n`,
`head`, `grep`, `rg`, and read-only `git` subcommands can mark a convention as
read when a path argument resolves to a convention inside the workspace.
Output redirection, `sed -i`, shell substitution, `rm`, and non-read commands
do not count.

## `placement_check`

Before creating a new file, call `placement_check` with four non-empty fields:

```json
{
  "path": "src/feature/helper.ts",
  "purpose": "implement the reusable helper",
  "owner": "src/feature module",
  "reason": "no existing file owns this helper; keeps feature boundaries decoupled"
}
```

- `path` must resolve to a file inside the current workspace; relative paths are
  preferred and shown in responses. Traversal outside the workspace and
  directory paths are rejected.
- `purpose`, `owner`, and `reason` must be non-empty; `owner` is the owning
  module or directory.
- Approval applies to the exact normalized relative path for the rest of the
  session. It is not a correctness proof of the declared ownership.
- Existing files do not need `placement_check`.

## Commands and switches

```text
/engineering-discipline [status|on|off]
```

- `status` shows whether the gate is enabled, whether the environment disabled
  it, whether conventions were read, and how many paths were approved.
- `off` disables the gate for the current session; `on` re-enables it unless
  the environment hard-disables it.
- `PI_ENGINEERING_DISCIPLINE=off` (or `0`) disables the gate and hard-blocks
  `/engineering-discipline on` for that process.

State is in memory for the session only: a new session or reload starts with
no convention read and no placement approvals. Responses use relative paths
and do not echo purpose/owner/reason text or environment values, so avoid
putting secrets in tool inputs or reasons.

## Install and tests

The extension ships in this Pi package. Install or update the package with Pi,
then start a new session or run `/reload`:

```sh
pi install git:github.com/super617/pi-develop-skill
```

Run the dedicated tests from the package checkout:

```sh
node --test tests/engineering-discipline.test.mjs
```
