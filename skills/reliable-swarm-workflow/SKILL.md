---
name: reliable-swarm-workflow
description: >-
  Domain-agnostic workflow for reliable multi-agent (swarm) collaboration and
  acceptance verification: splitting multi-step work, writing contracts,
  delegating with disjoint ownership, independent review and consensus,
  acceptance gates required by workflow policy, failed-fix rework loops, model/cost assignment
  across roles, and handling stalled or stale tasks. Use when a task spans
  multiple files or modules, needs parallel agents or delegation, requires
  review/acceptance before claiming success, investigates a regression or failed
  fix, asks which model or capability tier to use for implementation or review,
  compares a cheap worker with a strong reviewer, or needs a verified handoff
  report. Not for trivial one-line answers or a single obvious typo fix where
  swarm overhead buys nothing.
---

# reliable-swarm-workflow

A reusable, domain-agnostic process for delivering engineering work with
multiple agents (a "swarm") and proving the result before calling it done. It
applies to software changes, configuration, investigations, documentation and
shared test rigs alike.

This skill deliberately does **not** cover tool-specific setup, a particular
repository's build commands, or any external account or device. Substitute the
project's own real commands wherever a command is shown.

## When to use / when not to use

Use it when at least one of these holds:

- The task spans multiple files, modules, services or artifacts.
- Parallel workers or an independent reviewer would reduce risk or time.
- A change must pass review and reproducible verification before acceptance.
- The work is an investigation: a regression, a failed fix, or unexplained
  behavior needing evidence and controlled A/B comparison.
- You need a handoff report that clearly separates verified from unverified.

Skip the full swarm for trivial work: a single clear answer, a one-line
question, or an obvious typo fix. Do the minimal check and answer. When unsure,
ask "would an independent reviewer change the outcome?" If no, skip.

## Companion swarm plugin (optional)

The workflow works with any agent or multi-agent tool. For Pi, the optional
companion plugin `@tmustier/pi-agent-teams` adds teammate sessions, a shared
task list, messaging, and `/swarm`. It was tested with version 0.5.5.

The workflow skill package and the companion plugin are separate Pi packages.
The repository's `install.sh` (downloaded and run as shown in the README)
installs both separately and keeps an existing standalone plugin install without
duplicating it; that installer is pre-release and has not been smoke-tested on
macOS. A direct `pi install git:github.com/super617/pi-develop-skill` installs
only this workflow package; also install the plugin separately:

```sh
pi install npm:@tmustier/pi-agent-teams
# then in a Pi session:
/team id        # confirms the plugin is loaded
/swarm <task>   # let the agent spawn and coordinate a team
```

Agents also get the `teams` tool for spawning teammates, assigning tasks,
messaging, and lifecycle control. If the plugin is unavailable, use the same
workflow with a single agent plus an independent reviewer/verifier, and state
that limitation in the handoff report.

