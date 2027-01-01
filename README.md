# pi-develop-skill

English | [简体中文](README.zh-CN.md)

A standalone [Pi](https://pi.dev) package containing the generic
`reliable-swarm-workflow` skill, its visual guide, and a one-command installer.
It covers multi-agent (swarm) collaboration and verification: decomposing
requirements and writing plans/contracts, consensus through static analysis
between lead and implementer before implementation, delegating implementation
to sub-agents, independent functional testing by a separate fresh-context
sub-agent that reports only measured results, stress testing only when
suitable for the task, regression protection, acceptance gates, failed-fix
rework loops, and honest verified/unverified handoff reports. These workflow
rules are instructions, not a filesystem sandbox or mechanically verified proof.

The skill is domain-agnostic. It does not depend on any specific repository,
device, account, or external service.

## Core principles for AI-agent automation

Adapted from Lauren Tan (土豆姐, @poteto), "Automate Anything with Grok
Bot". The central thesis is that automation does not replace engineer
judgment; it makes engineer goals, experience and judgment, context, feedback,
and acceptance criteria explicit so multiple agents can execute and cross-check
within constraints. Engineers retain goal setting, risk judgment, and final
accountability.

The workflow is domain-agnostic. Embedded debugging examples (board caveats,
known pitfalls, dmesg/register/waveform criteria, rollback steps) are
illustrations only and do not imply support for any specific platform.

Four principles:

1. **Engineer experience and judgment are the source.** The engineer supplies
   goals, board caveats, known pitfalls, measurable criteria (dmesg, register
   values, waveform checks), and rollback expectations that agents cannot
   invent reliably on their own.
2. **Necessary context and tools must be provided.** Skills, DTS and driver
   source, dmesg and serial logs, build and flashing tools, approval
   boundaries, and a single-writer lock for shared board, serial, or EDL
   access are part of the task, not optional background.
3. **Restate the task and acceptance criteria before execution.** A sub-agent
   echoes back the goal, ownership, constraints, and acceptance criteria; the
   lead corrects misunderstandings before any work starts.
4. **Feedback and acceptance must be explicit.** Criteria are committed before
   execution, raw evidence is audited, an independent tester checks the result,
   and regressions block acceptance; an agent never self-certifies.

Scheduled or event-driven automation triggers are a later extension, useful
only after this feedback loop is stable.

### Core automation loop

```mermaid
flowchart LR
  EXP["Engineer experience and judgment<br/>goals, board caveats, pitfalls, criteria, rollback"] --> CTX["Necessary context and tools<br/>skills, source, logs, build/flash tools, approvals, single-writer lock"]
  CTX --> RESTATE["AI restates task and acceptance criteria<br/>lead corrects before work starts"]
  RESTATE --> EXEC["Multi-agent execution and delegation<br/>disjoint ownership, independent tester"]
  EXEC --> FEEDBACK["Feedback and acceptance<br/>precommitted criteria, raw evidence audit, regression check"]
  FEEDBACK --> LESSONS["Lessons written back<br/>to log or skill"]
  LESSONS --> EXP
  TRIGGER["Later extension: scheduled or event triggers<br/>only after feedback loop is stable"] -.-> EXEC
```

### Goodhart's Law and role separation

Charles Goodhart (1975) observed that a measure stops being a reliable target
once pressure is applied to it; Marilyn Strathern later paraphrased this as
"when a measure becomes a target, it ceases to be a good measure". In AI-agent
work this appears as reward hacking or specification gaming: the result is
optimized for the metric instead of the real goal.

When one AI is both athlete (implementer) and referee (acceptance owner),
typical consequences are weakened assertions, happy-path-only checks, changing
expected values to match observed output, skipping flash or board verification,
selectively quoting logs, false passes, regressions, and loss of trust in
reports.

Mitigations: separate roles and never let the implementer self-certify; use an
independent fresh-context tester that reports measurements only; precommit
acceptance criteria; audit raw evidence (dmesg, serial logs, register dumps,
file hashes); have the lead rerun key checks; and cover negative, boundary, and
regression cases.

```mermaid
flowchart TD
  GOAL["Target: pass acceptance quickly"] --> SAME["Same AI writes code and judges the result"]
  SAME --> HACK["Reward hacking or specification gaming<br/>weaken assertions, test happy path only, change expected values"]
  HACK --> SKIP["Skip flash or board checks; select favorable logs"]
  SKIP --> FALSE["False pass; regressions slip through; trust erodes"]
  FALSE --> FIX["Mitigation: separate roles and precommit criteria"]
  FIX --> IMPL["Implementer: self-checks only, cannot self-certify"]
  FIX --> TESTER["Fresh-context tester: reports measurements only"]
  FIX --> AUDIT["Lead: raw dmesg/serial/register/hash evidence, reruns key checks, negative/boundary/regression cases"]
  IMPL --> VERIFIED["Verified acceptance; lessons written back"]
  TESTER --> VERIFIED
  AUDIT --> VERIFIED
```

### Principle coverage and future optimization

The right column lists ideas, not features currently implemented.

| Principle | Current coverage in this package | Future optimization (not implemented) |
|---|---|---|
| Engineer experience and judgment | Contract goal/non-goals/acceptance criteria/budget; recorded default model and configuration; preserved caveats and pitfalls in logs/skills | Inject a project experience file automatically; require human confirmation of tradeoffs |
| Context and tools | Read-first references; board/device single-writer lock; approval boundaries for external side effects; secret handling | Embedded context-pack template; risk-tiered approvals and audit trail |
| Restate before execution | Plan/contract plus static-analysis consensus; OPEN/BLOCKED for unresolved items; smallest decisive check | Attach sub-agent restatement confirmation to the task record and verify it before work |
| Feedback and acceptance | Independent fresh-context functional/stress tester; evidence audit; regression gates; reanchor/teardown reminders; failed-fix loop | Structured report schema; write failure lessons back to log or skill; negative, boundary, and periodic reviews |

## What it covers

- When a swarm is worth the overhead and when to work alone.
- Task splitting and disjoint file/resource ownership.
- Contracts, delegation packets, and lead responsibilities.
- Consensus-driven implementation: lead and implementing sub-agent resolve
  disagreements through static analysis (source/diff/type checks, no
  speculation) before code changes; unresolved items stay OPEN/BLOCKED.
- Independent functional testing by a separate fresh-context sub-agent that
  reports only measured results/evidence, plus stress testing only when
  suitable (otherwise record "not tested" and invent no results), regression
  protection, and clean revert on failure.
- Independent review, evidence exchange, and consensus.
- Acceptance gates required by workflow policy, rework loops, and stale-task
  handling. The gates are instructions, not automatically enforced checks.
- Provider-agnostic model capability/cost routing: **ask for a standing default
  model once, record it, and reuse it without re-asking every task**,
  cost-tier assignment per role, cheap-worker vs strong-reviewer tradeoffs,
  escalation triggers, and budget caps.
- Generic safety rules for optional external side effects.
- Design freeze and expensive-operation budgets, single-writer/stale-worker
  handoff hygiene, first-run/first-boot state transitions, and a churn
  postmortem checklist.
- Compact examples and a final report template.

Routing: the skill is triggered when a task spans multiple files or modules,
needs parallel agents or delegation, requires review/acceptance before being
called done, investigates a regression or failed fix, needs model/cost
assignment or a choice between a cheap worker and a strong reviewer, or needs a
verified handoff report. Trivial one-line fixes should skip the full workflow.

## Detailed workflow diagrams

These diagrams and tables expand every stage of `reliable-swarm-workflow` so a
reader can execute the full workflow without opening the skill. Every diagram is
inline Mermaid (no external images), provider-agnostic, and contains no fixed
model names or prices. Replace placeholder commands such as
`<project test command>` with the repository's real documented command.

Jump to: [Master end-to-end](#master-end-to-end-workflow) ·
[Swarm topology](#swarm-topology) · [Acceptance gates](#acceptance-gate-flow) ·
[Review and failed-fix sequence](#review-consensus-and-failed-fix-sequence) ·
[Model and cost routing](#model-and-cost-routing-decision-tree) ·
[Stage checklists](#stage-by-stage-checklists-and-commands) ·
[Final report](#final-report-and-handoff-template)

### Master end-to-end workflow

```mermaid
flowchart TD
  START["Task received"] --> TRIAGE{"Trivial: one-line answer, typo, or single obvious fix?"}
  TRIAGE -- "Yes" --> MIN["Minimal check or direct fix; no swarm overhead"] --> DONE["Done; report what was actually checked"]
  TRIAGE -- "No or unsure" --> ASSESS["Assess risk x uncertainty x blast radius vs cost"]

  subgraph PLAN["Stage 1: Plan, split, contract"]
    ASSESS --> SHAPE{"Risk, size, and blast radius"}
    SHAPE -- "Small single file" --> S1["1 worker plus 1 reviewer; lead may review"]
    SHAPE -- "Multi-file feature" --> S2["Lead plus 2-4 workers on disjoint units plus reviewer"]
    SHAPE -- "High-risk or shared target" --> S3["Lead plus single owner per shared resource plus independent verifier"]
    S1 --> TIER["Pick model tier per role from risk x uncertainty x blast radius vs cost"]
    S2 --> TIER
    S3 --> TIER
    TIER --> CONTRACT["Lead writes contract before any delegation"]
    CONTRACT --> CF["Contract: goal and non-goals; interfaces; file and resource ownership; acceptance commands and thresholds; stop conditions; rollback; per-worker budget; report format"]
    CF --> SPLIT["Split into independently verifiable units with one-line deliverables and checks"]
    SPLIT --> OWN["Ownership by file or resource, never by topic"]
    OWN --> ISO["Choose isolation: worktree or branch, tree copy, or shared workspace with disjoint files"]
    ISO --> RO["Mark read-only roles explicitly: read-only, do not modify any file"]
    RO --> DEP["Order dependencies or freeze the shared interface before start"]
    DEP --> LOCK["Shared resource single-writer lock: device, rig, cache, dataset; others read-only, no access"]
    LOCK --> STALE["Stale-task hygiene: close obsolete pending and in-progress tasks; confirm worker picked up the new task, else stop and respawn"]
  end

  subgraph DELEG["Stage 2: Delegate and monitor"]
    STALE --> PACKET["Delegation packet with 8 fields in order"]
    PACKET --> P1["1 Goal and non-goals"]
    P1 --> P2["2 Owned files and forbidden files and actions"]
    P2 --> P3["3 Read-first references: exact files, logs, specs, commands"]
    P3 --> P4["4 Environment, model, and tool assumptions"]
    P4 --> P5["5 Deliverables and exact file locations or artifacts"]
    P5 --> P6["6 Verification commands, expected results, thresholds, and stop condition"]
    P6 --> P7["7 Budget and stop rule: max tool calls or time box, then stop and report"]
    P7 --> P8["8 Final message limit, for example under 200 words with verified and unverified split"]
    P8 --> POST["Post-spawn checks"]
    POST --> C1["Confirm task is assigned and actually active"]
    C1 --> C2["Monitor progress, not only initial acknowledgement"]
    C2 --> C3{"Stalled?"}
    C3 -- "Waiting on long command" --> C2
    C3 -- "No activity for several minutes" --> NUDGE["Nudge to report and finish"] --> C4{"Still stuck?"}
    C4 -- "Yes" --> RESPAWN["Stop and respawn with tighter task; preserve partial artifacts as evidence"] --> C2
    C4 -- "No" --> C2
    C3 -- "No" --> VERIFYF["Verify delivered files exist before trusting text summary"]
  end

  subgraph EXEC["Stage 3: Execution rules"]
    VERIFYF --> INV["Investigate before changing: read relevant source, logs, docs"]
    INV --> BASE["Reproduce baseline; freeze inputs, artifacts, versions"]
    BASE --> REV["Small reversible steps: copy, branch, stash, or patch with known undo"]
    REV --> SURG["Surgical edits with unique context; never bulk rewrite files with scripts"]
    SURG --> ONE["One variable at a time; keep all else fixed"]
    ONE --> EVID["Evidence before claims; only a rerunnable command counts as verified"]
    EVID --> PRES["Preserve existing behavior, comments, and prior fixes; read the full diff"]
    PRES --> STOPFAIL{"New failure or contamination?"}
    STOPFAIL -- "Yes" --> SAVE["Stop long run or build; save evidence; never hide failures or silence output"]
    STOPFAIL -- "No" --> BOUND["Bounded reads; cap loops; inspect large logs in chunks; no secrets in output"]
  end

  subgraph REVW["Stage 4: Independent review and consensus"]
    REVIEW["Reviewer reads raw diff, source, and evidence, not only the worker summary"]
    SAVE --> REVIEW
    BOUND --> REVIEW
    REVIEW --> INVALID{"Invalid review: only looks good, ignores diff, accepts unrun test, or dismisses claim without evidence?"}
    INVALID -- "Yes" --> REJECT["Reject invalid review and redo with concrete testable claims"] --> REVIEW
    INVALID -- "No" --> CLAIMS["Reviewer raises concrete claims: file:line, observed behavior, log excerpt, hypothesis"]
    CLAIMS --> AUTH["Author responds independently first: agree or refute each point with evidence; state uncertainty"]
    AUTH --> SMALL["If disagreement remains, run the smallest decisive check, not rank"]
    SMALL --> CONSENSUS{"Consensus reached?"}
    CONSENSUS -- "No" --> OPEN["Mark item OPEN or BLOCKED, never PASS or fixed"]
    CONSENSUS -- "Yes" --> RECORD["Record issue, both sides evidence, agreed action, and what remains unverified"]
  end

  subgraph GATES["Stage 5: Acceptance gates 1-8 (workflow policy)"]
    G1["Gate 1 State and ownership: git status --short; list every modified and untracked file"]
    OPEN --> G1
    RECORD --> G1
    G1 --> G2["Gate 2 Full diff review: git diff; read every changed source, script, and config file"]
    G2 --> G3["Gate 3 Independent build, test, lint: rerun documented project test command and record warnings"]
    G3 --> G4["Gate 4 Evidence audit: recompute key metrics; verify artifact identity, sha256sum, timestamp, size"]
    G4 --> G5["Gate 5 Functional and regression checks: new or contract-facing behavior plus previously working cases"]
    G5 --> G6["Gate 6 Failure and rollback check: failure modes surface clearly; change reverts cleanly"]
    G6 --> G7["Gate 7 Review consensus: every material point closed or explicitly OPEN or BLOCKED"]
    G7 --> G8["Gate 8 Accept only if all gates pass; commit, push, or merge only if authorized or part of stated task"]
    G8 --> ALLPASS{"Any gate failed?"}
  end

  FIXLOOP["Failed-fix and disagreement loop"]
  ALLPASS -- "Yes: send exact failing evidence, file:line, command, expected result" --> FIXLOOP
  FIXLOOP --> F1["Stop stacking speculative edits"]
  F1 --> F2["Return raw before and after evidence plus exact test conditions to author"]
  F2 --> F3["Author diagnoses with evidence and proposes: keep, refine, revert, or one decisive check"]
  F3 --> F4{"Both sides agree before editing again?"}
  F4 -- "No" --> F5["Run smallest decisive check"] --> F4
  F4 -- "Yes" --> F6["Apply keep, refine, or clean revert"]
  F6 --> ROUNDS{"Two failed rounds in the same direction?"}
  ROUNDS -- "Yes" --> F7["Change hypothesis or measurement; do not iterate blindly in code"]
  ROUNDS -- "No" --> F8["Clean revert or mark experimental"]
  F7 --> F9["Record what was tried, measured result, and why rejected"]
  F8 --> F9
  F9 --> F10["Reopen closed items when new data contradicts a previous conclusion"]
  F10 --> G1

  ALLPASS -- "No" --> SIDE{"External side effect on account, device, or remote service?"}
  SIDE -- "Yes" --> APPR{"Explicit user approval for exact action?"}
  APPR -- "No" --> BLOCK["Stop and ask; do not act"] --> REPORT
  APPR -- "Yes" --> TARGET["Identify exact target and current state; verify state after acting"]
  TARGET --> ONEACT["Act on one authorized target at a time; no bulk calls, no guessing"]
  ONEACT --> AMBIG{"Ambiguity or unexpected state?"}
  AMBIG -- "Yes" --> STOPAMB["Stop and report; do not retry blindly"] --> REPORT
  AMBIG -- "No" --> CREDS["Credentials only via environment or external secret store; no secrets in logs or reports"]
  CREDS --> REPORT
  SIDE -- "No" --> REPORT["Final report and handoff template"]
  REPORT --> STATES["Separate verified, tested with caveat, and unverified; state residual risks and limits"]
  STATES --> DONE
```

### Swarm topology

```mermaid
flowchart TD
  subgraph TEAM["Swarm team and isolation"]
    LEAD["Lead<br/>Contract, diff review, acceptance gates, final report<br/>Tier: strongest reasoning for plan and high-risk acceptance"]
    WA["Worker A<br/>Owns unit A files only<br/>Tier: mid or low by task class"]
    WB["Worker B<br/>Owns unit B files only<br/>Tier: mid or low by task class"]
    WC["Worker C<br/>Owns unit C files only<br/>Tier: mid or low by task class"]
    ANALYST["Read-only analyst<br/>Raw recon or log extraction, no writes<br/>Tier: low-cost fast"]
    REVIEWER["Independent reviewer or verifier<br/>Fresh context; different model family when feasible<br/>Tier: at least risk level; strongest for high-risk"]
    SHARED[("Shared resource single-writer lock<br/>Device, rig, cache, or dataset<br/>Exactly one owner at a time")]
  end
  LEAD -->|"writes contract and assigns disjoint units"| WA
  LEAD --> WB
  LEAD --> WC
  LEAD --> ANALYST
  LEAD -->|"requests independent review"| REVIEWER
  WA ---|"disjoint files, no overlapping writes"| WB
  WB ---|"disjoint files, no overlapping writes"| WC
  WA -->|"raw diff and evidence"| REVIEWER
  WB --> REVIEWER
  WC --> REVIEWER
  ANALYST -->|"raw evidence only"| LEAD
  REVIEWER -->|"consensus record and verdict"| LEAD
  LEAD -->|"grants lock"| SHARED
  SHARED ---|"one owner at a time"| WA
  ANALYST -.->|"read-only, no access"| SHARED
```

### Acceptance gate flow

```mermaid
flowchart TD
  CAND["Candidate change after worker execution and independent review"] --> G1["Gate 1: State and ownership check<br/>git status --short; disjoint ownership, no unintended edits"]
  G1 --> G2["Gate 2: Full diff review<br/>git diff; read every changed file line by line"]
  G2 --> G3["Gate 3: Independent build, test, lint<br/>rerun documented project test command; record warnings"]
  G3 --> G4["Gate 4: Evidence audit<br/>recompute metrics; sha256sum artifact identity"]
  G4 --> G5["Gate 5: Functional and regression checks<br/>new behavior plus previously working cases"]
  G5 --> G6["Gate 6: Failure and rollback check<br/>clear failure modes and clean revert"]
  G6 --> G7["Gate 7: Review consensus<br/>every material point closed or OPEN or BLOCKED"]
  G7 --> G8{"Gate 8: All gates pass?"}
  G8 -- "No" --> FAIL["Send exact failing evidence: file:line, command, expected result"]
  FAIL --> REWORK["Owner reworks within ownership; apply failed-fix loop if needed"]
  REWORK --> RERUN["Rerun gates 1-8 from gate 1"]
  RERUN --> G1
  G8 -- "Yes" --> ACCEPT["Accept; commit, push, or merge only if user authorized or part of stated task"]
  ACCEPT --> REPORT["Final report with verified, tested with caveat, unverified, residual risks, and models used"]
```

### Review consensus and failed-fix sequence

```mermaid
sequenceDiagram
  autonumber
  participant L as Lead
  participant R as Independent Reviewer
  participant A as Author Worker
  participant T as Test Rig or Repo

  L->>R: Assign review with raw diff, source, evidence paths, contract, acceptance commands
  R->>A: Concrete claims: file:line, observed behavior, log excerpt, hypothesis
  A->>R: Independent response first: agree or refute each point with evidence and uncertainty
  alt Disagreement remains
    R->>T: Request smallest decisive check
    A->>T: Confirm identical conditions and baseline
    T-->>L: Raw result and artifacts
  else Agreement
    A->>R: Confirm agreed action and what remains unverified
  end
  alt Consensus reached
    L->>L: Record issue, both sides evidence, agreed action, unverified items
    L->>T: Rerun acceptance gates 1-8 from documented commands
  else Unresolved
    L->>L: Mark OPEN or BLOCKED, never PASS or fixed
  end
  opt Failed-fix loop triggered
    L->>A: Stop stacking edits; send raw before and after evidence plus exact test conditions
    A->>R: Diagnosis with evidence and proposal: keep, refine, revert, or one decisive check
    R->>A: Agree on proposal before any further edit
    A->>T: Apply keep, refine, or clean revert
    T-->>L: Raw measured result
    alt Two failed rounds in the same direction
      L->>L: Change hypothesis or measurement instead of iterating code
    end
    L->>L: Record what was tried, measured result, why rejected; reopen contradicted items
    L->>T: Rerun acceptance gates 1-8
  end
  L->>L: Final report: verified, tested with caveat, unverified, residual risks, models used
```

### Model and cost routing decision tree

```mermaid
flowchart TD
  Q["Classify task: risk x uncertainty x blast radius vs cost"] --> ASK["Recorded standing default model (this env: local/deepseek-v4.1-flash-1214); ask once only if no default yet or user overrides"]
  ASK --> T1{"Task class?"}
  T1 -- "Trivial docs, single line, mechanical bounded edits or tests" --> L1["Low-cost fast worker"]
  T1 -- "Bounded implementation, refactor, tests, focused investigation" --> M1["Mid-tier worker"]
  T1 -- "Bulk read-only recon, log extraction, summarization" --> L2["Low-cost fast worker as read-only analyst"]
  T1 -- "Contract or architecture design, ambiguous root cause, security or concurrency, failed-fix diagnosis, conflict adjudication, high-risk acceptance" --> STRONG["Strongest reasoning model as lead, reviewer, or verifier"]
  L1 --> V1["Verification: deterministic checks or lead spot check"]
  M1 --> V2["Verification: targeted tests plus independent review"]
  L2 --> V3["Verification: lead or verifier checks raw evidence"]
  STRONG --> V4["Verification: fresh-context independent review plus reproducible checks"]
  V1 --> E{"Escalation trigger?"}
  V2 --> E
  V3 --> E
  V4 --> E
  E -- "Two failed rounds, stall, budget hit, ownership boundary violation, reported uncertainty, security or broad blast radius, reviewer disagreement" --> ESC["Ask user to confirm stronger model/tier unless pre-authorized; escalate with fresh context; record reason"] --> ASK
  E -- "No" --> CHEAP{"Cheapest model proposed for final high-risk acceptance?"}
  CHEAP -- "Yes" --> REJECT["Not allowed: acceptance owner capability at least risk level; strongest model or human for irreversible high-blast-radius decisions"] --> ASK
  CHEAP -- "No" --> SAME{"Reviewer same model as author?"}
  SAME -- "Yes" --> SAME2{"Fresh context plus deterministic tests only?"}
  SAME2 -- "No" --> FIXREV["Use fresh context and a different model family when feasible"] --> REC
  SAME2 -- "Yes" --> LIMIT["Allowed only as non-sole gate; never sole gate for high-risk changes"] --> REC
  SAME -- "No" --> REC["Record user-confirmed model, provider, version, and cost or budget per role"]
  REC --> BUDGET["Enforce per-worker token, tool, or time cap; track budget hits; never trade acceptance or security for savings"]
```

### Stage-by-stage checklists and commands

#### Stage 0: Triage and team shape

| Check | Decision or action | Done when |
|---|---|---|
| Is the task trivial? | One-line answer, typo, single obvious fix: skip swarm, do minimal check or fix. Unsure: ask whether an independent reviewer would change the outcome. | Answer delivered with what was checked. |
| Risk, uncertainty, blast radius vs cost | Estimate impact of a wrong change, ambiguity, and reversibility. Do not add swarm overhead to low-risk bounded work. | Team shape and model tiers are written down. |
| Team shape | Small single file: 1 worker + 1 separate functional tester (stress when suitable; lead may review). Multi-file: lead + 2-4 workers on disjoint units + separate functional tester (stress when suitable) + reviewer. High-risk or shared target: lead + single owner per shared resource + separate functional tester (stress when suitable) + independent verifier. | Shape matches risk and size; the tester is never the implementer; stress not run is reported "not tested". |
| Implementation consensus | Lead and implementing sub-agent resolve disagreements with static analysis (source/diff/type checks, no speculation) and reach consensus before implementing changes; unresolved items stay OPEN/BLOCKED. | Consensus recorded before implementation. |
| Model tier per role | Choose tiers from the routing tables below; use per-task model override or spawn option when available. | Every role has an assigned tier and reviewer is at least risk level. |

#### Stage 1: Contract, split, and ownership

| Area | Required detail | Check |
|---|---|---|
| Goal | One paragraph stating the outcome | Matches user request |
| Non-goals | Explicit exclusions, e.g. read-only, no commit, no push, no other files | Prevents scope creep |
| Interfaces | Shared names, formats, signatures, file locations | Frozen before parallel work if units depend on each other |
| Ownership | Files and resources per worker; files and actions forbidden to each | Ownership is by file or resource, never by topic; no overlap |
| Acceptance criteria | Exact commands, expected outputs, thresholds | Reviewer can rerun them independently |
| Stop conditions and rollback | When to stop on failure; exact revert method | Reversible before edits begin |
| Budget | Per-worker tool-call cap or time box | Cap is stated and tracked |
| Report format | Required final message and verified/unverified split | Stated in the delegation packet |
| Split units | Independently verifiable units with one-line deliverables and the check each must pass | Each unit can fail or pass separately |
| Isolation mode | Worktree or branch, tree copy, or shared workspace with strict disjoint files | Mode stated per unit |
| Read-only roles | Analysts told explicitly: read-only, do not modify any file | No write access expected |
| Dependencies | Order units or freeze the interface both sides agree on | Dependent unit does not start on a moving interface |
| Shared resources | Device, rig, control channel, build cache, dataset: exactly one owner at a time; others read-only, no access | Single-writer lock recorded |
| Stale tasks | Close obsolete pending and in-progress tasks before a new round; confirm new task picked up, not older queued one; if in doubt, stop and respawn | Only current tasks remain active |
| Expensive-operation budget | `expensiveOps` budget (e.g. `build: max 1`, `flash: max 1`), `preBuildChecks` offline checks, `stopCondition`; design frozen and plan approved before the first build; explicit user approval to exceed budget | At most one expensive cycle per approved design; offline checks before building |
| Handoff hygiene | One active writer per shared tree/device; before handoff stop/suspend old workers and check `ps` for stray build processes | No concurrent or stale workers; no running build |
| First-run / first-boot | Defaults are transitional; setup-dependent behavior reacts to later config changes; test before-setup and after-setup states | Both states measured and recorded |

#### Stage 2: Delegation packet and monitoring

Every delegated task text contains these 8 fields in order:

| # | Packet field | Detail to include |
|---|---|---|
| 1 | Goal and non-goals | One short paragraph; explicit exclusions and forbidden actions |
| 2 | Owned files and forbidden files/actions | Exact file paths and resources; what must not be touched |
| 3 | Read-first references | Exact files, logs, specifications, or commands so the worker does not rediscover context |
| 4 | Environment, model, and tool assumptions | Runtime, versions, tool availability, assigned model or tier |
| 5 | Deliverables | Exact file locations or artifacts expected |
| 6 | Verification commands | Expected results, pass thresholds, and the exact stop condition on failure and `stopCondition` |
| 7 | Budget and stop rule | Max tool calls or time box; when reached, stop investigating and report what is known; for expensive operations list `expensiveOps` (e.g. `build: max 1`, `flash: max 1`) and `preBuildChecks` offline validation; exceeding budget needs user approval |
| 8 | Final message limit | Short limit, e.g. under 200 words with file locations and verified/unverified split |

Post-spawn checks and stall handling:

| Step | Action | Evidence or rule |
|---|---|---|
| Activation | Confirm task is assigned and actually active | Task state and worker acknowledgement |
| Progress | Watch ongoing progress, not just the initial acknowledgement | Recent activity or partial artifacts |
| Stalled while waiting on a long command | Keep waiting | Command is still running |
| No activity for several minutes | Nudge to report and finish | Message sent |
| Still stuck | Stop and respawn with a tighter task; preserve partial artifacts as evidence | New task references preserved artifacts |
| Delivery | Verify delivered files exist before trusting the text summary | Files exist and match claimed paths |

#### Stage 3: Execution and reliability rules

| Rule | What to do | Check or command |
|---|---|---|
| Investigate first | Read relevant source, logs, or docs before changing | Source or log references cited |
| Reproduce baseline | Record current or failing behavior; freeze inputs, artifacts, versions | Baseline output saved with version or commit |
| Evidence before claims | Only a command you or the reviewer can rerun counts as verified | Mark everything else unverified |
| One variable at a time | Change a single factor, keep all else fixed | Control run or before/after comparison |
| Small reversible steps | Prefer copy, git branch, stash, or patch; know the undo before acting | `git status --short`, `git diff` reviewed |
| Surgical edits | Targeted edits with unique context; never bulk rewrite with scripts | Diff shows only intended changes |
| Preserve existing behavior | Keep unrelated behavior, comments, and prior fixes intact | Read full `git diff`, not only added lines |
| Stop on first new failure | Stop run or build on unexpected error or contamination; save evidence | Evidence files saved; failure reported |
| No hiding failures | Never omit failed commands, warnings, or unrun steps; no broad output filters | Report lists every command and result |
| Bounded reads | Inspect large logs in chunks; cap loops and allocations | Chunked reads or bounded output |
| No secrets in output | Keep credentials, account identifiers, and private locations out of code, logs, reports | Grep output for secrets before reporting |
| Language | Match user language; keep code, comments, and committed docs in repository language | Repository convention followed |
| Design freeze and offline first | Freeze design and wait for plan approval before the first build/flash; run `preBuildChecks` first (unit tests, self-test matrix, `bash -n`, `systemd-analyze verify`); never rebuild or reflash per tweak; failed build/verify goes back to offline validation and reporting; exceeding `expensiveOps` budget needs user approval; check packaging couplings (version bumps, prebuilt deps, full-rebuild triggers) before building | At most one expensive cycle per approved design; budget approval before exceeding |
| Single writer and handoff | One active writer per shared tree/device; before handoff stop/suspend old workers and check `ps` for stray build processes; strict `staleWorkerGuard` blocks calls when untargeted idle online workers remain | No stray build process or old worker |
| First-run / first-boot | Treat first-run/first-boot defaults as transitional; make setup-dependent behavior react to later config changes; test before-setup and after-setup states separately | Both states measured and recorded |

#### Stage 4: Independent review and consensus

| Step | Requirement | Fail condition |
|---|---|---|
| Raw material | Reviewer reads raw diff, source, and evidence, not only worker summary; if only summary exists, do not accept | Review based only on prose |
| Implementation consensus | Lead and implementing sub-agent discuss disagreements with static analysis (source/diff/type checks, no speculation) and reach consensus before implementing changes; unresolved items are marked OPEN/BLOCKED | Implementation starts with unresolved disagreement or speculation |
| Separate functional tester (stress when suitable) | Separate sub-agent (fresh context, not the implementer) runs objective functional tests and, when suitable, stress tests; makes no code edits and reports only measured results/evidence (commands, raw outputs, pass/fail, limits). If stress testing is unsuitable or not run, record "not tested"; never invent stress results | Tester is the implementer, reports claims without raw measurements, or invents stress results |
| Regression protection | Run existing/regression tests and previously working cases; any regression blocks acceptance and requires clean revert | Regression ignored or accepted despite regression |
| Concrete claims | Reviewer raises testable claims with file:line, observed behavior, log excerpt, and hypothesis | Vague opinion |
| Author response | Author responds independently first: agree or refute each point with evidence; state uncertainty; may challenge reviewer | Author merely defers or agrees without evidence |
| Smallest decisive check | If disagreement remains, run the smallest decisive check instead of settling by rank | Dispute settled by authority |
| Consensus record | Record issue, both sides evidence, agreed action, what remains unverified | Item closed without record |
| Unresolved items | Mark OPEN or BLOCKED, never PASS or fixed | Unresolved item marked pass |
| Verifier independence | Independent verifier reruns tests from documented command and inspects artifacts: `sha256sum <artifact>`, mtime, size, content | Verifier trusts worker output |
| Invalid review | Reject reviews that only say looks good, ignore the diff, accept an unrun test, or dismiss a claim without evidence; redo the review | Invalid review accepted |
| Item states | Classify every item as verified, tested with a stated caveat, or unverified | Collapsing caveats into verified |

#### Stage 5: Acceptance gates 1-8 (workflow policy)

Run in order; never skip because a worker said passed. These gates are
workflow instructions checked by the lead, not automatically enforced checks.
If any gate fails, send exact failing evidence (`file:line`, command, expected
result) to the owner, rework, and rerun gates from gate 1.

| Gate | Purpose | Commands or checks | Pass condition |
|---|---|---|---|
| 1 | State and ownership | `git status --short`; list every modified and untracked file | Only owned files changed; disjoint ownership; no unintended edits |
| 2 | Full diff review | `git diff`; read every changed source, script, or config file | No regressions, leftover debug code, unverified assumptions; prior fixes preserved |
| 3 | Independent build, test, lint | Project documented test/build/lint command, e.g. `<project test command>`; syntax checks for scripts/configs | 0 errors; warnings within project policy; error policy respected |
| 4 | Evidence audit | Recompute key metrics; `sha256sum <artifact>`; inspect mtime and size | Artifact identity matches raw data, not worker prose |
| 5 | Functional, regression, and stress when suitable | Separate fresh-context tester runs functional tests and, when suitable, stress tests; rerun existing/regression tests and previously working cases | Functional results measured and reported; stress results measured only if suitable, otherwise recorded "not tested"; new behavior passes and old cases still pass; any regression blocks acceptance |
| 6 | Failure and rollback | Trigger or inspect failure modes; confirm clean revert | Failures surface clearly; change can be reverted cleanly |
| 7 | Review consensus | Check every material review point | Every point closed or explicitly OPEN or BLOCKED |
| 8 | Acceptance | Verify consensus and gates 1-7 passed; lead commits, pushes, or merges only if authorized or part of stated task | Accepted with authorization respected; commit only after consensus and all gates pass |

#### Stage 6: Failed-fix and disagreement loop

| Step | Action | Rule |
|---|---|---|
| 1 | Stop stacking edits | Do not add another speculative change on top of a failed change |
| 2 | Return raw evidence | Send raw before/after evidence and exact test conditions to author | No paraphrased results |
| 3 | Author diagnosis | Author diagnoses with evidence and proposes keep, refine, revert, or one decisive check | Both sides agree before editing again |
| 4 | Apply agreed action | Keep, refine, or clean revert | No silent revert or patch-around by lead |
| 5 | Two failed rounds in same direction | Change the hypothesis or the measurement; do not iterate blindly in code | Direction or metric changes |
| 6 | Revert or mark experimental | Record what was tried, measured result, and why rejected | Failed attempt retained in log or report |
| 7 | Reopen closed items | Reopen whenever new data contradicts a previous conclusion | Previous conclusion withdrawn explicitly |

Churn postmortem: stop and fix the process when any of these appear — the same
artifact was rebuilt more than once without an approved design change, a version
or config value flip-flops, builds were killed mid-run, concurrent or stale
workers touched the same tree or device, or behavior depends on a boot-only
config value. Record the cause and the process fix (budget, design freeze,
offline check, stale-worker cleanup, reactive config) before continuing.

#### Stage 7: Model and cost routing

| Task class | Tier | Typical role | Verification requirement |
|---|---|---|---|
| Trivial docs, single-line, mechanical bounded edits or tests | Low-cost fast worker | Bulk execution | Deterministic checks or lead spot check |
| Bounded implementation, refactor, tests, focused investigation | Mid-tier worker | Implementation worker | Targeted tests plus independent review |
| Contract or architecture design, ambiguous root cause, security or concurrency, failed-fix diagnosis, conflict adjudication, high-risk acceptance | Strongest reasoning model | Lead, reviewer, or verifier | Fresh-context independent review plus reproducible checks |
| Bulk read-only recon, log extraction, summarization | Low-cost fast worker | Analyst, read-only | Raw evidence verified by lead or verifier |

| Principle | Required behavior |
|---|---|
| Strong design, cheaper execution | A strong design may be executed by cheaper workers once subtasks are well-specified and independently checked. |
| Final acceptance | Cheapest model never owns final acceptance for high-risk work; acceptance owner capability is at least the risk level; irreversible or high-blast-radius decisions need the strongest model or a human. |
| Reviewer independence | Fresh context; different model or family from the worker when feasible; same-model review only with fresh context plus deterministic tests, never as sole gate for high-risk changes. |
| Match model to task | Verify the chosen model supports required tool use, context size, and code reasoning before delegating. |
| Standing default model (ask once) | Record the user's standing default model once (in this environment `local/deepseek-v4.1-flash-1214`), then reuse it for workers/reviewers/respawns/escalations without re-asking every task. Ask only when no default is recorded yet, the user explicitly overrides it for a task, or the default is unavailable. Record the actual model in the delegation packet and report; never silently swap it. |
| Per-task selection | After user confirmation, use the per-task model override or spawn model option when supported; otherwise select per session/role as approved and state which model each worker and reviewer ran on. |
| Record routing | State provider, model, and version (plus cost or budget when known) for each role in the report and in any AI report relying on the output. |
| Escalation triggers | Two failed rounds, stall, budget hit, ownership-boundary violation, reported uncertainty, security or broad blast radius, or reviewer disagreement: ask the user to confirm the stronger model/tier, then escalate with fresh context rather than retrying the same cheap model (unless a model-change policy was pre-authorized). |
| Budget caps | Give each worker a token, tool, or time cap; track budget hits and stop at the cap; reserve strong models for contracts, high-risk review, hard failures, and decisive A/B checks; delegate bulk work to cheaper models. |
| No unsafe savings | Never trade correctness in acceptance or security gates for cost savings. |

#### Stage 8: Optional external side effects

| Safeguard | Required action | Stop condition |
|---|---|---|
| Explicit approval | Obtain user approval for the exact external action before acting | No approval: stop and ask |
| Target and state | Identify exact target and current state before acting; verify state after acting | Ambiguity or unexpected state: stop and report, do not retry blindly |
| Single authorized target | Act on one authorized target at a time; no bulk calls; no guessing | Multiple targets or guesswork: do not proceed |
| Credentials | Keep credentials and account configuration outside repository, logs, and skills; reference only through environment variables or external secret store | Secret would enter output: redact and stop |

#### Stage 9: Diagnostics and evidence commands

Generic commands to adapt to the project (placeholders use angle brackets and
contain no project-specific or personal paths):

| Need | Generic command | Expected evidence |
|---|---|---|
| Working tree state | `git status --short` | Only owned files modified or untracked |
| Full change review | `git diff`; `git diff --stat` for overview | Reviewed line by line |
| Baseline and versions | Record commit, version, and input/output identity before changes | Frozen comparison baseline |
| Artifact identity | `sha256sum <artifact>` | Matches recorded checksum from raw data |
| Project verification | `<project test command>` (documented build, test, lint, or syntax check) | 0 errors; warnings within policy |
| Log inspection | Read large logs in chunks with line ranges or bounded page sizes | Raw excerpt with location, no whole-log loops |
| Diff hygiene | `git diff --check` for whitespace errors before commit | Clean exit, no whitespace issues |

### Final report and handoff template

Every accepted task closes with a short report separating what was proven from
what was not. Use this template:

```text
Scope: <goal and boundaries>
Changed or created files: <exact locations>
Checks rerun: <command -> result, and who ran each>
Evidence locations: <raw logs, artifacts, measured values>
Verified: <items with reproducible proof>
Tested with caveat: <items run with stated limits or conditions>
Unverified: <items not run, assumptions, limits>
Residual risks: <known risks and rollback method>
Review: <issue -> lead evidence -> author response -> verdict>
Models used: <role -> provider/model/version, cost or budget when known>
External actions: <approved target, before/after state, or not applicable>
```

| Report state | Meaning | Required wording |
|---|---|---|
| Verified | A rerunnable command or inspected artifact proves the item | Command, result, and evidence location included |
| Tested with caveat | Run under stated conditions with limits | Explicit caveat and affected scope stated |
| Unverified | Not run, assumed, or blocked | Listed under unverified with reason |

What the workflow does not guarantee:

- Passing review and tests cannot prove absence of all defects; they reduce risk
  in proportion to coverage.
- The gate extension is not a sandbox. In strict mode it blocks the lead's
  `edit`/`write` at all times and blocks `bash`/`codemode` before the current
  user turn has a successful delegation, forcing read-only planning/contract and
  delegation first. It also enforces triaged `swarm_plan` with a plan-preview
  user feedback wait and an accepted `swarm_review` before `team_done`. In strict
  teams mode it additionally requires workers spawned with `planRequired:true`
  and explicit registered assignees for `delegate`/`task_assign`, but the
  companion plugin enforces only the initial per-worker plan mode; later
  out-of-plan/consequential actions rely on task instructions, worker-to-lead
  messaging/review and `swarm_review`, not a hard per-action sandbox, because
  the worker does not load this extension. The extension only intercepts the
  tool calls it registers; after a successful delegation `bash` is allowed for
  verification, and external writes, scripts and other tools are not covered, so
  it is workflow enforcement, not a sandbox, mechanical enforcement, or a
  semantic guarantee that plans, reviews or evidence are accurate or complete.
- Consensus and gate rules are workflow instructions, not mechanically proven
  compliance; the lead must still review evidence and rerun checks.
- Stress testing is independent only when suitable and actually run; when it
  is unsuitable or omitted, report "not tested" without inventing results.
- Any check not explicitly run is unverified; do not infer it from a worker
  summary or a related test.
- Assumptions about environment, versions, or tooling must be stated, not
  assumed silently.
- The workflow is optional; if a companion swarm plugin is unavailable, run the
  same stages with a single agent plus an independent reviewer/verifier and
  state that limitation in the report.

## Repository structure

```text
.
├── package.json                              # Pi package manifest
├── install.sh                                # one-click installer
├── extensions/swarm-workflow.ts              # always-on swarm gate extension
├── extensions/advisor.ts                     # explicit advisor command/tool
├── extensions/advisor-core.mjs               # pure advisor logic
├── extensions/engineering-discipline.ts      # file placement/module hard gate
├── extensions/engineering-discipline-core.mjs # pure placement-gate logic
├── tests/swarm-workflow.test.mjs             # extension tests (node --test)
├── tests/advisor-core.test.mjs               # advisor tests (node --test)
├── tests/engineering-discipline.test.mjs     # placement-gate tests
├── skills/reliable-swarm-workflow/SKILL.md   # the skill (English)
├── docs/advisor.md                           # advisor extension usage
├── docs/engineering-discipline.md            # placement-gate usage
├── docs/workflow.html                        # standalone visual guide
├── README.md
├── README.zh-CN.md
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

### Recommended: one-command install

This is the primary install path. Download the script first, then run it (this
avoids a `curl ... | sh` pipeline hiding a fetch failure behind a zero shell
exit code):

```sh
curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
```

`install.sh` installs the two Pi packages separately:

1. the workflow package `git:github.com/super617/pi-develop-skill`;
2. the companion plugin `npm:@tmustier/pi-agent-teams` (defaulting to version
   `@0.5.5` only when it is not already installed).

If the companion plugin is already installed standalone, the script keeps that
existing install and avoids adding a duplicate; an existing version may differ
from `0.5.5` and is not upgraded or forced to `0.5.5`. When no plugin is
installed, the script installs `npm:@tmustier/pi-agent-teams@0.5.5` by default.
The script needs no `sudo`, prints no credentials, is safe to re-run, and prints
`pi list` at the end.
`pi install` writes package declarations to `~/.pi/agent/settings.json`.

Some networks block `raw.githubusercontent.com` (for example, via a DNS
sinkhole). If the download fails, run the two package installs manually:

```sh
pi install git:github.com/super617/pi-develop-skill
pi install npm:@tmustier/pi-agent-teams
pi list
```

A direct `pi install git:github.com/super617/pi-develop-skill` installs only the
workflow package; it does not install the companion plugin automatically. The
existing standalone `pi install npm:@tmustier/pi-agent-teams` command remains
supported.

### For AI agents (one-click)

When a user provides the GitHub URL `https://github.com/super617/pi-develop-skill`
and asks to install it:

1. Run the one-command install (download the script first, then run it):

   ```sh
   curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
   ```

2. If the raw download fails, run both package installs manually:
   `pi install git:github.com/super617/pi-develop-skill` and
   `pi install npm:@tmustier/pi-agent-teams`.
3. If `pi` is missing, locate it in the common paths above and add it to
   `PATH`, or run the downloaded `install.sh` (it checks common locations and
   reports a clear error; never use `sudo`).
4. Verify with `pi list` that both the workflow package and
   `@tmustier/pi-agent-teams` are listed. Tell the user to open a new Pi session
   (or run `/reload`), check `/swarm-gate` status, and verify `/team id`,
   `/swarm`, and the `teams` tool.
5. Do not claim that `pi install git:...` installs the companion plugin
   automatically; the plugin is a separate Pi package. If an existing standalone
   plugin install is kept, do not add a duplicate, and do not claim the script
   installed or forced version `0.5.5`.

Note: the revised two-package installer is pre-release and has not been
smoke-tested on macOS.

### Installer details and local testing

The script locates `pi` in `PATH` or common locations
(`$HOME/.npm-global/bin/pi`, `$HOME/.local/bin/pi`, `/opt/homebrew/bin/pi`,
`/usr/local/bin/pi`). Set `PI_BIN=/path/to/pi` to override. To test the
workflow package against a local checkout, override its source:

```sh
PI_DEVELOP_SKILL_SOURCE=/path/to/pi-develop-skill \
sh install.sh
```

## Companion swarm plugin

The workflow works with any agent or multi-agent setup. For Pi, the companion
plugin [`@tmustier/pi-agent-teams`](https://github.com/tmustier/pi-agent-teams)
is a separate Pi package; this package's manifest does not declare it as a
dependency or pin its version. The one-command installer installs it alongside
the workflow package when it is not already present, defaulting to
`npm:@tmustier/pi-agent-teams@0.5.5`; or install it standalone with
`pi install npm:@tmustier/pi-agent-teams`. An existing standalone install is
kept as-is (it may be a different version) and is not duplicated or upgraded.
It provides the runtime primitives used by the examples:

- shared task list with statuses and dependencies;
- teammate sessions, direct messages, broadcast, and graceful lifecycle control;
- the `teams` tool and `/swarm` command for agent-driven delegation;
- optional git worktrees and session branching for isolated teammates.

The previous package install flow was exercised on Linux and on macOS arm64
(Pi 0.73.1 with plugin 0.5.6 from npm). The revised two-package installer is
pre-release and has not been smoke-tested on macOS.

Verify the plugin inside a Pi session:

- `/team id` prints the current team info, confirming the plugin is loaded;
- `/swarm` (optionally `/swarm <task>`) starts a coordinated team;
- an agent can call the `teams` tool to delegate and manage tasks.

If the package manager cannot fetch or load `@tmustier/pi-agent-teams`, keep
the skill and use a single agent plus an independent reviewer/verifier instead;
state that limitation in the handoff report.

## Always-on swarm gate extension

This package bundles `extensions/swarm-workflow.ts`, an always-on Pi extension
that injects the swarm workflow rules into the system prompt without relying on
skill auto-triggering. It is a tool-call gate and reminder, not a sandbox or a
mechanical proof of compliance.

- `strict` (default): blocks the lead's `edit`/`write` tool calls throughout the
  task, not just before delegation. It also counts substantive execution
  (`bash`/`codemode`/`ctx_execute`/`ctx_batch`): before the first successful
  `delegate`/`task_assign` via `teams` in the current user turn it allows at
  most `preDelegateBudget` calls (default 3; `0` restores the immediate block),
  then blocks further substantive calls so the lead delegates or explains to
  the user. The lead coordinates rather than implements and reports progress
  milestones (verified / unverified / next step). Before
  delegating, the lead must call `swarm_plan` with a required severity triage
  (`trivial`/`small`/`medium`/`large`), triage rationale, restated task summary,
  goal, steps and acceptance checks. Plans are informational: routine in-scope
  investigation, reversible edits, tests, plan/progress updates, delegation and
  in-scope replans proceed without a user approval turn. Human, queued and
  extension/synthetic messages are never parsed to infer authorization and do
  not reset recorded plan/delegation/review state; `/swarm-approve` only explains
  the policy and grants no authorization. The narrow prompt policy asks the user
  only when not already explicitly authorized for commit/push/PR, unrecoverable
  board risk or physical intervention, or clearly new scope; honor authorization
  already stated in the request. No regex or command classifier gates
  commit/push, `sudo`, remote or device commands; the extension is a workflow
  guard/reminder, not a sandbox, security boundary or proof of user intent.
  Strict teams mode also forces every worker to
  be spawned with `planRequired:true`: `member_spawn` without it is blocked, and
  `delegate`/`task_assign` are blocked unless every task has an explicit
  assignee already spawned in plan-required mode (no auto-spawn fallback via
  `delegate`). Workers stay read-only until the lead reviews each worker's
  `plan_approval_request` and sends `plan_approve` or `plan_reject` to
  consensus; use `team_message` for clarification, and list allowed scope plus
  any out-of-plan/consequential side-effect action needing lead approval in task
  packets. After delegation `bash` is allowed for verification while
  `edit`/`write` stay blocked, and `teams` `team_done` is blocked until a
  `swarm_review` call with judgment `accept` records the lead's review of worker,
  result summary, concrete evidence and rationale. It is still not a sandbox:
  after delegation `bash` can write files and external writes are not covered,
  so the lead must follow the policy. The companion plugin enforces the initial
  plan mode per worker only; later out-of-plan/consequential actions rely on
  task instructions, `team_message`/lead review and `swarm_review`, not a hard
  per-action sandbox, because the worker does not load this extension. It also
  emits an advisory reminder when edits are not followed by a successful `bash`
  check, a review reminder at task end if a delegation has no accepted review,
  and a teardown reminder while teammates are online or tasks are in progress
  (stale pending-only tasks with all workers offline do not force a turn).
  This is workflow enforcement, not a semantic guarantee that plans, feedback or
  reviews are accurate.
  The observational `swarm_progress` tool accepts structured `verified` and
  `unverified` string lists, `nextStep`, and optional `summary`/`taskId`
  (`additionalProperties:false`). Use it for same-scope execution updates
  instead of re-planning; it is concurrency-safe and never modifies plans,
  authorization, delegation, reviews, progress counters or gates, or approves
  anything. Plan changes are reported informationally (`planChanged`) and never
  create a blanket approval wait; model compliance with the prompt is not
  guaranteed.
- `warn`: never blocks, still tracks delegation/edit state and emits the
  reminder.
- `off`: disables the prompt section and all gate behavior.

After a configurable number of non-`teams` tool calls (default 10), the
extension queues an advisory re-anchor reminder to re-evaluate remaining work
against the user request, update the plan/task list, and delegate the next step
instead of editing as lead. Set the interval with `PI_SWARM_REANCHOR_INTERVAL`
or `reanchorInterval` in `<agentDir>/swarm-workflow.json`.

Substantive calls are also counted per user turn (reset on a new user turn and
on successful delegation). At `progressInterval` (default 10) the extension
injects a concise progress-summary reminder; `progressGrace` (default 3) more
calls are allowed, then the next substantive call is hard-blocked and the
progress gate latches for the rest of the assistant parallel batch in
interactive strict mode. The latch clears only when an assistant message with
progress text is emitted, on delegation, or on a human turn, resetting the
counter so the next milestone re-arms without another user turn. Set
`PI_SWARM_PROGRESS_INTERVAL` / `progressInterval` to `0` to disable, and
`PI_SWARM_PROGRESS_GRACE` / `progressGrace` to tune the grace calls. Solo/Multica
and warn modes only remind, never hard-block.

`swarm_plan` also accepts optional `stopCondition`, `expensiveOps` (string or
string array, e.g. `build: max 1`, `flash: max 1`) and `preBuildChecks` (string
or string array) fields; they are shown in the plan preview/details and stay
optional for backward compatibility. Prompt rules added to the interactive and
solo sections require a declared budget (`expensiveOps`) and `preBuildChecks`
for expensive/side-effecting operations, design freeze and plan approval before
the first build, offline validation first (unit tests, self-test matrix,
`bash -n`, `systemd-analyze verify`), never rebuilding/reflashing per tweak,
returning a failed build/verification to offline validation and reporting,
explicit user approval before exceeding the budget, and checking packaging
couplings (version bumps, prebuilt dependencies, full-rebuild triggers) before
building. They also require one active writer per tree/device, killing or
suspending old workers and checking no stray build processes remain before
handoff, treating first-run/first-boot defaults as transitional (make
setup-dependent behavior react to later config changes and test before-setup and
after-setup states), and stopping when `stopCondition` is met or the budget is
exhausted while reporting verified vs unverified.

`staleWorkerGuard` (boolean, default `true`; env `PI_SWARM_STALE_WORKER_GUARD`
with `0`/`false`/`off` to disable and `1`/`true`/`on` to enable; JSON key
`staleWorkerGuard`; shown in `/swarm-gate` status): in strict mode, on teams
`delegate`/`task_assign`/`member_spawn`, if the session team has online
worker(s) with no `in_progress` task that this call does not target, the call
is blocked with a message naming them and instructing
`member_shutdown`/`member_kill`/`team_done` first. Targeting the idle worker is
allowed, and workers with an `in_progress` task (parallel work) are allowed;
it can be disabled via env/file, and warn mode notifies without blocking.

Before settling, the extension also reads the current session's team state
from `<agentDir>/teams/<sessionId>`. If any teammate is still online or any
task is in progress, it appends one reminder to verify `member_status`
and close the team with `teams({action:"team_done"})` (use `all:true` only to
force past in-progress tasks), so the lead does not finish with live
sub-agents. `/team cleanup` is only for removing the team directory/worktrees.

Change the session mode with `/swarm-gate` (status) or
`/swarm-gate strict|warn|off`. Configuration precedence is session command >
environment (`PI_SWARM_GATE_MODE`, `PI_SWARM_DEFAULT_MODEL`,
`PI_SWARM_REANCHOR_INTERVAL`, `PI_SWARM_PRE_DELEGATE_BUDGET`,
`PI_SWARM_PROGRESS_INTERVAL`, `PI_SWARM_PROGRESS_GRACE`,
`PI_SWARM_STALE_WORKER_GUARD`) > optional JSON file
`<agentDir>/swarm-workflow.json` (`mode`, `defaultModel`, `reanchorInterval`,
`preDelegateBudget`, `progressInterval`, `progressGrace`, `staleWorkerGuard`) >
default (`strict`, no default model, 10-call re-anchor interval, 3-call
pre-delegation budget, 10-call progress interval with 3 grace calls,
`staleWorkerGuard` true). `<agentDir>`
defaults to `~/.pi/agent` and honors `PI_CODING_AGENT_DIR`. The extension file
imports only host types and Node builtins. The companion plugin is a separate
Pi package installed by `install.sh` or `pi install npm:@tmustier/pi-agent-teams`;
tests run with `npm test` (`node --test`).

### Multica solo mode

When the session looks like a Multica workspace agent — any of
`MULTICA_TASK_ID`, `MULTICA_AGENT_ID`, `MULTICA_CLI_PATH`,
`MULTICA_TASK_ENV_FILE` set, `.multica/daemon_task_context.json` in the run
cwd, `MULTICA-RUNTIME` in the workdir `AGENTS.md`, or a prompt matching
`local coding agent for a Multica workspace` — and the `teams` tool is
unavailable, `strict` mode switches to solo instead of dead-blocking:

- The prompt section becomes a solo variant: no sub-agents, do the work
yourself after planning, verify with real commands, report verified vs
unverified, and do not create child issues just to satisfy the workflow.
- `swarm_plan` and `swarm_review` tools are registered. `swarm_plan` requires
`severity` (`trivial`/`small`/`medium`/`large`), `triageRationale`,
`taskSummary`, `goal`, `steps`, and `acceptance` (optional `nonGoals`,
`stopCondition`, `expensiveOps`, `preBuildChecks`). In strict
mode `read` and read-only Multica issue inspection bash (`multica issue
get|comment list|children|runs|run-messages|timeline|list`, including
`$MULTICA_CLI_PATH`) are allowed before planning; `edit`/`write`/`codemode` and
other bash are blocked with a `call swarm_plan first` reason. A valid
`swarm_plan` call unlocks the turn; an invalid call does not, and a new user
turn re-locks. Solo mode remains plan-first but does not need the teams
plan-preview user feedback wait.
- When `teams` is available, or outside Multica, the existing strict prompt
and gate are unchanged. `warn` and `off` are unchanged.

## Advisor extension

The package also ships an explicit-call advisor extension for on-demand review
opinions. It never runs automatically: `/advisor ask` and the opt-in
`advisor_ask` tool require per-call confirmation, the tool is disabled by
default, defaults are session-only, and no Pi config files are written. Model
listing reflects configured credentials only, not reachability or inference.

```text
/advisor list
/advisor set <provider/model>
/advisor clear
/advisor ask [--model provider/model] <prompt>
/advisor enable-tool | disable-tool
```

Install or update with `pi install git:github.com/super617/pi-develop-skill`
(or pin a branch/commit with `@<ref>` when the change is not on `main` yet),
then start a new session or run `/reload`. See
[docs/advisor.md](docs/advisor.md) for details, safety limits, and tests.

## Engineering discipline extension

The package also ships an always-on engineering discipline gate with highest
prompt priority. Before `edit`/`write`, the session must read an existing
placement convention (`AGENTS.md`, `README.md`, `docs/*.md`, skills, etc.) or
bootstrap one when none exists. Creating a new file additionally requires a
`placement_check` call naming the path, purpose, owner, and reason so file
placement and module boundaries are explicit. The gate is a policy guard, not a
sandbox, and blocks only `edit`/`write`; arbitrary writes through `bash` remain
out of scope.

```text
/engineering-discipline [status|on|off]
```

Set `PI_ENGINEERING_DISCIPLINE=off` (or `0`) to disable it. See
[docs/engineering-discipline.md](docs/engineering-discipline.md) for the full
rule table, `placement_check` fields, and limits.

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
> verify it.

An agent following this instruction should:

1. Run the one-command install:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/super617/pi-develop-skill/main/install.sh -o /tmp/pi-develop-skill-install.sh && sh /tmp/pi-develop-skill-install.sh
   ```

   If the raw download fails, run both package installs manually:
   `pi install git:github.com/super617/pi-develop-skill` and
   `pi install npm:@tmustier/pi-agent-teams`.

2. Confirm both the workflow package and `@tmustier/pi-agent-teams` appear in
   the `pi list` output and that the skill file is installed under the Pi agent
   directory. The companion plugin is a separate Pi package; a direct
   `pi install git:...` does not install it automatically.
3. In a Pi session, verify the bundle is loaded: an agent can call the `teams`
   tool, `/swarm` is available, and `/swarm-gate` reports status. Open a new
   session (or run `/reload`) after installation.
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
