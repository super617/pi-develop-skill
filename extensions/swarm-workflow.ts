import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type GateMode = "strict" | "warn" | "off";

interface SwarmConfig {
	mode: GateMode;
	defaultModel?: string;
	reanchorInterval: number;
	preDelegateBudget: number;
	progressInterval: number;
	progressGrace: number;
	staleWorkerGuard: boolean;
}

const MODES: GateMode[] = ["strict", "warn", "off"];
const SEVERITIES = ["trivial", "small", "medium", "large"];
const JUDGMENTS = ["accept", "rework", "escalate"];
const DEFAULT_MODE: GateMode = "strict";
const DEFAULT_REANCHOR_INTERVAL = 10;
const DEFAULT_PRE_DELEGATE_BUDGET = 3;
const DEFAULT_PROGRESS_INTERVAL = 10;
const DEFAULT_PROGRESS_GRACE = 3;
const DEFAULT_STALE_WORKER_GUARD = true;
const STALE_GUARD_ACTIONS = new Set(["delegate", "task_assign", "member_spawn"]);
const GATE_TOOLS = new Set(["edit", "write"]);
const SUBSTANTIVE_TOOLS = new Set(["bash", "codemode", "ctx_execute", "ctx_batch"]);
const DELEGATE_ACTIONS = new Set(["delegate", "task_assign"]);
const REANCHOR_TEXT =
	"Swarm workflow re-anchor: stop doing implementation yourself. Re-evaluate the remaining work against the user request, " +
	"update the plan/split and plan/contract baseline and task list, delegate the next unit to a sub-agent via the `teams` tool, " +
	"and keep the lead role for review, consensus, functional/stress tests, and verification. " +
	"In strict mode edit/write and pre-delegation bash/codemode are blocked; delegate instead, or ask the user before using /swarm-gate warn|off.";
const REANCHOR_SOLO_TEXT =
	"Swarm workflow re-anchor (multica solo): re-evaluate the remaining work against the user request, update your swarm_plan " +
	"if needed, and continue executing solo with real verification commands. Report verified vs unverified; never claim unmeasured results.";
const MULTICA_ENV_MARKERS = ["MULTICA_TASK_ID", "MULTICA_AGENT_ID", "MULTICA_CLI_PATH", "MULTICA_TASK_ENV_FILE"];
const MULTICA_PROMPT_RE = /local coding agent for a Multica workspace/i;
const MULTICA_BOOTSTRAP_RE =
	/^\s*(?:multica|"\$(?:\{MULTICA_CLI_PATH\}|MULTICA_CLI_PATH)"|\$(?:\{MULTICA_CLI_PATH\}|MULTICA_CLI_PATH))\s+issue\s+(?:get|list|children|runs|run-messages|timeline|comment\s+(?:list|--help)|--help)(?:\s|$)/;