This package also bundles an always-on Pi extension,
`extensions/swarm-workflow.ts`, so the core workflow rules are injected into the
system prompt without relying on skill auto-triggering. It is a tool-call gate
and reminder, not a filesystem sandbox: only the tool calls it intercepts (such
as `edit`/`write`/`bash`/`codemode`) can be gated, while other tools, scripts
and external writes are not covered. In `strict` mode (the default) it blocks
the lead's `edit`/`write` calls throughout the task, not just before delegation,
and in interactive teams mode allows at most `preDelegateBudget` (default 3,
env `PI_SWARM_PRE_DELEGATE_BUDGET`, file `preDelegateBudget`) substantive
calls (`bash`/`codemode`/`ctx_execute`/`ctx_batch`) before the first successful
`delegate`/`task_assign` via `teams`, then blocks further substantive calls so
the lead delegates or explains to the user; set the budget to `0` for the old
immediate pre-delegation block.
In strict teams mode the lead must first call `swarm_plan` with a severity triage
(`trivial`/`small`/`medium`/`large`), triage rationale, restated task summary,
goal, steps and acceptance checks; the recorded plan is informational. Routine
in-scope investigation, reversible edits, tests, plan/progress updates,
delegation and in-scope replans proceed without any user approval turn. Human,
queued and extension/synthetic messages are never parsed to infer authorization;
synthetic or queued messages do not reset recorded plan/delegation/review state,
and `/swarm-approve` only explains the policy without granting authorization.
The narrow prompt policy asks the user only when not already explicitly
authorized for commit/push/PR, unrecoverable board risk or physical
intervention, or clearly new scope; honor authorization already stated in the
request and state assumptions conservatively. No regex or command classifier
gates commit/push, `sudo`, remote commands or device commands: the extension is
a workflow guard/reminder, not a sandbox, security boundary, or proof of user
intent; model compliance is not guaranteed.
Use the observational `swarm_progress` tool (`verified`/`unverified` string
arrays, `nextStep`, optional `summary`/`taskId`; extra properties rejected) for
same-scope execution updates instead of re-planning. It is concurrency-safe,
never modifies plans, authorization, delegation, reviews, progress counters or
gates, and never approves or unlocks anything. Plan changes are reported
informationally (`planChanged`) and never create a blanket approval wait.
Strict teams mode also requires spawning workers with `planRequired:true`,
delegating only to explicit registered assignees (no auto-spawn via `delegate`),
and reviewing each worker's `plan_approval_request` with `plan_approve` or
`plan_reject` until consensus; workers stay read-only until approved, use
`team_message` for clarification, and task packets must list allowed scope plus
any out-of-plan/consequential side-effect action needing lead approval.
`swarm_plan` also accepts optional `stopCondition`, `expensiveOps` (string or
string array, e.g. `build: max 1`, `flash: max 1`) and `preBuildChecks` (string
or string array) fields, shown in the plan preview/details; they stay optional
for backward compatibility. In strict mode `staleWorkerGuard` (default `true`;
env `PI_SWARM_STALE_WORKER_GUARD`, JSON key `staleWorkerGuard`) blocks teams
`delegate`/`task_assign`/`member_spawn` when the session team has online
workers with no `in_progress` task that the call does not target, naming them
and asking for `member_shutdown`/`member_kill`/`team_done` first; targeting the
idle worker is allowed, workers with an `in_progress` task are allowed, and
warn mode only notifies. The
companion plugin enforces only the initial per-worker plan mode: later
out-of-plan/consequential actions rely on task instructions,
`team_message`/lead review and `swarm_review`, not a hard per-action sandbox,
because the worker does not load this extension.
After a successful delegation `bash` is allowed for verification while
`edit`/`write` stay blocked; `team_done` is blocked until `swarm_review` records
worker, result summary, raw evidence, judgment (`accept`/`rework`/`escalate`) and
rationale, and only `accept` satisfies the gate. Solo mode also requires the
triage fields; no mode waits for a user preview turn. `bash` can still write
files and external writes are not covered, so workflow rules remain policy. It
emits an advisory reminder if edits are not followed by a successful `bash`
check, a review reminder before settling if a delegation has no accepted review,
and resets transient reminders/counters on non-empty interactive/rpc turns while
preserving recorded plan/delegation/review state. The lead coordinates rather than implements: it may run lightweight read-only
checks within budget and must summarize progress at milestones (verified facts /
unverified / next step) instead of silently chaining many tool calls. After a
configurable number of non-`teams` tool calls (default 10), it queues an
advisory re-anchor reminder to re-evaluate remaining work, update the
plan/task list, and delegate the next step instead of editing as lead. It also
counts substantive calls per user turn (resetting on a new user turn and after
successful delegation): at `progressInterval` (default 10, env
`PI_SWARM_PROGRESS_INTERVAL`) it injects a concise progress-summary reminder,
allows `progressGrace` (default 3, env `PI_SWARM_PROGRESS_GRACE`) more calls,
then hard-blocks the next substantive call and latches the progress gate for
the rest of the assistant parallel batch in interactive strict mode; the latch
clears only when an assistant message with progress text is emitted, on
delegation, or on a human turn, resetting the counter so the next milestone
re-arms without another user turn. Set `progressInterval=0` to disable this
gate, and solo/Multica and warn modes only remind, never hard-block. Before
settling, it reads the current team state and reminds the lead when teammates
are online or tasks are in progress to close the team with `teams` action
`team_done` (use `all:true` only to force past in-progress tasks); pending-only
stale tasks with all workers offline do not force a teardown turn. Modes are `strict`, `warn`, or `off` via
`/swarm-gate <mode>`, environment (`PI_SWARM_GATE_MODE`,
`PI_SWARM_DEFAULT_MODEL`), or `<agentDir>/swarm-workflow.json`; the re-anchor
interval is configured with `PI_SWARM_REANCHOR_INTERVAL` or `reanchorInterval`.
Consensus, testing, plan/review, and acceptance gates remain lead-checked
workflow instructions, not mechanical enforcement or a semantic guarantee that
plans, reviews or evidence are accurate or complete.

