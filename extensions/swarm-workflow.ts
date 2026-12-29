import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type GateMode = "strict" | "warn" | "off";

interface SwarmConfig {
	mode: GateMode;
	defaultModel?: string;
}

const MODES: GateMode[] = ["strict", "warn", "off"];
const DEFAULT_MODE: GateMode = "strict";
const GATE_TOOLS = new Set(["edit", "write"]);
const DELEGATE_ACTIONS = new Set(["delegate", "task_assign"]);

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
		return { mode, defaultModel };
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
	return { mode, defaultModel };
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
		"2. Delegate implementation to sub-agents through the `teams` tool; the lead must not write worker-owned implementation code itself.",
		"   The lead may not edit before delegating; in strict mode the gate blocks `edit`/`write` until a delegation for this user turn.",
		"3. Lead and implementing sub-agent discuss disagreements with static analysis (source/diff/type checks, no speculation) and reach consensus before implementing changes.",
		"   Mark unresolved items OPEN or BLOCKED; never resolve by rank.",
		"4. " + modelLine,
		"5. Every delegation packet must contain:",
		"   goal and non-goals; owned files and forbidden files/actions; read-first references; deliverable paths;",
		"   verification commands and stop condition; tool-call budget; and a final-message limit.",
		"6. Stale-task hygiene: close completed or obsolete tasks (including `team_done` when finished).",
		"   Verify with `member_status` that each worker's active task id matches the task you assigned; otherwise stop and reassign or respawn.",
		"7. After implementation, a SEPARATE sub-agent (fresh context, not the implementer) runs objective functional tests AND stress tests.",
		"   It makes no code edits and reports ONLY measured results/evidence: commands, raw outputs, pass/fail, and limits.",
		"8. Strictly preserve existing functionality: run existing/regression tests and previously working cases.",
		"   Any regression blocks acceptance; revert cleanly on failure.",
		"9. The lead verifies evidence and reruns key checks; commit only after consensus and all gates pass (only when authorized or part of the task).",
		"   Report verified vs unverified items and the models used; never claim unmeasured results.",
		"10. If the `teams` tool is absent from the available tools, tell the user delegation is unavailable instead of silently implementing alone.",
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

export default function swarmWorkflowExtension(pi: ExtensionAPI): void {
	const config = loadConfig();
	const defaultModel = config.defaultModel;

	let sessionMode: GateMode | undefined;
	let delegated = false;
	let edited = false;
	let editedSinceVerify = false;
	let reminded = false;
	let warnNotified = false;

	const effectiveMode = (): GateMode => sessionMode ?? config.mode;

	function teamsAvailable(): boolean {
		try {
			const tools = pi.getAllTools();
			return Array.isArray(tools) && tools.some((tool: any) => tool?.name === "teams");
		} catch {
			return false;
		}
	}

	function resetTurnState(): void {
		delegated = false;
		edited = false;
		editedSinceVerify = false;
		reminded = false;
		warnNotified = false;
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
			const action = event?.input?.action;
			if (action === undefined || DELEGATE_ACTIONS.has(action)) {
				delegated = true;
			}
			return undefined;
		}

		if (!GATE_TOOLS.has(toolName)) return undefined;

		if (mode === "strict" && !delegated) {
			const missingTeams = !teamsAvailable();
			const reason = missingTeams
				? "Swarm gate: delegation is unavailable (the `teams` tool is not registered). Tell the user instead of editing directly; run /swarm-gate off to disable this gate."
				: "Swarm gate: evaluate/split and write a contract, then delegate via the `teams` tool (action=delegate or task_assign) before editing. The lead must not edit before delegating; run /swarm-gate off to disable this gate.";
			return { block: true, reason };
		}

		if (mode === "warn" && !warnNotified) {
			warnNotified = true;
			notify(
				ctx,
				"Swarm gate (warn mode): editing before delegation was recorded, not blocked. Delegate via the `teams` tool first.",
				"warning",
			);
		}

		edited = true;
		editedSinceVerify = true;
		return undefined;
	});

	const clearVerificationFlag = (event: any) => {
		const mode = effectiveMode();
		if (mode === "off") return undefined;
		if (event?.toolName === "bash" && !event?.isError && editedSinceVerify) {
			editedSinceVerify = false;
		}
		return undefined;
	};
	pi.on("tool_result", clearVerificationFlag);
	pi.on("tool_execution_end", clearVerificationFlag);

	pi.on("agent_before_settle", (event: any, _ctx: any) => {
		const mode = effectiveMode();
		if (mode === "off") return undefined;
		if (!edited || !editedSinceVerify || reminded) return undefined;
		reminded = true;
		const content =
			"Swarm gate reminder: an edit/write happened this turn and no bash verification ran after the last edit. " +
			"Review the full diff, rerun the acceptance checks yourself, and report what was verified vs what remains unverified before finishing.";
		const entries = Array.isArray(event?.entries) ? event.entries : [];
		return {
			entries: [
				...entries,
				{
					type: "custom_message",
					customType: "swarm-workflow-gate",
					content,
					display: false,
				},
			],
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
			notify(ctx, `Swarm gate mode set to ${requested}.`);
		},
	});
}