const MULTICA_BOOTSTRAP_UNSAFE_RE = /[;&|`<>]|\$\(|[\r\n\u0000-\u001f]/;

function parseInterval(value: unknown): number | undefined {
	const num = typeof value === "string" ? Number(value.trim()) : typeof value === "number" ? value : NaN;
	if (!Number.isFinite(num)) return undefined;
	const n = Math.floor(num);
	return n > 0 ? n : undefined;
}

function parseNonNegativeInt(value: unknown): number | undefined {
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!trimmed) return undefined;
		value = Number(trimmed);
	}
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
	const n = Math.floor(value);
	return n >= 0 ? n : undefined;
}

function parseMode(value: unknown): GateMode | undefined {
	if (typeof value !== "string") return undefined;
	const normalized = value.trim().toLowerCase();
	return (MODES as string[]).includes(normalized) ? (normalized as GateMode) : undefined;
}

function parseBooleanFlag(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (typeof value !== "string") return undefined;
	const normalized = value.trim().toLowerCase();
	if (normalized === "1" || normalized === "true" || normalized === "on") return true;
	if (normalized === "0" || normalized === "false" || normalized === "off") return false;
	return undefined;
}

function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR?.trim() || join(homedir(), ".pi", "agent");
}

function loadFileConfig(): Partial<SwarmConfig> {
	try {
		const raw = readFileSync(join(agentDir(), "swarm-workflow.json"), "utf8");
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const mode = parseMode(parsed.mode);
		const defaultModel =
			typeof parsed.defaultModel === "string" && parsed.defaultModel.trim()
				? parsed.defaultModel.trim()
				: undefined;
		const reanchorInterval = parseInterval(parsed.reanchorInterval ?? parsed.reanchorEvery);
		return {
			mode,
			defaultModel,
			reanchorInterval,
			preDelegateBudget: parseNonNegativeInt(parsed.preDelegateBudget),
			progressInterval: parseNonNegativeInt(parsed.progressInterval),
			progressGrace: parseNonNegativeInt(parsed.progressGrace),
			staleWorkerGuard: parseBooleanFlag(parsed.staleWorkerGuard),
		};
	} catch {
		return {};
	}
}

function loadConfig(): SwarmConfig {
	const file = loadFileConfig();
	const mode =
		parseMode(process.env.PI_SWARM_GATE_MODE) ?? file.mode ?? DEFAULT_MODE;
	const envModel = process.env.PI_SWARM_DEFAULT_MODEL?.trim();
	const defaultModel = envModel || file.defaultModel || undefined;
	const reanchorInterval =
		parseInterval(process.env.PI_SWARM_REANCHOR_INTERVAL) ??
		parseInterval(process.env.PI_SWARM_REANCHOR_EVERY) ??
		file.reanchorInterval ??
		DEFAULT_REANCHOR_INTERVAL;
	const preDelegateBudget =
		parseNonNegativeInt(process.env.PI_SWARM_PRE_DELEGATE_BUDGET) ??
		file.preDelegateBudget ??
		DEFAULT_PRE_DELEGATE_BUDGET;
	const progressInterval =
		parseNonNegativeInt(process.env.PI_SWARM_PROGRESS_INTERVAL) ??
		file.progressInterval ??
		DEFAULT_PROGRESS_INTERVAL;
	const progressGrace =
		parseNonNegativeInt(process.env.PI_SWARM_PROGRESS_GRACE) ??
		file.progressGrace ??
		DEFAULT_PROGRESS_GRACE;
	const staleWorkerGuard =
		parseBooleanFlag(process.env.PI_SWARM_STALE_WORKER_GUARD) ??
		file.staleWorkerGuard ??
		DEFAULT_STALE_WORKER_GUARD;
	return { mode, defaultModel, reanchorInterval, preDelegateBudget, progressInterval, progressGrace, staleWorkerGuard };
}

function buildPromptSection(defaultModel?: string): string {
	const modelLine = defaultModel
		? `Default delegation model: use \`${defaultModel}\` for delegations unless the user specifies another.`
		: "Default delegation model: use the user's standing default model; if none is recorded, ask once and reuse it.";
	return [
		"## Swarm workflow (mandatory, always on)",
		"These rules apply to every task, including pure Q&A.",
		"1. Evaluate and decompose requirements; write a plan/contract before editing (goal/non-goals, owned/forbidden files, acceptance checks, budget): first call `swarm_plan` with severity triage (trivial|small|medium|large), triageRationale, restated taskSummary, steps, acceptance. Share the plan preview; routine work in the current request's scope—investigation, reversible edits, tests, plan/progress updates and delegation—and in-scope replans proceed without another user approval turn. Ask the user only when not already explicitly authorized for: commits/pushes/PRs, operations risking an unrecoverable board or needing physical intervention, or clearly new scope. Honor explicit authorization already stated in the current request (for example an authorized commit/push) and do not re-ask; when scope or authorization is unclear, state the assumption conservatively. Agent/worker plan approvals and independent review remain required. Use the observational `swarm_progress` tool (verified/unverified/nextStep) for same-scope updates; it never approves, unlocks, or mutates state. This guard is policy/reminder only, not a sandbox, security boundary, or proof of user intent; model compliance is not guaranteed. Pure Q&A still evaluates before answering; only trivial answers skip a team; never self-certify results.",
		"2. Iron rule: independent tasks (e.g. debugging, verification, install checks) MUST be parallel-delegated to separate sub-agents; the lead coordinates rather than implements; the lead MUST NOT execute them itself — only read-only planning/contract work and post-delivery diff review/acceptance verification, plus lightweight read-only checks within the pre-delegation budget. In strict mode lead `edit`/`write` stays blocked at all times, even after delegation; `bash`/`codemode`/`ctx_execute`/`ctx_batch` are blocked before delegation after the configured budget (default 3; 0 blocks immediately), and external writes are not covered (workflow guard, not a sandbox or security boundary). Use /swarm-gate warn|off only if the user explicitly asks to override.",
		"3. Lead and implementing sub-agent discuss disagreements with static analysis (source/diff/type checks, no speculation) and reach consensus before implementing changes. Mark unresolved items OPEN or BLOCKED; never resolve by rank.",
		"4. " + modelLine,
		"5. Every delegation packet must contain: goal and non-goals; owned files and forbidden files/actions; read-first references; deliverable paths; verification commands and stop condition; tool-call budget; and a final-message limit.",
		"6. Stale-task hygiene and teardown: close completed/obsolete tasks; verify worker active task ids with `member_status`. Before the final answer, if any teammate is online, call `teams` action `team_done` (use all:true only to force past in-progress tasks). Never leave workers online; use `/team cleanup` only when removing the team directory or worktrees; it does not replace `team_done`.",
		"7. After implementation, a SEPARATE sub-agent (fresh context, not the implementer) runs objective functional tests AND stress tests. It makes no code edits and reports ONLY measured results/evidence: commands, raw outputs, pass/fail, and limits.",
		"8. Strictly preserve existing functionality: run existing/regression tests and previously working cases. Any regression blocks acceptance; revert cleanly on failure.",
		"9. The lead verifies evidence and reruns key checks; commit only after consensus and all gates pass (only when authorized or part of the task). Report progress at milestones (verified facts / unverified / next step) and do not silently chain many tool calls; report verified vs unverified items and models used; never claim unmeasured results.",
		"10. After each worker reports, call `swarm_review` with worker, result summary, raw evidence, accept/rework/escalate judgment and rationale before team_done or the final answer.",
		"11. Strict teams mode: spawn workers only with `teams({action:\"member_spawn\", name:\"...\", planRequired:true})` and delegate tasks only with explicit registered assignees. Wait for each worker's `plan_approval_request`, review the plan, and call `plan_approve` or `plan_reject` until consensus; workers stay read-only until approved. Workers message the lead via `team_message` for clarification; task packets list allowed scope and any out-of-plan/consequential side-effect action that must be messaged to the lead and agreed before execution.",
		"12. If the `teams` tool is absent from the available tools, tell the user delegation is unavailable instead of doing the work yourself.",
		"13. Expensive/side-effecting ops (builds, flashes, deploys, long test suites, package rebuilds): declare a budget in `swarm_plan` (`expensiveOps` e.g. `build: max 1`, `flash: max 1`) and `preBuildChecks`; freeze the design and run offline checks (unit tests, self-test matrix, static checks such as `bash -n` / `systemd-analyze verify`) before expensive builds; no plan approval turn is required for routine builds and tests; never rebuild/reflash per small tweak; if a build/verify fails, go back to offline validation and report instead of starting another cycle; stop at the budget and report verified/unverified; check packaging couplings (version bumps, prebuilt deps, full-rebuild triggers) before building; commit/push/PR and board-unrecoverable or physical-intervention actions need explicit user authorization when not already granted; ordinary in-scope builds, tests and mundane remote operations do not.",
		"14. One active writer per tree/device: before handoff kill/suspend old workers and verify no stray build processes remain; never start a build if another worker or process may still be running one. Stale idle online workers are blocked from new spawns/delegations until shut down (member_shutdown/member_kill) or the team is closed (team_done).",
		"15. First-run/first-boot state: defaults are transitional; if behavior depends on setup (timezone/locale/account/region), make it react to later config changes (watcher/trigger) and test both before-setup and after-setup states. Call out boot-only logic as a risk.",
		"16. Stop condition: when the plan's `stopCondition` is met or an expensive budget is exhausted, stop and report verified/unverified instead of looping.",
	].join("\n");
}

function buildSoloPromptSection(defaultModel?: string): string {
	const lines = [
		"## Swarm workflow (mandatory, always on — multica solo mode)",
		"This run is a Multica workspace without the `teams` tool: no sub-agents are available. Do the work yourself after planning.",
		"1. Before any edit/write/codemode or non-bootstrap bash, decompose the task by calling `swarm_plan` with required severity (trivial|small|medium|large), triageRationale, taskSummary, a non-empty goal, steps, and acceptance checks (optional non-goals).",
		"   Read-only multica issue inspection commands (`multica issue get`, `comment list`, `children`, `runs`, `timeline`, etc.) are allowed before planning; all other bash and edit/write/codemode are blocked until `swarm_plan` succeeds.",
		"2. Keep the plan grounded in the issue and repository; read files before writing.",
		"3. Execute the plan solo with real commands; verify with functional, stress, and regression checks you run yourself. Routine in-scope investigation, reversible edits, tests, plan/progress updates and mundane remote operations need no additional user approval. Ask the user only when not already explicitly authorized for commit/push/PR, unrecoverable board risk or physical intervention, or clearly new scope; honor authorization already stated in the request and state assumptions conservatively.",
		"4. Report progress at milestones using `swarm_progress` (verified/unverified/nextStep) for same-scope updates instead of re-planning; it is observational only and never approves or unlocks. Solo/multica only reminds, never hard-blocks.",
		"5. Report verified vs unverified items and any limits; never claim unmeasured results.",
		"6. Do not create child issues just to satisfy this workflow; follow multica-platform skill rules if applicable and split only when its sub-issue criteria are met.",
		"7. Expensive/side-effecting ops (builds, flashes, deploys, long test suites, package rebuilds): declare a budget in `swarm_plan` (`expensiveOps` e.g. `build: max 1`, `flash: max 1`) and `preBuildChecks`; freeze the design and run offline checks (unit tests, self-test matrix, static checks such as `bash -n` / `systemd-analyze verify`) before expensive builds; no plan approval turn is required for routine builds and tests; never rebuild/reflash per small tweak; if a build/verify fails, go back to offline validation and report instead of starting another cycle; stop at the budget and report verified/unverified; check packaging couplings (version bumps, prebuilt deps, full-rebuild triggers) before building; commit/push/PR and board-unrecoverable or physical-intervention actions need explicit user authorization when not already granted; ordinary in-scope builds, tests and mundane remote operations do not.",
		"8. One active writer per tree/device: before handoff kill/suspend old workers and verify no stray build processes remain; never start a build if another worker or process may still be running one.",
		"9. First-run/first-boot state: defaults are transitional; if behavior depends on setup (timezone/locale/account/region), make it react to later config changes (watcher/trigger) and test both before-setup and after-setup states. Call out boot-only logic as a risk.",
		"10. Stop condition: when the plan's `stopCondition` is met or an expensive budget is exhausted, stop and report verified/unverified instead of looping.",
	];
	if (defaultModel) lines.push(`11. Default model hint: use \`${defaultModel}\` unless the user specifies another.`);
	lines.push("Use /swarm-gate warn|off only if the user explicitly asks to override.");
	return lines.join("\n");
}