## Workflow overview

```
assess & split -> contract -> static-analysis consensus -> delegate -> execute
      -> separate functional test (+ stress when suitable) -> independent review
      -> accept or rework -> report & handoff
                 ^                 |
                 +---- rework <----+  (failed fix loop)
```

Scale the team to risk:

| Risk / size | Shape |
|---|---|
| small, single file | 1 worker + 1 separate tester (the lead may review) |
| multi-file feature | lead + 2-4 workers on disjoint units + separate tester + reviewer |
| high-risk / shared target | lead + single owner per shared resource + separate tester + independent verifier |

The lead owns the contract, reviews diffs, reruns key checks and reports. The
lead does not silently implement worker-owned changes.

Every round uses a **separate functional tester** (fresh context, not the
implementer) that edits no code and reports only measured results; stress
testing is added only when suitable for the task, otherwise it is reported as
not tested. Lead and implementer resolve disagreements via static analysis
(source/diff/type checks, no speculation) to consensus; unresolved items stay
OPEN/BLOCKED, regressions block acceptance, and failed changes revert cleanly.

## Task split and ownership

Divide the work into units that are independently verifiable and have clearly
disjoint write ownership.

1. **List the units** with one-line deliverables and the check each one must
   pass.
2. **Assign ownership by file or resource, never by topic.** Two workers must
   never be allowed to write the same file or shared resource at once.
3. **Choose an isolation mode** per unit: separate git worktree/branch, a
   copy of the tree, or a shared workspace with strict disjoint files. State
   which mode applies so nobody collides.
4. **Mark read-only roles.** Analysts who only read code/logs must be told
   explicitly "read-only, do not modify any file".
5. **Order dependencies.** If unit B consumes unit A's output, run A first or
   freeze the interface both agree on before starting.
6. **Single-writer rule for shared resources.** A physical device, shared test
   rig, control channel, build cache or shared dataset has exactly one owner at
   a time. Everyone else gets "read-only, no access".
7. **Stale-task hygiene and teardown.** Before a new round, close obsolete
   pending or in-progress tasks and confirm the worker picked up the *new*
   task, not an older queued one. If in doubt, stop and respawn. When the task
   is finished, verify tasks with `member_status`, complete remaining tasks as
   appropriate, and close the team with `teams` action `team_done` (use
   `all:true` only to force past in-progress tasks). Never leave teammates
   online. Use `/team cleanup` only when removing the team directory or
   worktrees; it is not a substitute for `team_done`.

## Contract and lead responsibilities

Before delegating, write a short plan capturing:

