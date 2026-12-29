import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type GateMode = "strict" | "warn" | "off";

interface SwarmConfig {
	mode: GateMode;
	defaultModel?: string;
	reanchorInterval: number;
}

const MODES: GateMode[] = ["strict", "warn", "off"];
const DEFAULT_MODE: GateMode = "strict";
const DEFAULT_REANCHOR_INTERVAL = 10;
const GATE_TOOLS = new Set(["edit", "write"]);
const PRE_DELEGATE_BLOCK_TOOLS = new Set(["edit", "write", "bash", "codemode"]);
const DELEGATE_ACTIONS = new Set(["delegate", "task_assign"]);
const REANCHOR_TEXT =
	"Swarm workflow re-anchor: stop doing implementation yourself. Re-evaluate the remaining work against the user request, " +
	"update the plan/split and plan/contract baseline and task list, delegate the next unit to a sub-agent via the `teams` tool, " +
	"and keep the lead role for review, consensus, functional/stress tests, and verification. " +
	"In strict mode edit/write and pre-delegation bash/codemode are blocked; delegate instead, or ask the user before using /swarm-gate warn|off.";

function parseInterval(value: unknown): number | undefined {
	const num = typeof value === "string" ? Number(value.trim()) : typeof value === "number" ? value : NaN;
	if (!Number.isFinite(num)) return undefined;
	const n = Math.floor(num);
	return n > 0 ? n : undefined;
}

function parseMode(value: unknown): GateMode | undefined {
	if (typeof value !== "string") return undefined;
	const normalized = value.trim().toLowerCase();
	return (MODES as string[]).includes(normalized) ? (normalized as GateMode) : undefined;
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
		return { mode, defaultModel, reanchorInterval };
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
	return { mode, defaultModel, reanchorInterval };
}

