import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readdirSync } from "node:fs";
import {
	approvePlacement,
	checkToolCall,
	confirmToolSuccess,
	createState,
	isGateEnabled,
	validatePlacementCheck,
} from "./engineering-discipline-core.mjs";

const PROMPT_SECTION = [
	"## Engineering discipline (mandatory, always on, highest priority)",
	"These rules apply before any repository action and outrank convenience:",
	"1. Before editing or creating files, read the repository's file-placement and module conventions: AGENTS.md, README.md, CONTRIBUTING.md, docs/*.md, skills/README.md, skills/*/SKILL.md, and .pi/extensions/*. If none exist, first create a convention document (AGENTS.md, README.md, or docs/conventions.md) describing where files belong, ownership, module boundaries, and dependency rules.",
	"2. Before creating a new file, call `placement_check` with path, purpose, owner (module/directory), and reason: why an existing file cannot be reused, which directory/module owns the file, and how module boundaries stay decoupled. Editing or overwriting an existing file needs no placement_check.",
	"3. Place each file in the directory/module that owns it; keep modules decoupled; avoid duplicated policy, facts, or constants; keep one source of truth and a clear, obvious project structure.",
	"4. Hard gates: edit/write are blocked until a convention is read or bootstrapped; a new-file write is blocked until placement_check approves that exact workspace-relative path. Prose does not satisfy the gate.",
	"5. Keep paths in reports relative; never print personal absolute paths, credentials, or secrets.",
	"6. This is a policy guard, not a sandbox or security boundary; bash and external writes are not fully covered. Use /engineering-discipline status|on|off only when the user explicitly asks to inspect or disable the gate; PI_ENGINEERING_DISCIPLINE=off also disables it.",
].join("\n");

function notify(ctx: any, message: string, level: "info" | "warning" = "info"): void {
	try {
		if (ctx?.ui && typeof ctx.ui.notify === "function") {
			ctx.ui.notify(message, level);
		}
	} catch {
		// Ignore UI errors in headless modes.
	}
}

function isResultError(event: any): boolean {
	const result = event?.result;
	return Boolean(event?.isError || result?.isError || result?.result?.isError);
}

function listDirectory(dir: string): string[] {
	try {
		return readdirSync(dir);
	} catch {
		return [];
	}
}

export default function engineeringDisciplineExtension(pi: ExtensionAPI): void {
	const state = createState(process.env);
	const pendingBootstrap = new Map<string, string>();

	if (typeof pi.on === "function") {
		pi.on("before_agent_start", (event: any) => {
			const sections = event?.systemPromptOptions?.sections;
			if (!sections || typeof sections !== "object") return undefined;
			if (isGateEnabled(state)) sections.engineering_discipline = PROMPT_SECTION;
			else delete sections.engineering_discipline;
			return undefined;
		});

		pi.on("tool_call", (event: any, ctx: any) => {
			const cwd = typeof ctx?.cwd === "string" && ctx.cwd ? ctx.cwd : process.cwd();
			const decision = checkToolCall({
				toolName: event?.toolName,
				input: event?.input,
				cwd,
				fsExists: existsSync,
				listDir: listDirectory,
				state,
			});
			if (decision?.block) return { block: true, reason: decision.reason };
			if (decision?.bootstrap && decision.path) {
				const key = typeof event?.toolCallId === "string" && event.toolCallId ? event.toolCallId : "anonymous";
				pendingBootstrap.set(key, decision.path);
			}
			return undefined;
		});

		pi.on("tool_execution_end", (event: any) => {
			const key = typeof event?.toolCallId === "string" && event.toolCallId ? event.toolCallId : "anonymous";
			const path = pendingBootstrap.get(key) ?? state.pendingBootstrapPath;
			if (!path) return undefined;
			confirmToolSuccess(state, { pendingBootstrapPath: path, isError: isResultError(event) });
			pendingBootstrap.delete(key);
			return undefined;
		});
	}

	if (typeof pi.registerTool === "function") {
		pi.registerTool({
			name: "placement_check",
			label: "Placement Check",
			description:
				"Record why a new file belongs at an exact workspace path (path, purpose, owner module/directory, reason) before creating it.",
			promptSnippet:
				"Before creating a new file, declare its path, purpose, owner (module/directory), and reuse/boundary reason via placement_check",
			defaultActive: true,
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", minLength: 1 },
					purpose: { type: "string", minLength: 1 },
					owner: { type: "string", minLength: 1 },
					reason: { type: "string", minLength: 1 },
				},
				required: ["path", "purpose", "owner", "reason"],
				additionalProperties: false,
			} as any,
			async execute(_toolCallId: string, params: any, _signal?: any, _onUpdate?: any, ctx?: any) {
				const cwd = typeof ctx?.cwd === "string" && ctx.cwd ? ctx.cwd : process.cwd();
				const validation = validatePlacementCheck({ input: params, cwd, fsExists: existsSync });
				if (!validation.ok) {
					return {
						isError: true,
						content: [{ type: "text", text: validation.error }],
						details: { ok: false },
					};
				}
				const record = approvePlacement(state, validation.record);
				if (!record) {
					return {
						isError: true,
						content: [{ type: "text", text: "Invalid placement_check: path could not be recorded." }],
						details: { ok: false },
					};
				}
				const suffix = validation.record.exists
					? " The file already exists; placement_check is only required for new files."
					: " New-file gate unlocked for this exact path in this session.";
				return {
					content: [{ type: "text", text: `Placement recorded for ${record.path}.${suffix}` }],
					details: { ok: true, path: record.path, approved: true },
				};
			},
		});
	}

	if (typeof pi.registerCommand === "function") {
		pi.registerCommand("engineering-discipline", {
			description: "Show, disable, or enable the engineering discipline gate for this session",
			handler: async (args: string, ctx: any) => {
				const arg = typeof args === "string" ? args.trim().toLowerCase() : "";
				if (!arg || arg === "status") {
					const paths = state.placementApproved instanceof Map ? [...state.placementApproved.keys()] : [];
					notify(
						ctx,
						`engineering-discipline enabled=${isGateEnabled(state)} envDisabled=${state.envDisabled} ` +
							`conventionsRead=${state.conventionsRead} placementApproved=${paths.length}` +
							(paths.length ? ` paths=${paths.join(",")}` : ""),
					);
					return;
				}
				if (arg === "off") {
					state.enabled = false;
					notify(ctx, "Engineering discipline gate disabled for this session.", "warning");
					return;
				}
				if (arg === "on") {
					if (state.envDisabled) {
						notify(ctx, "Engineering discipline gate stays disabled: PI_ENGINEERING_DISCIPLINE is set off.", "warning");
						return;
					}
					state.enabled = true;
					notify(ctx, "Engineering discipline gate enabled for this session.");
					return;
				}
				notify(ctx, "Usage: /engineering-discipline [status|on|off]", "warning");
			},
		});
	}
}