- **Goal** and **explicit non-goals** (e.g. "read-only, no commit").
- **Interfaces**: shared names, formats, function signatures, file locations.
- **File ownership** per worker, and files/actions forbidden to each.
- **Acceptance criteria**: exact commands, expected outputs and thresholds.
- **Stop conditions** and risk/rollback plan; declare when to stop as
  `stopCondition`.
- **Budget** per worker (tool-call cap or time box); for expensive or
  side-effecting operations declare `expensiveOps` (e.g. `build: max 1`,
  `flash: max 1`) and the offline checks in `preBuildChecks`.
- **Final report format** expected from each worker.
- **Consensus and verification plan**: static-analysis consensus before
  changes; separate fresh-context functional tester reporting only measured
  results, with stress testing only when suitable (otherwise "not tested"); and
  the regression baseline.

The lead:

- investigates enough to write a correct contract before splitting;
- writes the contract itself so workers cannot diverge;
- resolves disagreements with the implementing sub-agent via static analysis
  until consensus before implementation, marking unresolved items OPEN/BLOCKED;
- uses a separate fresh-context tester for functional tests (stress only when
  suitable; otherwise "not tested"), accepts only measured results, protects
  existing behavior with regression checks, and commits only after consensus
  and all gates pass (when authorized);
- reviews every diff and reruns the key verification commands personally;
- records any change to the plan when it happens, rather than quietly drifting;
- never claims a result it did not observe or rerun.

## Delegation packet

Every delegated task text contains, in order:

1. **Goal and non-goals** (one short paragraph).
2. **Owned files** and **forbidden files/actions**.
3. **Read-first references**: exact files, logs, specifications or commands to
   read so the worker does not rediscover context.
4. **Environment / model / tool** assumptions if relevant; include the
   recorded default or user-specified model/tier (do not re-ask if a standing
   default is already recorded).
5. **Deliverables**: exact file locations or artifacts.
6. **Verification commands** with expected results and pass thresholds, and the
   exact stop condition if a check fails.
7. **Budget and stop rule**: max tool calls; when reached, stop investigating
   and report what is already known.
8. **Final message limit**: e.g. "under 200 words with file locations and a
   verified/unverified split".

After spawning:

- confirm the task is assigned and actually active;
- watch progress, not just the initial acknowledgement;
- nudge a worker that goes idle without completing;
- verify the delivered files exist before trusting the text summary.

## Execution and reliability rules

Workers and leads follow the same discipline:

- **Investigate before changing.** Read the relevant source, logs or docs first.
- **Reproduce a baseline.** Record the failing or current behavior before
  editing, and freeze inputs/artifacts/versions so comparisons are valid.
- **Evidence before claims.** A statement is only "verified" when a command you
  or the reviewer can rerun shows it. Mark everything else "unverified".
- **One variable at a time.** When diagnosing, change a single factor and keep
  all else fixed.
- **Small reversible steps.** Prefer a copy, git branch, stash or patch you can
  revert; know how to undo each step before taking it.
- **Surgical edits.** Use targeted edits with unique context. Never rewrite
  files with bulk scripts; they silently delete neighboring logic.
- **Preserve existing behavior.** Keep unrelated behavior, comments and bug
  fixes intact; check the full diff, not just your added lines.
- **Stop on the first new failure or contamination.** Do not continue a long
  run or a build further after a new unexpected error. Save the evidence.
- **No hiding failures.** Never omit a failed command, a warning, or a step you
  did not run. No silencing output with broad filters.
- **Bounded reads.** Inspect large logs in chunks rather than repeatedly reading
  them whole; cap loops and allocations.
- **No secrets in output.** Keep credentials, account identifiers and private
  locations out of code, logs and reports.

## Independent review and consensus

Review is a two-way evidence exchange, not a rubber stamp.

- The reviewer reads the **raw diff, source and evidence**, not only the
  worker's summary. If only a summary is available, do not accept.
- The reviewer raises concrete, testable claims: `file:line`, observed
  behavior, log excerpt, and a hypothesis.