function multicaCwd(event: any, ctx: any): string {
	const fromEvent = event?.systemPromptOptions?.cwd;
	if (typeof fromEvent === "string" && fromEvent) return fromEvent;
	if (typeof ctx?.cwd === "string" && ctx.cwd) return ctx.cwd;
	return process.cwd();
}

function hasMulticaMarkers(cwd: string, promptText?: string): boolean {
	for (const key of MULTICA_ENV_MARKERS) {
		const value = process.env[key];
		if (typeof value === "string" && value.trim().length > 0) return true;
	}
	if (typeof promptText === "string" && MULTICA_PROMPT_RE.test(promptText)) return true;
	try {
		if (existsSync(join(cwd, ".multica", "daemon_task_context.json"))) return true;
		const agentsPath = join(cwd, "AGENTS.md");
		if (existsSync(agentsPath) && readFileSync(agentsPath, "utf8").includes("MULTICA-RUNTIME")) return true;
	} catch {
		// Ignore unreadable marker files.
	}
	return false;
}

function isBootstrapMulticaCommand(input: unknown): boolean {
	const command =
		typeof (input as any)?.command === "string" ? ((input as any).command as string).trim() : "";
	if (!command) return false;
	if (MULTICA_BOOTSTRAP_UNSAFE_RE.test(command)) return false;
	return MULTICA_BOOTSTRAP_RE.test(command);
}

function normalizeNonEmptyList(value: unknown): string[] | undefined {
	if (!Array.isArray(value) || value.length < 1) return undefined;
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string" || !item.trim()) return undefined;
		out.push(item.trim());
	}
	return out;
}

function notify(ctx: any, message: string, level: "info" | "warning" = "info"): void {
	try {
		if (ctx?.ui && typeof ctx.ui.notify === "function") {
			ctx.ui.notify(message, level);
			return;
		}
	} catch {
		// Ignore UI errors in headless modes.
	}
	console.log(message);
}

function normalizeTeamsAction(action: unknown): string {
	return typeof action === "string" && action.trim().length > 0 ? action.trim() : "delegate";
}

function hasNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function sanitizeWorkerName(value: unknown): string {
	if (typeof value !== "string") return "";
	return value.trim().replace(/[^a-zA-Z0-9_-]/g, "-");
}

function isSuccessfulMemberSpawn(
	event: any,
	action: string | undefined,
	planRequired: boolean,
	teamsAvailable: boolean,
): boolean {
	if (!teamsAvailable || action !== "member_spawn" || planRequired !== true) return false;
	const rawResult = event?.result ?? {};
	const nestedResult = rawResult?.result;
	if (event?.isError || rawResult?.isError || nestedResult?.isError) return false;
	const details = rawResult?.details ?? nestedResult?.details;
	if (!details || typeof details !== "object" || Array.isArray(details)) return false;
	if (details.error || details.alreadyRunning) return false;
	if (details.action !== action) return false;
	return hasNonEmptyString(details.teamId) && hasNonEmptyString(details.name);
}

function hasId(value: unknown): boolean {
	return hasNonEmptyString(value) || (typeof value === "number" && Number.isFinite(value));
}

function isSuccessfulDelegate(event: any, action: string | undefined, teamsAvailable: boolean): boolean {
	if (!teamsAvailable) return false;
	if (!action || !DELEGATE_ACTIONS.has(action)) return false;
	const rawResult = event?.result ?? {};
	const nestedResult = rawResult?.result;
	if (event?.isError || rawResult?.isError || nestedResult?.isError) return false;
	const details = rawResult?.details ?? nestedResult?.details;
	if (!details || typeof details !== "object" || Array.isArray(details)) return false;
	if (details.error) return false;
	if (details.action !== action) return false;
	if (!hasNonEmptyString(details.teamId) || !hasNonEmptyString(details.taskListId)) return false;
	if (action === "delegate") {
		const assignments = details.assignments;
		return (
			Array.isArray(assignments) &&
			assignments.some((entry: any) => entry && hasId(entry.taskId) && hasNonEmptyString(entry.assignee))
		);
	}
	return hasId(details.taskId) && hasNonEmptyString(details.assignee);
}

function hasUnresolvedToolCalls(messages: any[]): boolean {
	let lastUserIndex = -1;
	for (let i = 0; i < messages.length; i += 1) {
		const message = messages[i];
		if (message && typeof message === "object" && message.role === "user") lastUserIndex = i;
	}
	let lastBatchIndex = -1;
	let batchIds: string[] = [];
	for (let i = lastUserIndex + 1; i < messages.length; i += 1) {
		const message = messages[i];
		if (!message || typeof message !== "object" || message.role !== "assistant" || !Array.isArray(message.content)) continue;
		const ids = message.content
			.filter((block: any) => block?.type === "toolCall" && block.id)
			.map((block: any) => String(block.id));
		if (ids.length > 0) {
			lastBatchIndex = i;
			batchIds = ids;
		}
	}
	if (lastBatchIndex < 0) return false;
	const resolved = new Set<string>();
	for (let i = lastBatchIndex + 1; i < messages.length; i += 1) {
		const message = messages[i];
		if (message && typeof message === "object" && message.role === "toolResult" && message.toolCallId) {
			resolved.add(String(message.toolCallId));
		}
	}
	return batchIds.some((id) => !resolved.has(id));
}

interface PlanRecord {
	severity: string;
	triageRationale: string;
	taskSummary: string;
	goal: string;
	steps: string[];
	acceptance: string[];
	nonGoals: string[];
	stopCondition?: string;
	expensiveOps: string[];
	preBuildChecks: string[];
}

function planFingerprint(plan: PlanRecord): string {
	return JSON.stringify({
		severity: plan.severity,
		triageRationale: plan.triageRationale,
		taskSummary: plan.taskSummary,
		goal: plan.goal,
		steps: plan.steps,
		acceptance: plan.acceptance,
		nonGoals: plan.nonGoals,
		stopCondition: plan.stopCondition ?? "",
		expensiveOps: plan.expensiveOps,
		preBuildChecks: plan.preBuildChecks,
	});
}

function isMaterialPlanChange(previous: PlanRecord, next: PlanRecord): boolean {
	return planFingerprint(previous) !== planFingerprint(next);
}

interface TeamState {
	onlineWorkers: number;
	pending: number;
	inProgress: number;
	onlineWorkerNames: string[];
	inProgressAssignees: Set<string>;
}

function emptyTeamState(): TeamState {
	return { onlineWorkers: 0, pending: 0, inProgress: 0, onlineWorkerNames: [], inProgressAssignees: new Set<string>() };
}