function buildPromptSection(defaultModel?: string): string {
	const modelLine = defaultModel
		? `Default delegation model: use \`${defaultModel}\` for delegations unless the user specifies another.`
		: "Default delegation model: use the user's standing default model; if none is recorded, ask once and reuse it.";
	return [
		"## Swarm workflow (mandatory, always on)",
		"These rules apply to every task, including pure Q&A.",
		"1. Evaluate and decompose requirements; write a plan/contract before editing: goal/non-goals, owned/forbidden files, acceptance checks, budget.",
		"   Pure Q&A still evaluates before answering; only trivial answers skip a team.",
		"2. Iron rule: independent tasks (e.g. debugging, verification, install checks) MUST be parallel-delegated to separate sub-agents;",
		"   the lead MUST NOT execute them itself — only read-only planning/contract work and post-delivery diff review/acceptance verification.",
		"   In strict mode lead `edit`/`write` stays blocked at all times, even after delegation; `bash`/`codemode` are blocked before delegation and external writes are not covered (workflow guard, not a sandbox or security boundary). Use /swarm-gate warn|off only if the user explicitly asks to override.",
		"3. Lead and implementing sub-agent discuss disagreements with static analysis (source/diff/type checks, no speculation) and reach consensus before implementing changes.",
		"   Mark unresolved items OPEN or BLOCKED; never resolve by rank.",
		"4. " + modelLine,
		"5. Every delegation packet must contain:",
		"   goal and non-goals; owned files and forbidden files/actions; read-first references; deliverable paths;",
		"   verification commands and stop condition; tool-call budget; and a final-message limit.",
		"6. Stale-task hygiene and teardown: close completed/obsolete tasks; verify worker active task ids with `member_status`.",
		"   Before the final answer, if any teammate is online, call `teams` action `team_done` (use all:true only to force past in-progress tasks).",
		"   Never leave workers online; use `/team cleanup` only when removing the team directory or worktrees; it does not replace `team_done`.",
		"7. After implementation, a SEPARATE sub-agent (fresh context, not the implementer) runs objective functional tests AND stress tests.",
		"   It makes no code edits and reports ONLY measured results/evidence: commands, raw outputs, pass/fail, and limits.",
		"8. Strictly preserve existing functionality: run existing/regression tests and previously working cases.",
		"   Any regression blocks acceptance; revert cleanly on failure.",
		"9. The lead verifies evidence and reruns key checks; commit only after consensus and all gates pass (only when authorized or part of the task).",
		"   Report verified vs unverified items and the models used; never claim unmeasured results.",
		"10. If the `teams` tool is absent from the available tools, tell the user delegation is unavailable instead of doing the work yourself.",
	].join("\n");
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

interface TeamState {
	onlineWorkers: number;
	pending: number;
	inProgress: number;
}

function readTeamState(sessionId: string | undefined): TeamState {
	const empty = { onlineWorkers: 0, pending: 0, inProgress: 0 };
	if (!sessionId) return empty;
	const teamDir = join(agentDir(), "teams", sessionId);
	try {
		const config = JSON.parse(readFileSync(join(teamDir, "config.json"), "utf8"));
		const members = Array.isArray(config?.members) ? config.members : [];
		const onlineWorkers = members.filter((m: any) => m?.role === "worker" && m?.status === "online").length;
		const taskListId = typeof config?.taskListId === "string" && config.taskListId ? config.taskListId : sessionId;
		let pending = 0;
		let inProgress = 0;
		const tasksDir = join(teamDir, "tasks", taskListId);
		for (const name of readdirSync(tasksDir)) {
			if (!name.endsWith(".json")) continue;
			try {
				const task = JSON.parse(readFileSync(join(tasksDir, name), "utf8"));
				if (task?.status === "pending") pending += 1;
				else if (task?.status === "in_progress") inProgress += 1;
			} catch {}
		}
		return { onlineWorkers, pending, inProgress };
	} catch {
		return empty;
	}
}

export default function swarmWorkflowExtension(pi: ExtensionAPI): void {
	const config = loadConfig();
	const defaultModel = config.defaultModel;
	const reanchorInterval = config.reanchorInterval;

	let sessionMode: GateMode | undefined;
	let delegated = false;
	let edited = false;
	let editedSinceVerify = false;
	let reminded = false;
	let teardownReminded = false;
	let warnNotified = false;
	let nonTeamCalls = 0;
	let reanchorPending = false;
	let anonEditSeq = 0;
	const pendingTeamsCalls = new Map<string, string>();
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

	function resetTurnState(): void {
		delegated = false;
		edited = false;
		editedSinceVerify = false;
		reminded = false;
		teardownReminded = false;
		warnNotified = false;
		nonTeamCalls = 0;
		reanchorPending = false;
		pendingTeamsCalls.clear();
		pendingEdits.clear();
	}

	pi.on("before_agent_start", (event: any, _ctx: any) => {
		const mode = effectiveMode();
		const sections = event?.systemPromptOptions?.sections;
		if (mode === "off") {
			if (sections) delete sections.swarm_workflow;
		} else if (sections) {
			sections.swarm_workflow = buildPromptSection(defaultModel);
		}
		if (event?.messageType === "user") {
			resetTurnState();
		}
	});

	pi.on("tool_call", (event: any, ctx: any) => {
		const mode = effectiveMode();
		if (mode === "off") return undefined;

		const toolName = event?.toolName;
		if (toolName === "teams") {
			if (typeof event?.toolCallId === "string") {
				pendingTeamsCalls.set(event.toolCallId, normalizeTeamsAction(event?.input?.action));
			}
			return undefined;
		}
		if (!PRE_DELEGATE_BLOCK_TOOLS.has(toolName)) return undefined;

		const coverage =
			"bash/codemode and external writes are not covered by this gate; it is a workflow guard, not a sandbox or security boundary.";
		if (mode === "strict") {
			const missingTeams = !teamsAvailable();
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
			if (!delegated) {
				return {
					block: true,
					reason: `Swarm gate (strict): lead must first evaluate/split and delegate substantive work (including investigations, tests and verification tasks) via \`teams\` operator action delegate/task_assign; lead may only read files to write the contract/plan, then delegate. After a successful delegation bash is allowed for verification; edit/write remain blocked at all times. ${coverage} Use /swarm-gate warn|off only if the user explicitly asks to override.`,
				};
			}
			return undefined;
		}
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
		const toolCallId = typeof event?.toolCallId === "string" ? event.toolCallId : undefined;
		const pendingAction = toolCallId ? pendingTeamsCalls.get(toolCallId) : undefined;
		if (toolCallId) pendingTeamsCalls.delete(toolCallId);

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
			if (isSuccessfulDelegate(event, action, teamsAvailable())) {
				delegated = true;
				nonTeamCalls = 0;
				reanchorPending = false;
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

	pi.on("context", (event: any) => {
		if (effectiveMode() === "off" || !reanchorPending) return undefined;
		const messages = Array.isArray(event?.messages) ? event.messages : [];
		if (hasUnresolvedToolCalls(messages)) return undefined;
		reanchorPending = false;
		nonTeamCalls = 0;
		return {
			messages: [
				...messages,
				{
					role: "user",
					content: [{ type: "text", text: REANCHOR_TEXT }],
					timestamp: Date.now(),
				},
			],
		};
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
				content:
					"Swarm gate reminder: an edit/write happened this turn and no bash verification ran after the last edit. " +
					"Review the full diff, have a separate sub-agent run functional and stress tests, check regression tests, " +
					"and report what was verified vs what remains unverified before finishing.",
				display: false,
			});
		}
		if (!teardownReminded && teamsAvailable()) {
			const state = readTeamState(ctx?.sessionManager?.getSessionId?.());
			if (state.onlineWorkers > 0 || state.pending > 0 || state.inProgress > 0) {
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
						`nonTeamCalls=${nonTeamCalls}`,
						`reanchorEvery=${reanchorInterval}`,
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
				edited = false;
				editedSinceVerify = false;
				reminded = false;
				teardownReminded = false;
				nonTeamCalls = 0;
				reanchorPending = false;
				pendingTeamsCalls.clear();
			}
			notify(ctx, `Swarm gate mode set to ${requested}.`);
		},
	});
}