- The author responds independently first: agree or refute each point with
  evidence, state uncertainty, and may challenge the reviewer.
- Re-check and align. If both sides still disagree, run the smallest decisive
  check rather than settling by rank.
- **Static-analysis consensus before implementation.** Lead and implementer
  resolve disagreements with source/diff/type checks (no speculation) before
  code changes; unresolved items are OPEN/BLOCKED, not PASS or "fixed". Record
  issue, both sides' evidence, agreed action and what remains unverified.
- **Separate functional tester (stress when suitable).** A fresh-context
  sub-agent (not the implementer) runs objective functional tests and, when
  suitable, stress tests; it edits no code and reports only measured
  results/evidence (commands, raw outputs, pass/fail, limits). If stress testing
  is unsuitable or omitted, report "not tested" and never invent results.
- An independent verifier reruns tests/checks from a documented command and
  inspects actual artifacts (e.g. checksums via `sha256sum`, mtimes, contents).
- Distinguish three states for every item: **verified**, **tested with a stated
  caveat**, and **unverified**.

Treat invalid review as a failure: a review that only says "looks good",
ignores the diff, accepts an unrun test, or dismisses a claim without evidence
must be rejected and redone.

## Acceptance gates (workflow policy)

These gates are required by workflow policy but are instructions, not automatic
checks or mechanical proof; the lead must verify them. Run them in order, and do
not skip because a worker said "passed":

1. **State / ownership check**: `git status --short`; list every modified and
   untracked file; confirm disjoint ownership and no unintended edits.
2. **Full diff review**: read every changed source/script/config file, not
   only the summary; check for regressions, leftover debug code, unverified
   assumptions and preserved prior fixes.
3. **Independent build / test / lint**: rerun from the documented command,
   yourself, and record warnings and errors; gate on the project's real
   warning/error policy. Run appropriate syntax checks for scripts/configs.
4. **Evidence audit**: recompute key metrics and verify artifact identity
   (checksums, timestamps, sizes) against the raw data, not the worker's prose.
5. **Functional, regression, and stress-when-suitable checks**: a separate
   fresh-context tester runs objective functional tests and, when suitable,
   stress tests, and reports measured results/evidence; otherwise stress testing
   is recorded as not tested; rerun existing/regression tests and previously
   working cases; any regression blocks acceptance and reverts cleanly.
6. **Failure / rollback check**: confirm failure modes surface clearly and the
   change can be reverted cleanly.
7. **Review consensus**: every material review point closed or explicitly
   OPEN/BLOCKED.
8. **Only then accept**, after consensus and all gates pass; the lead commits
   only if the user authorized it or it was part of the stated task, and
   reports verified vs unverified plus models used.

If any gate fails, send exact failing evidence (`file:line`, command, expected
result) back to the owner and rerun the gates after the fix.

## Failed-fix and disagreement loop

When a change has no expected effect, makes things worse, or fails acceptance:

1. **Stop stacking edits.** Do not add another speculative change on top.
2. **Return raw before/after evidence** and the exact test conditions to the
   author.
3. **Author diagnoses** with evidence and proposes: keep, refine, revert, or
   run one decisive check. Both sides resolve disagreements with static
   analysis and agree before editing again; unresolved items stay OPEN/BLOCKED.
4. **Two failed rounds in the same direction** means the hypothesis or the
   measurement is wrong: change the hypothesis or the measurement. Do not
   iterate blindly in code.
5. **Revert cleanly or mark experimental.** Record the failed attempt (what was
   tried, the measured result, why rejected).
6. **Reopen closed items** whenever new data contradicts a previous conclusion.

The lead does not silently revert, patch around, or declare "fixed" without a
re-run. After any fix, the separate fresh-context tester re-runs functional
tests and, when suitable, stress tests (otherwise records not tested);
regression failures block acceptance and revert cleanly.