function readTeamState(sessionId: string | undefined): TeamState {
	const empty = emptyTeamState();
	if (!sessionId) return empty;
	const teamDir = join(agentDir(), "teams", sessionId);
	let onlineWorkerNames: string[] = [];
	let taskListId = sessionId;
	try {
		const config = JSON.parse(readFileSync(join(teamDir, "config.json"), "utf8"));
		const members = Array.isArray(config?.members) ? config.members : [];
		onlineWorkerNames = members
			.filter((m: any) => m?.role === "worker" && m?.status === "online")
			.map((m: any) => (typeof m?.name === "string" ? m.name.trim() : ""))
			.filter((name: string) => name.length > 0);
		taskListId = typeof config?.taskListId === "string" && config.taskListId ? config.taskListId : sessionId;
	} catch {
		return empty;
	}
	let pending = 0;
	let inProgress = 0;
	const inProgressAssignees = new Set<string>();
	try {
		const tasksDir = join(teamDir, "tasks", taskListId);
		for (const name of readdirSync(tasksDir)) {
			if (!name.endsWith(".json")) continue;
			try {
				const task = JSON.parse(readFileSync(join(tasksDir, name), "utf8"));
				if (task?.status === "pending") pending += 1;
				else if (task?.status === "in_progress") {
					inProgress += 1;
					const raw = [task?.assignee, task?.owner, task?.assignedTo].find(
						(value: unknown) => typeof value === "string" && value.trim().length > 0,
					);
					if (typeof raw === "string") inProgressAssignees.add(raw.trim());
				}
			} catch {}
		}
	} catch {
		// Missing or unreadable task files leave the task counts at zero.
	}
	return { onlineWorkers: onlineWorkerNames.length, pending, inProgress, onlineWorkerNames, inProgressAssignees };
}

function readStateFromCtx(ctx: any): TeamState | undefined {
	try {
		const sessionId = ctx?.sessionManager?.getSessionId?.();
		if (typeof sessionId !== "string" || !sessionId) return undefined;
		return readTeamState(sessionId);
	} catch {
		return undefined;
	}
}

function collectTargetedWorkers(action: string, input: any): Set<string> {
	const names = new Set<string>();
	const add = (value: unknown): void => {
		const sanitized = sanitizeWorkerName(value);
		if (sanitized) names.add(sanitized);
	};
	if (action === "delegate") {
		const tasks = Array.isArray(input?.tasks) ? input.tasks : [];
		for (const task of tasks) add(task?.assignee);
	} else if (action === "task_assign") {
		add(input?.assignee);
	} else if (action === "member_spawn") {
		add(input?.name);
	}
	return names;
}

function findStaleOnlineWorkers(state: TeamState, targeted: Set<string>): string[] {
	const busy = new Set<string>();
	for (const assignee of state.inProgressAssignees) {
		const sanitized = sanitizeWorkerName(assignee);
		if (sanitized) busy.add(sanitized);
	}
	return state.onlineWorkerNames.filter((name) => {
		const sanitized = sanitizeWorkerName(name);
		if (!sanitized) return false;
		if (targeted.has(sanitized)) return false;
		if (busy.has(sanitized)) return false;
		return true;
	});
}