## Swarm topology and communication

- Typical roles: **lead** (plan, review, verify), **workers** (one unit each),
  **reviewer/verifier** (independent), optional **read-only analysts**.
- Track every task with an id and state (pending, active, done, cancelled).
- Communications should be short and evidence-first; use direct messages for
  normal discussion and interrupt/steer only for a stalled or wrong-direction
  worker.
- **Stalled worker**: check its status and recent activity. If it is waiting on
  a long command, keep waiting. If no activity for several minutes, nudge it to
  report and finish; if still stuck, stop and respawn with a tighter task.
  Preserve any partial artifacts, which are still evidence.
- **No overlapping writes** and no "helper" edits outside ownership.
- Match language to the user, but keep code, comments and committed documents
  in the repository's required language (here: English).

## Model capability/cost routing

Provider- and vendor-agnostic. Substitute concrete models, prices and budgets
from your orchestration environment; do not hardcode vendor names or prices.

**Model preference rule: ask once, record the default, then reuse it.**
The user may set a standing default model (for this environment:
`local/deepseek-v4.1-flash-1214`). Once recorded, use it for subsequent task
assignments, reviewers, respawns, and escalations without re-asking every
time. Ask about the model only when no default has been recorded yet, when the
user explicitly names a different model for a task, or when the default model
is unavailable. Record the actual model in the delegation packet and report;
do not silently swap it.

Pick a tier from task risk x uncertainty x blast radius weighed against cost.
Match model strength to the job, not to habit.

| Task class | Tier | Typical role | Verification requirement |
|---|---|---|---|
| Trivial docs, single-line, mechanical bounded edits/tests | Low-cost fast worker | Bulk execution | Deterministic checks or lead spot check |
| Bounded implementation, refactor, tests, focused investigation | Mid-tier worker | Implementation worker | Targeted tests + independent review |
| Contract/architecture design, ambiguous root-cause, security/concurrency, failed-fix diagnosis, conflict adjudication, high-risk acceptance | Strongest reasoning model | Lead / reviewer / verifier | Fresh-context independent review + reproducible checks |
| Bulk read-only recon, log extraction, summarization | Low-cost fast worker | Analyst (read-only) | Raw evidence verified by lead/verifier |

A strong design may be executed by cheaper workers once subtasks are
well-specified and independently checked.

Principles:

- **Cheapest never owns final acceptance for high-risk work.** Acceptance
  gates stay with a reviewer whose capability is at least the risk level; a
  cheap model cannot waive them. Irreversible or high-blast-radius decisions
  need the strongest model or a human.
- **Authorship separation and reviewer independence.** The reviewer uses a
  fresh context and, when feasible, a different model/family from the worker
  to reduce shared blind spots. Same-model review is acceptable only with a
  fresh context plus deterministic tests, never as the sole gate for high-risk
  changes.
- **Match model to task.** Strongest reasoning for planning, architecture,
  hard diagnosis and acceptance; balanced coding model for bounded
  implementation; fast low-cost for mechanical and recon work. Verify the
  chosen model supports required tool use, context size and code reasoning
  before delegating.
- **Record routing in reports.** State provider, model and version (plus cost
  or budget when known) for each role, and state model/version in any AI
  report that relies on the output.
- **Use per-task selection when available.** Use the orchestration tool's
  per-task model override or spawn model option when supported; otherwise pick
  per session/role and state which model each worker and reviewer ran on.
- **Escalate on triggers rather than retrying the same cheap model:** two
  failed rounds, stall, budget hit, ownership-boundary violation, reported
  uncertainty, security or broad blast radius, or reviewer disagreement.
- **Bound cost explicitly.** Give each worker a token/tool/time cap, track
  budget hits and stop at the cap. Reserve strong models for contracts,
  high-risk review, hard failures and decisive A/B checks; delegate bulk work
  to cheaper models. Never trade correctness in acceptance or security gates
  for savings.

## Optional external side effects (generic safety)

When a task may perform an external action on an account, device or remote
service — anything with a real-world effect — apply these safeguards briefly:

- Obtain explicit approval from the user for the exact action.
- Identify the exact target and current state before acting; verify the state
  after acting.
- Act on one authorized target at a time; no bulk calls, no guessing.
- Stop on ambiguity or unexpected state and report instead of retrying blindly.
- Keep credentials and account configuration outside the repository, logs and
  skills; reference them only through the environment or an external secret
  store.

## Design freeze and expensive operations

Expensive or side-effecting operations (builds, flashes, device writes,
deploys, package installs, releases) get an explicit budget and a frozen
design before the first cycle:

- **Declare the budget up front.** In the plan, declare `expensiveOps` (string
  or string array, e.g. `build: max 1`, `flash: max 1`), `preBuildChecks`
  (string or string array of the cheapest offline checks to run first) and
  `stopCondition`. When the swarm gate extension is active these are optional
  `swarm_plan` fields shown in the plan preview/details; keep them optional for
  backward compatibility.
- **Design freeze before the first build.** Agree the design and get plan
  approval before the first build or flash. One expensive cycle per approved
  design, not one per tweak.
- **Validate offline first.** Run the selected `preBuildChecks`: unit tests, a
  self-test matrix, `bash -n`, `systemd-analyze verify` or equivalent cheap
  checks. Never rebuild or reflash for each tweak.
- **Failed build or verification loops back.** Return to offline validation
  and reporting instead of immediately re-running the expensive operation.
- **Check packaging couplings before building.** Version bumps, prebuilt
  dependencies and full-rebuild triggers can turn a one-line edit into a full
  rebuild; verify the coupling before spending an expensive cycle.
- **Budget exhaustion is a stop.** Exceeding the declared budget requires
  explicit user approval to continue. Stop when `stopCondition` is met or the
  budget is exhausted, and report verified vs unverified plus what remains.

## One writer, stale workers and handoff hygiene

- A shared tree, workspace, build cache or physical device has exactly one
  active writer at a time; parallel work uses disjoint files or worktrees.
- Before a build or handoff, stop or suspend old workers and check no stray
  build processes remain (for example with `ps`). A leftover worker or build
  can overwrite artifacts or contend for the device.
- The always-on gate extension's `staleWorkerGuard` (default `true`; env
  `PI_SWARM_STALE_WORKER_GUARD` `0`/`false`/`off` disables, `1`/`true`/`on`
  enables; JSON key `staleWorkerGuard`): in strict mode, a teams
  `delegate`/`task_assign`/`member_spawn` call is blocked when the session team
  has online worker(s) with no `in_progress` task that this call does not
  target; the message names them and instructs `member_shutdown`/`member_kill`/
  `team_done` first. Targeting the idle worker is allowed, and workers with an
  `in_progress` task (parallel work) are allowed. In warn mode it notifies
  without blocking.
- Handoff reports state what was verified vs unverified, artifact locations
  and identities, and confirm old workers are stopped and no stray build
  processes remain.

## First-run / first-boot state transitions

- First-run/first-boot defaults are transitional. A default chosen before
  setup exists, or with no configuration, must not silently persist after the
  user or configuration changes it.
- Make setup-dependent behavior react to later configuration changes (derive
  behavior at use time, observe config state, or migrate) rather than baking
  the initial default into permanent state.
- Test both states explicitly: before setup and after setup (after changing the
  configuration), and report which state each check covered.

## Churn postmortem checklist

Stop and fix the process when any of these appear:

- the same artifact was rebuilt more than once without an approved design
  change;
- a version or configuration value flip-flops between builds;
- builds were killed mid-run;
- concurrent or stale workers touched the same tree or device;
- behavior depends on a boot-only configuration value.

Record the cause and the process fix (budget, design freeze, offline check,
stale-worker cleanup, reactive configuration) before continuing.