export default function swarmWorkflowExtension(pi: ExtensionAPI): void {
	const config = loadConfig();
	const defaultModel = config.defaultModel;
	const reanchorInterval = config.reanchorInterval;
	const preDelegateBudget = config.preDelegateBudget;
	const progressInterval = config.progressInterval;
	const progressGrace = config.progressGrace;
	const staleWorkerGuard = config.staleWorkerGuard;

	let sessionMode: GateMode | undefined;
	let multicaDetected = false;
	let planned = false;
	let planRecord: PlanRecord | undefined;
	let lastReview:
		| { worker: string; taskId?: string | number; resultSummary: string; evidence: string; judgment: string; rationale: string }
		| undefined;
	let reviewAccepted = false;
	let reviewReminded = false;
	let delegated = false;
	let edited = false;
	let editedSinceVerify = false;
	let reminded = false;
	let teardownReminded = false;
	let warnNotified = false;
	let nonTeamCalls = 0;
	let reanchorPending = false;
	let preDelegateCalls = 0;
	let progressCount = 0;
	let progressReminderPending = false;
	let progressCheckpointActive = false;
	let progressCheckpointLatched = false;
	let progressBlockedCalls = 0;
	let anonEditSeq = 0;
	const pendingTeamsCalls = new Map<string, string>();
	const pendingPlanRequiredSpawns = new Map<string, boolean>();
	const planRequiredWorkers = new Set<string>();
	const pendingEdits = new Set<string>();

	const effectiveMode = (): GateMode => sessionMode ?? config.mode;

	function teamsAvailable(): boolean {
		try {
			const tools = pi.getAllTools();
			if (!Array.isArray(tools) || !tools.some((tool: any) => tool?.name === "teams")) return false;
			const active = pi.getActiveTools();
			return (
				Array.isArray(active) &&
				active.some((tool: any) => (typeof tool === "string" ? tool : tool?.name) === "teams")
			);
		} catch {
			return false;
		}
	}

	function multicaActive(event?: any, ctx?: any): boolean {
		if (multicaDetected) return true;
		return hasMulticaMarkers(multicaCwd(event, ctx));
	}

	function soloMode(ctx?: any): boolean {
		return effectiveMode() === "strict" && multicaActive(undefined, ctx) && !teamsAvailable();
	}

	if (typeof pi.registerTool === "function") {
		pi.registerTool({
			name: "swarm_plan",
			label: "Swarm Plan",
			description: "Record a triaged, decomposed task plan (severity, triage rationale, task summary, goal, steps, acceptance) before acting or delegating.",
			promptSnippet: "Record severity triage and the decomposed task plan; routine work in the user's request scope needs no extra approval",
			parameters: {
				type: "object",
				properties: {
					severity: { type: "string", enum: ["trivial", "small", "medium", "large"] },
					triageRationale: { type: "string", minLength: 1 },
					taskSummary: { type: "string", minLength: 1 },
					goal: { type: "string", minLength: 1 },
					steps: { type: "array", items: { type: "string" }, minItems: 1 },
					acceptance: { type: "array", items: { type: "string" }, minItems: 1 },
					nonGoals: {
						anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
					},
					stopCondition: { type: "string", minLength: 1 },
					expensiveOps: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
					preBuildChecks: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
				},
				required: ["severity", "triageRationale", "taskSummary", "goal", "steps", "acceptance"],
				additionalProperties: false,
			} as any,
			async execute(_toolCallId: string, params: any) {
				const rawSeverity = typeof params?.severity === "string" ? params.severity.trim().toLowerCase() : "";
				const severity = SEVERITIES.includes(rawSeverity) ? rawSeverity : "";
				const triageRationale = typeof params?.triageRationale === "string" ? params.triageRationale.trim() : "";
				const taskSummary = typeof params?.taskSummary === "string" ? params.taskSummary.trim() : "";
				const goal = typeof params?.goal === "string" ? params.goal.trim() : "";
				const steps = normalizeNonEmptyList(params?.steps);
				const acceptance = normalizeNonEmptyList(params?.acceptance);
				let nonGoals: string[] = [];
				const rawNonGoals = params?.nonGoals;
				if (rawNonGoals !== undefined && rawNonGoals !== null) {
					if (typeof rawNonGoals === "string") {
						if (!rawNonGoals.trim()) {
							return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: nonGoals string must be non-empty." }] };
						}
						nonGoals = [rawNonGoals.trim()];
					} else if (Array.isArray(rawNonGoals)) {
						for (const item of rawNonGoals) {
							if (typeof item !== "string" || !item.trim()) {
								return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: nonGoals entries must be non-empty strings." }] };
							}
							nonGoals.push(item.trim());
						}
					} else {
						return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: nonGoals must be a string or array of strings." }] };
					}
				}
				let stopCondition: string | undefined;
				const rawStopCondition = params?.stopCondition;
				if (rawStopCondition !== undefined && rawStopCondition !== null) {
					if (typeof rawStopCondition !== "string" || !rawStopCondition.trim()) {
						return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: stopCondition must be a non-empty string when provided." }] };
					}
					stopCondition = rawStopCondition.trim();
				}
				const normalizeOptionalList = (value: unknown, field: string): string[] | { error: string } => {
					if (value === undefined || value === null) return [];
					if (typeof value === "string") {
						if (!value.trim()) return { error: `Invalid swarm_plan: ${field} string must be non-empty.` };
						return [value.trim()];
					}
					if (Array.isArray(value)) {
						if (value.length < 1) return { error: `Invalid swarm_plan: ${field} array must contain at least one non-empty string.` };
						const out: string[] = [];
						for (const item of value) {
							if (typeof item !== "string" || !item.trim()) {
								return { error: `Invalid swarm_plan: ${field} entries must be non-empty strings.` };
							}
							out.push(item.trim());
						}
						return out;
					}
					return { error: `Invalid swarm_plan: ${field} must be a string or array of non-empty strings.` };
				};
				const parsedExpensiveOps = normalizeOptionalList(params?.expensiveOps, "expensiveOps");
				if (!Array.isArray(parsedExpensiveOps)) {
					return { isError: true, content: [{ type: "text", text: parsedExpensiveOps.error }] };
				}
				const expensiveOps = parsedExpensiveOps;
				const parsedPreBuildChecks = normalizeOptionalList(params?.preBuildChecks, "preBuildChecks");
				if (!Array.isArray(parsedPreBuildChecks)) {
					return { isError: true, content: [{ type: "text", text: parsedPreBuildChecks.error }] };
				}
				const preBuildChecks = parsedPreBuildChecks;
				if (!severity) {
					return { isError: true, content: [{ type: "text", text: `Invalid swarm_plan: severity is required and must be one of ${SEVERITIES.join(", ")}.` }] };
				}
				if (!triageRationale) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: triageRationale is required and must be non-empty." }] };
				}
				if (!taskSummary) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: taskSummary is required and must be non-empty." }] };
				}
				if (!goal) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: goal is required and must be non-empty." }] };
				}
				if (!steps) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: steps must be a non-empty array of non-empty strings." }] };
				}
				if (!acceptance) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_plan: acceptance must be a non-empty array of non-empty strings." }] };
				}
				const previousPlan = planRecord;
				planned = true;
				planRecord = { severity, triageRationale, taskSummary, goal, steps, acceptance, nonGoals, stopCondition, expensiveOps, preBuildChecks };
				const materialChange = previousPlan ? isMaterialPlanChange(previousPlan, planRecord) : true;
				const lines = [
					`Plan recorded (severity: ${severity}; ${steps.length} step(s), ${acceptance.length} acceptance check(s)).`,
					`Severity: ${severity}`,
					`Triage rationale: ${triageRationale}`,
					`Task summary: ${taskSummary}`,
					`Goal: ${goal}`,
					...(nonGoals.length ? [`Non-goals: ${nonGoals.join("; ")}`] : []),
					...(stopCondition ? [`Stop condition: ${stopCondition}`] : []),
					...(expensiveOps.length ? [`Expensive ops: ${expensiveOps.join("; ")}`] : []),
					...(preBuildChecks.length ? [`Pre-build checks: ${preBuildChecks.join("; ")}`] : []),
					`Steps: ${steps.join(" | ")}`,
					`Acceptance: ${acceptance.join(" | ")}`,
					...(!previousPlan || materialChange
						? ["Plan recorded: share the preview; routine investigation, reversible edits, tests, plan/progress updates and delegation in the current request's scope—including in-scope replans—proceed without another user approval turn. Ask the user only if not already explicitly authorized for commit/push/PR, unrecoverable board risk or physical intervention, or clearly new scope; honor authorization already stated in the request. Agent plan approvals and independent review remain required."]
						: ["Plan update: same as the recorded plan; routine work continues without another approval turn."]),
				];
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: {
						planned: true,
						severity,
						triageRationale,
						taskSummary,
						goal,
						steps,
						acceptance,
						nonGoals,
						stopCondition,
						expensiveOps,
						preBuildChecks,
						pendingUserFeedback: false,
						authorizationChanged: false,
						planChanged: materialChange,
					},
				};
			},
		});
		pi.registerTool({
			name: "swarm_progress",
			label: "Swarm Progress",
			description: "Report same-scope execution progress (verified, unverified, nextStep) without modifying plans, approval, delegation, reviews, progress gates, or tool gates.",
			promptSnippet: "Report within-scope execution progress without re-planning or changing approval",
			parameters: {
				type: "object",
				properties: {
					verified: { type: "array", items: { type: "string", minLength: 1 } },
					unverified: { type: "array", items: { type: "string", minLength: 1 } },
					nextStep: { type: "string", minLength: 1 },
					summary: { type: "string", minLength: 1 },
					taskId: { anyOf: [{ type: "string", minLength: 1 }, { type: "number" }] },
				},
				required: ["verified", "unverified", "nextStep"],
				additionalProperties: false,
			} as any,
			async execute(_toolCallId: string, params: any) {
				if (!params || typeof params !== "object" || Array.isArray(params)) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_progress: parameters must be an object." }] };
				}
				const allowedKeys = new Set(["verified", "unverified", "nextStep", "summary", "taskId"]);
				const extraKeys = Object.keys(params).filter((key) => !allowedKeys.has(key));
				if (extraKeys.length > 0) {
					return { isError: true, content: [{ type: "text", text: `Invalid swarm_progress: unknown field(s): ${extraKeys.join(", ")}.` }] };
				}
				const normalizeList = (value: unknown, field: string): string[] | { error: string } => {
					if (!Array.isArray(value)) return { error: `Invalid swarm_progress: ${field} must be an array of non-empty strings.` };
					const out: string[] = [];
					for (const item of value) {
						if (typeof item !== "string" || !item.trim()) return { error: `Invalid swarm_progress: ${field} entries must be non-empty strings.` };
						out.push(item.trim());
					}
					return out;
				};
				const verified = normalizeList(params.verified, "verified");
				if (!Array.isArray(verified)) return { isError: true, content: [{ type: "text", text: verified.error }] };
				const unverified = normalizeList(params.unverified, "unverified");
				if (!Array.isArray(unverified)) return { isError: true, content: [{ type: "text", text: unverified.error }] };
				if (typeof params.nextStep !== "string" || !params.nextStep.trim()) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_progress: nextStep is required and must be non-empty." }] };
				}
				const nextStep = params.nextStep.trim();
				let summary: string | undefined;
				if (params.summary !== undefined) {
					if (typeof params.summary !== "string" || !params.summary.trim()) {
						return { isError: true, content: [{ type: "text", text: "Invalid swarm_progress: summary must be non-empty when provided." }] };
					}
					summary = params.summary.trim();
				}
				let taskId: string | number | undefined;
				if (params.taskId !== undefined) {
					if (typeof params.taskId === "string" && params.taskId.trim()) taskId = params.taskId.trim();
					else if (typeof params.taskId === "number" && Number.isFinite(params.taskId)) taskId = params.taskId;
					else return { isError: true, content: [{ type: "text", text: "Invalid swarm_progress: taskId must be a non-empty string or finite number when provided." }] };
				}
				const lines = [
					"Progress recorded (observational only; authorization unchanged).",
					...(taskId !== undefined ? [`Task ID: ${taskId}`] : []),
					...(summary ? [`Summary: ${summary}`] : []),
					`Verified: ${verified.join("; ")}`,
					`Unverified: ${unverified.join("; ")}`,
					`Next step: ${nextStep}`,
				];
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: {
						recorded: true,
						observational: true,
						authorizationChanged: false,
						pendingUserFeedback: false,
						planned,
						verified,
						unverified,
						nextStep,
						...(summary !== undefined ? { summary } : {}),
						...(taskId !== undefined ? { taskId } : {}),
					},
				};
			},
		});
		pi.registerTool({
			name: "swarm_review",
			label: "Swarm Review",
			description: "Record the lead review of sub-agent feedback (worker, resultSummary, evidence, judgment, rationale) before team_done or final answer.",
			promptSnippet: "Summarize sub-agent feedback/evidence and record accept/rework/escalate judgment with swarm_review",
			parameters: {
				type: "object",
				properties: {
					worker: { type: "string", minLength: 1 },
					taskId: { anyOf: [{ type: "string", minLength: 1 }, { type: "number" }] },
					resultSummary: { type: "string", minLength: 1 },
					evidence: { type: "string", minLength: 1 },
					judgment: { type: "string", enum: ["accept", "rework", "escalate"] },
					rationale: { type: "string", minLength: 1 },
				},
				required: ["worker", "resultSummary", "evidence", "judgment", "rationale"],
				additionalProperties: false,
			} as any,
			async execute(_toolCallId: string, params: any) {
				const worker = typeof params?.worker === "string" ? params.worker.trim() : "";
				const resultSummary = typeof params?.resultSummary === "string" ? params.resultSummary.trim() : "";
				const evidence = typeof params?.evidence === "string" ? params.evidence.trim() : "";
				const rawJudgment = typeof params?.judgment === "string" ? params.judgment.trim().toLowerCase() : "";
				const judgment = JUDGMENTS.includes(rawJudgment) ? rawJudgment : "";
				const rationale = typeof params?.rationale === "string" ? params.rationale.trim() : "";
				let taskId: string | number | undefined;
				const rawTaskId = params?.taskId;
				if (rawTaskId !== undefined && rawTaskId !== null) {
					if (hasNonEmptyString(rawTaskId)) taskId = rawTaskId.trim();
					else if (typeof rawTaskId === "number" && Number.isFinite(rawTaskId)) taskId = rawTaskId;
					else return { isError: true, content: [{ type: "text", text: "Invalid swarm_review: taskId must be a non-empty string or number when provided." }] };
				}
				if (!worker) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_review: worker is required and must be non-empty." }] };
				}
				if (!resultSummary) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_review: resultSummary is required and must be non-empty." }] };
				}
				if (!evidence) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_review: evidence is required and must be non-empty." }] };
				}
				if (!judgment) {
					return { isError: true, content: [{ type: "text", text: `Invalid swarm_review: judgment is required and must be one of ${JUDGMENTS.join(", ")}.` }] };
				}
				if (!rationale) {
					return { isError: true, content: [{ type: "text", text: "Invalid swarm_review: rationale is required and must be non-empty." }] };
				}
				lastReview = { worker, taskId, resultSummary, evidence, judgment, rationale };
				reviewAccepted = judgment === "accept";
				const lines = [
					`Review recorded (judgment: ${judgment}; accepted: ${reviewAccepted ? "yes" : "no"}).`,
					`Worker: ${worker}`,
					...(taskId !== undefined ? [`Task ID: ${taskId}`] : []),
					`Result summary: ${resultSummary}`,
					`Evidence: ${evidence}`,
					`Judgment: ${judgment}`,
					`Rationale: ${rationale}`,
				];
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: { recorded: true, reviewRecorded: reviewAccepted, accepted: reviewAccepted, worker, taskId, resultSummary, evidence, judgment, rationale },
				};
			},
		});
	}

	pi.registerCommand("swarm-approve", {
		description: "Explain that routine work needs no approval and only listed out-of-scope actions need user confirmation",
		handler: async (_args: string, ctx: any) => {
			notify(
				ctx,
				"No approval gate is pending: routine in-scope work proceeds without user approval. Ask the user only for commit/push/PR unless already authorized, unrecoverable board risk or physical intervention, or clearly new scope; this command grants no authorization.",
			);
		},
	});

	pi.on("input", (event: any) => {
		if (event?.streamingBehavior !== undefined) return undefined;
		const source = typeof event?.source === "string" ? event.source : "";
		if (source !== "interactive" && source !== "rpc") return undefined;
		const text = typeof event?.text === "string" ? event.text.trim() : "";
		if (!text) return undefined;
		reminded = false;
		teardownReminded = false;
		warnNotified = false;
		nonTeamCalls = 0;
		reanchorPending = false;
		preDelegateCalls = 0;
		progressCount = 0;
		progressReminderPending = false;
		progressCheckpointActive = false;
		progressCheckpointLatched = false;
		progressBlockedCalls = 0;
		return undefined;
	});

	pi.on("before_agent_start", (event: any, ctx: any) => {
		const mode = effectiveMode();
		if (hasMulticaMarkers(multicaCwd(event, ctx), event?.prompt)) multicaDetected = true;
		const solo = soloMode(ctx);
		const sections = event?.systemPromptOptions?.sections;
		if (mode === "off") {
			if (sections) delete sections.swarm_workflow;
		} else if (sections) {
			sections.swarm_workflow = solo ? buildSoloPromptSection(defaultModel) : buildPromptSection(defaultModel);
		}
	});

	pi.on("tool_call", (event: any, ctx: any) => {
		const mode = effectiveMode();
		if (mode === "off") return undefined;

		const toolName = event?.toolName;
		const isSubstantive = SUBSTANTIVE_TOOLS.has(toolName);
		const recordSubstantiveCall = (): void => {
			if (!delegated) preDelegateCalls += 1;
			if (progressInterval > 0) {
				progressCount += 1;
				if (progressCount === progressInterval) {
					progressReminderPending = true;
					progressCheckpointActive = true;
				}
			}
		};
		const coverage =
			"bash/codemode and external writes are not covered by this gate; it is a workflow guard, not a sandbox or security boundary.";
		if (toolName === "teams") {
			const action = normalizeTeamsAction(event?.input?.action);
			if (typeof event?.toolCallId === "string") {
				pendingTeamsCalls.set(event.toolCallId, action);
				if (action === "member_spawn") {
					pendingPlanRequiredSpawns.set(event.toolCallId, event?.input?.planRequired === true);
				} else {
					pendingPlanRequiredSpawns.delete(event.toolCallId);
				}
			}
			if (staleWorkerGuard && teamsAvailable() && STALE_GUARD_ACTIONS.has(action) && (mode === "strict" || mode === "warn")) {
				const state = readStateFromCtx(ctx);
				if (state) {
					const targeted = collectTargetedWorkers(action, event?.input);
					const stale = findStaleOnlineWorkers(state, targeted);
					if (stale.length > 0) {
						const names = stale.join(", ");
						const message =
							`Swarm gate (${mode}): stale idle online teammate(s) ${names} have no in_progress task. ` +
							`Before spawning or delegating new work, stop them with teams({action:"member_shutdown", name:"${stale[0]}"}) or member_kill ` +
							`(or close the team with team_done), and verify no stray build processes remain; one active writer per tree/device. ` +
							`Override via /swarm-gate or PI_SWARM_STALE_WORKER_GUARD=0.`;
						if (mode === "strict") return { block: true, reason: message };
						notify(ctx, message, "warning");
					}
				}
			}
			if (mode === "strict" && teamsAvailable()) {
				if (action === "member_spawn") {
					if (event?.input?.planRequired !== true) {
						return {
							block: true,
							reason: `Swarm gate (strict): member_spawn requires planRequired:true so the worker starts read-only in plan mode, submits a plan_approval_request, and waits for lead consensus before acting. Spawn with teams({action:"member_spawn", name:"...", planRequired:true}). ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
						};
					}
				} else if (DELEGATE_ACTIONS.has(action)) {
					if (!planned) {
						return {
							block: true,
							reason: `Swarm gate (strict): teams ${action} is blocked until a plan is recorded. Call swarm_plan first with severity (trivial|small|medium|large), triageRationale, taskSummary, steps and acceptance; routine work in the user's request scope then proceeds without another approval turn. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
						};
					}
					if (action === "delegate") {
						const tasks = Array.isArray(event?.input?.tasks) ? event.input.tasks : [];
						const invalidAssignee =
							tasks.length === 0 ||
							tasks.some((task: any) => {
								if (!task || typeof task !== "object") return true;
								const assignee = sanitizeWorkerName(task.assignee);
								return !assignee || !planRequiredWorkers.has(assignee);
							});
						if (invalidAssignee) {
							return {
								block: true,
								reason: `Swarm gate (strict): delegate requires every task to have an explicit assignee registered from a planRequired:true member_spawn. Spawn each worker with teams({action:"member_spawn", name:"...", planRequired:true}) and delegate with explicit assignees; auto-spawn via delegate is disabled in strict mode. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
							};
						}
					} else {
						const assignee = sanitizeWorkerName(event?.input?.assignee);
						if (!assignee || !planRequiredWorkers.has(assignee)) {
							return {
								block: true,
								reason: `Swarm gate (strict): task_assign requires an assignee registered from a planRequired:true member_spawn. Spawn each worker with teams({action:"member_spawn", name:"...", planRequired:true}) and assign tasks to those explicit assignees. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
							};
						}
					}
				} else if (action === "team_done" && delegated && !reviewAccepted) {
					return {
						block: true,
						reason: `Swarm gate (strict): team_done is blocked until an accept swarm_review is recorded. Summarize sub-agent feedback, raw evidence, judgment (accept/rework/escalate) and rationale via the swarm_review tool before closing the team. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
					};
				}
			}
			return undefined;
		}
		if (!GATE_TOOLS.has(toolName) && !isSubstantive) return undefined;
		if (mode === "strict") {
			const missingTeams = !teamsAvailable();
			if (missingTeams && multicaActive(undefined, ctx)) {
				if (planned) {
					if (isSubstantive) recordSubstantiveCall();
					return undefined;
				}
				if (toolName === "bash" && isBootstrapMulticaCommand(event?.input)) {
					if (isSubstantive) recordSubstantiveCall();
					return undefined;
				}
				const action = toolName === "bash" ? "bash" : toolName === "codemode" ? "codemode" : "edit/write";
				return {
					block: true,
					reason: `Swarm gate (strict, multica solo): ${action} is blocked before planning. call swarm_plan first with goal, steps and acceptance checks; before planning only read-only multica issue inspection bash is allowed. No sub-agents are available, so after swarm_plan execute and verify solo. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
				};
			}
			if (missingTeams) {
				return {
					block: true,
					reason: `Swarm gate (strict): delegation is unavailable (the \`teams\` tool is not registered or active). Tell the user instead of doing work yourself. Lead edit/write is blocked at all times, even after delegation; ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
				};
			}
			if (GATE_TOOLS.has(toolName)) {
				return {
					block: true,
					reason: `Swarm gate (strict): lead edit/write is blocked at all times, even after delegation. Lead must not implement; delegate the change to a sub-agent via the \`teams\` tool, then review the diff and verify. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks the lead to edit directly.`,
				};
			}
			if (isSubstantive && !delegated) {
				if (preDelegateBudget > 0 && preDelegateCalls < preDelegateBudget) {
					recordSubstantiveCall();
					return undefined;
				}
				return {
					block: true,
					reason: `Swarm gate (strict): lead must first evaluate/split and delegate substantive work (including investigations, tests and verification tasks) via \`teams\` operator action delegate/task_assign; lead may only read files to write the contract/plan; pre-delegation budget of ${preDelegateBudget} substantive call(s) is exhausted. Delegate via teams or explain to the user why it must stay with the lead. After a successful delegation substantive tools are allowed for verification; edit/write remain blocked at all times. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
				};
			}
			if (isSubstantive) {
				const interactive = !soloMode(ctx) && !multicaActive(undefined, ctx);
				if (interactive && progressInterval > 0) {
					if (progressCheckpointLatched) {
						return {
							block: true,
							reason: `Swarm gate (strict): progress checkpoint pending after ${progressBlockedCalls} substantive call(s). Report a concise progress summary to the user (verified facts, unverified items, next step) before more substantive tools; read/review/plan calls remain allowed. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
						};
					}
					if (progressCount >= progressInterval + progressGrace) {
						progressBlockedCalls = progressCount;
						progressCount = 0;
						progressReminderPending = false;
						progressCheckpointLatched = true;
						return {
							block: true,
							reason: `Swarm gate (strict): progress checkpoint required after ${progressBlockedCalls} substantive call(s). Report a concise progress summary to the user (verified facts, unverified items, next step), then continue; read/review/plan calls remain allowed and this checkpoint fires once per milestone. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
						};
					}
				}
				recordSubstantiveCall();
			}
			return undefined;
		}
		if (isSubstantive) recordSubstantiveCall();
		if (!GATE_TOOLS.has(toolName)) return undefined;

		if (mode === "warn" && !warnNotified) {
			warnNotified = true;
			notify(
				ctx,
				`Swarm gate (warn mode): lead edit/write was not blocked. ${coverage}`,
				"warning",
			);
		}

		const key = typeof event?.toolCallId === "string" ? event.toolCallId : `anon:${++anonEditSeq}`;
		pendingEdits.add(key);
		return undefined;
	});

	pi.on("tool_execution_end", (event: any) => {
		if (event?.toolName === "swarm_progress") return undefined;
		const toolCallId = typeof event?.toolCallId === "string" ? event.toolCallId : undefined;
		const pendingAction = toolCallId ? pendingTeamsCalls.get(toolCallId) : undefined;
		const pendingPlanRequired = toolCallId ? pendingPlanRequiredSpawns.get(toolCallId) : undefined;
		if (toolCallId) {
			pendingTeamsCalls.delete(toolCallId);
			pendingPlanRequiredSpawns.delete(toolCallId);
		}

		const mode = effectiveMode();
		if (mode === "off") return undefined;
		if (event?.parentToolCallId) return undefined;

		const toolName = event?.toolName;
		if (toolName === "teams") {
			const explicitAction =
				typeof event?.args?.action === "string"
					? normalizeTeamsAction(event.args.action)
					: typeof event?.input?.action === "string"
						? normalizeTeamsAction(event.input.action)
						: undefined;
			const action = pendingAction ?? explicitAction;
			const explicitPlanRequired =
				event?.args?.planRequired === true || event?.input?.planRequired === true;
			const planRequired = pendingPlanRequired ?? explicitPlanRequired;
			if (isSuccessfulMemberSpawn(event, action, planRequired, teamsAvailable())) {
				const rawResult = event?.result ?? {};
				const details = rawResult?.details ?? rawResult?.result?.details;
				const workerName = sanitizeWorkerName(details?.name);
				if (workerName) planRequiredWorkers.add(workerName);
			}
			if (isSuccessfulDelegate(event, action, teamsAvailable())) {
				delegated = true;
				nonTeamCalls = 0;
				reanchorPending = false;
				preDelegateCalls = 0;
				progressCount = 0;
				progressReminderPending = false;
				progressCheckpointActive = false;
				progressCheckpointLatched = false;
				progressBlockedCalls = 0;
				reviewAccepted = false;
				reviewReminded = false;
				lastReview = undefined;
			}
			return undefined;
		}

		if (mode === "warn") {
			if (GATE_TOOLS.has(toolName)) {
				if (toolCallId && pendingEdits.has(toolCallId)) {
					pendingEdits.delete(toolCallId);
				} else if (!toolCallId) {
					const anon = [...pendingEdits].find((key) => key.startsWith("anon:"));
					if (anon) pendingEdits.delete(anon);
				}
				if (!event?.isError) {
					edited = true;
					editedSinceVerify = true;
				}
			} else if (toolName === "bash" && !event?.isError) {
				if (editedSinceVerify && pendingEdits.size === 0) editedSinceVerify = false;
			}
		}

		nonTeamCalls += 1;
		if (nonTeamCalls >= reanchorInterval) reanchorPending = true;
		return undefined;
	});

	pi.on("context", (event: any, ctx: any) => {
		if (effectiveMode() === "off" || (!reanchorPending && !progressReminderPending)) return undefined;
		const messages = Array.isArray(event?.messages) ? event.messages : [];
		if (hasUnresolvedToolCalls(messages)) return undefined;
		const additions: any[] = [];
		if (reanchorPending) {
			reanchorPending = false;
			nonTeamCalls = 0;
			additions.push({
				role: "user",
				content: [{ type: "text", text: soloMode(ctx) ? REANCHOR_SOLO_TEXT : REANCHOR_TEXT }],
				timestamp: Date.now(),
			});
		}
		if (progressReminderPending) {
			progressReminderPending = false;
			additions.push({
				role: "user",
				content: [{
					type: "text",
					text: "Swarm progress checkpoint: summarize for the user what is verified, what remains unverified, and the next step; do not silently chain many more tool calls.",
				}],
				timestamp: Date.now(),
			});
		}
		return { messages: [...messages, ...additions] };
	});

	pi.on("message_end", (event: any) => {
		if (effectiveMode() === "off" || (!progressCheckpointActive && !progressCheckpointLatched)) return undefined;
		const message = event?.message;
		if (message?.role !== "assistant" || !Array.isArray(message.content)) return undefined;
		const hasProgressText = message.content.some(
			(block: any) => block?.type === "text" && typeof block.text === "string" && block.text.trim().length > 0,
		);
		if (hasProgressText) {
			progressCount = 0;
			progressReminderPending = false;
			progressCheckpointActive = false;
			progressCheckpointLatched = false;
			progressBlockedCalls = 0;
		}
		return undefined;
	});

	pi.on("agent_before_settle", (event: any, ctx: any) => {
		const mode = effectiveMode();
		if (mode === "off") return undefined;
		const additions: any[] = [];
		if (edited && editedSinceVerify && !reminded) {
			reminded = true;
			additions.push({
				type: "custom_message",
				customType: "swarm-workflow-gate",
				content: soloMode(ctx)
					? "Swarm gate reminder (multica solo): an edit/write happened this turn and no bash verification ran after the last edit. " +
						"Review the full diff, run functional, stress and regression tests yourself, " +
						"and report what was verified vs what remains unverified before finishing."
					: "Swarm gate reminder: an edit/write happened this turn and no bash verification ran after the last edit. " +
						"Review the full diff, have a separate sub-agent run functional and stress tests, check regression tests, " +
						"and report what was verified vs what remains unverified before finishing.",
				display: false,
			});
		}
		if (mode === "strict" && !soloMode(ctx) && teamsAvailable() && delegated && !reviewAccepted && !reviewReminded) {
			reviewReminded = true;
			additions.push({
				type: "custom_message",
				customType: "swarm-workflow-review",
				content:
					"Swarm review reminder: a sub-agent delegation succeeded this turn but no accept swarm_review is recorded. " +
					"Summarize the sub-agent feedback via swarm_review with worker, resultSummary, concrete raw evidence, " +
					"judgment (accept/rework/escalate) and rationale before finishing; never self-certify results.",
				display: false,
			});
		}
		if (!teardownReminded && teamsAvailable()) {
			const state = readTeamState(ctx?.sessionManager?.getSessionId?.());
			if (state.onlineWorkers > 0 || state.inProgress > 0) {
				teardownReminded = true;
				additions.push({
					type: "custom_message",
					customType: "swarm-workflow-teardown",
					content:
						`Swarm teardown reminder: the team still has ${state.onlineWorkers} online teammate(s), ` +
						`${state.inProgress} in-progress and ${state.pending} pending task(s). Before finishing, ` +
						`check member_status, mark remaining tasks complete as appropriate, and close the team with ` +
						`teams({action:"team_done"}) (use all:true only to force past in-progress tasks). ` +
						"Never leave teammates online; use /team cleanup only when removing the team directory or worktrees.",
					display: false,
				});
			}
		}
		if (additions.length === 0) return undefined;
		const entries = Array.isArray(event?.entries) ? event.entries : [];
		return {
			entries: [...entries, ...additions],
			continue: true,
		};
	});

	pi.registerCommand("swarm-gate", {
		description: "Show or set the swarm workflow gate mode (strict|warn|off)",
		handler: async (args: string, ctx: any) => {
			const requested = parseMode(args);
			if (!args?.trim()) {
				notify(
					ctx,
					[
						`swarm-gate mode=${effectiveMode()}`,
						`delegated=${delegated}`,
						`edited=${edited}`,
						`teamsAvailable=${teamsAvailable()}`,
						`multica=${multicaActive()}`,
						`solo=${soloMode()}`,
						`planned=${planned}`,
						`nonTeamCalls=${nonTeamCalls}`,
						`preDelegateCalls=${preDelegateCalls}`,
						`progressCount=${progressCount}`,
						`planRequiredWorkers=${[...planRequiredWorkers].sort().join(",") || "none"}`,
						`reanchorEvery=${reanchorInterval}`,
						`preDelegateBudget=${preDelegateBudget}`,
						`progressInterval=${progressInterval}`,
						`progressGrace=${progressGrace}`,
						`staleWorkerGuard=${staleWorkerGuard}`,
						`defaultModel=${defaultModel ?? "none"}`,
					].join(" "),
				);
				return;
			}
			if (!requested) {
				notify(ctx, "Usage: /swarm-gate [strict|warn|off]", "warning");
				return;
			}
			sessionMode = requested;
			if (requested === "off") {
				pendingEdits.clear();
				planned = false;
				planRecord = undefined;
				lastReview = undefined;
				reviewAccepted = false;
				reviewReminded = false;
				edited = false;
				editedSinceVerify = false;
				reminded = false;
				teardownReminded = false;
				nonTeamCalls = 0;
				reanchorPending = false;
				preDelegateCalls = 0;
				progressCount = 0;
				progressReminderPending = false;
				progressCheckpointActive = false;
				progressCheckpointLatched = false;
				progressBlockedCalls = 0;
				pendingTeamsCalls.clear();
				pendingPlanRequiredSpawns.clear();
				planRequiredWorkers.clear();
			}
			notify(ctx, `Swarm gate mode set to ${requested}.`);
		},
	});
}