## Compact domain examples

### Example 1: software feature across modules

Goal: add a validated config field used by a parser and a reporting module.
Split into: worker A (parser, owns `parser.py`), worker B (report, owns
`report.py`), reviewer (runs unit tests + a small end-to-end fixture). Contract
freezes the field name and schema. Gates: `git status --short`, full diff read,
tests from the documented command, fixture output contains the new field, old
reports still render. Accept only after both units pass and consensus is
recorded.

### Example 2: bug / regression investigation

Goal: find why an operation worked before a change and fails now. Reproduce on
a known-good baseline, record version/commit/checksum, then isolate one
variable at a time across the suspect change, keeping a control run. Evidence is
raw logs and measured outputs. A proposed fix is accepted only after the failing
case passes, prior working cases still pass, and an independent reviewer
recomputes the key metric.

### Example 3: shared hardware / soak run (brief)

Goal: run a repeated stress or soak check on one physical target. The target is
a single-writer resource: one owner controls it, others are read-only. The owner
sets up and freezes the baseline, captures raw artifacts to disk incrementally,
stops on the first unexpected reset or new error signature, restores normal
state, and reports raw locations plus measured values. Partial data after a
failure is evidence, not a pass.

## Acceptance checklist and final report template

Checklist (command -> expected):

| Check | Command | Expected |
|---|---|---|
| State | `git status --short` | only owned files changed |
| Diff | `git diff` | reviewed line by line, no unintended edits |
| Build / tests | project's documented command | 0 errors; warnings within policy |
| Artifacts | `sha256sum <artifact>` | matches recorded identity |
| Regression | existing test suite / cases | previously passing cases still pass |
| Expensive ops | declared `expensiveOps` / `preBuildChecks` / `stopCondition` | offline checks first, one cycle per approved design, budget respected |
| Churn and stale workers | no artifact rebuilt >1 without approved change; `ps` shows no stray build | old workers stopped; stop and fix the process on churn |

Final report template:

```
Scope: <goal and boundaries>
Changed / created files: <locations>
Checks rerun: <command -> result>   (who ran each)
Evidence locations: <raw logs / artifacts / measured values>
Verified: <items with reproducible proof>
Unverified / caveats: <items not run, assumptions, limits>
Residual risks: <known risks and rollback method>
Review: <issue -> lead evidence -> author response -> verdict>
Models used: <role -> provider/model/version, cost/budget when known>
```

## What this skill does not guarantee

- Passing review and tests cannot prove the absence of all defects; they reduce
  risk in proportion to coverage.
- The gate extension is not a sandbox: it intercepts only the tool calls it
  registers. In strict mode it blocks `edit`/`write` at all times and in
  interactive teams mode allows only a configurable pre-delegation budget of
  `bash`/`codemode`/`ctx_execute`/`ctx_batch` calls before a successful
  delegation in the current user turn (`0` blocks immediately);
  it also enforces triaged `swarm_plan` with a plan-preview user feedback wait
  and an accepted `swarm_review` before `team_done` in teams mode. Strict teams
  mode additionally requires plan-required worker spawns and explicit
  registered assignees, but the companion plugin enforces only the initial
  per-worker plan mode; later out-of-plan/consequential actions rely on task
  instructions, worker-to-lead messaging/review and `swarm_review`, not a hard
  per-action sandbox, because the worker does not load this extension. After
  delegation `bash` is allowed for verification but can still write files, and
  external writes, scripts and other tools are not covered. Consensus, testing
  and gate compliance are workflow instructions, not mechanical enforcement or
  a semantic guarantee.
- Stress testing is independent only when suitable and actually run; if it is
  unsuitable or omitted, report "not tested" and do not invent results.
- Any check not explicitly run is marked unverified; do not infer it from a
  worker summary or a related test.
- Assumptions about the environment, versions or tooling must be stated, not
  assumed silently.
