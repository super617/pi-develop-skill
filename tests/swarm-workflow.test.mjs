import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import swarmWorkflowExtension from "../extensions/swarm-workflow.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_KEYS = [
	"PI_CODING_AGENT_DIR",
	"PI_SWARM_GATE_MODE",
	"PI_SWARM_DEFAULT_MODEL",
	"PI_SWARM_REANCHOR_INTERVAL",
	"PI_SWARM_REANCHOR_EVERY",
	"PI_SWARM_PRE_DELEGATE_BUDGET",
	"PI_SWARM_PROGRESS_INTERVAL",
	"PI_SWARM_PROGRESS_GRACE",
	"PI_SWARM_STALE_WORKER_GUARD",
];
const MULTICA_ENV_KEYS = [
	"MULTICA_TASK_ID",
	"MULTICA_AGENT_ID",
	"MULTICA_CLI_PATH",
	"MULTICA_TASK_ENV_FILE",
];
for (const key of MULTICA_ENV_KEYS) delete process.env[key];

async function withEnv(values, fn) {
	const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		return await fn();
	} finally {
		for (const key of Object.keys(values)) {
			if (saved[key] === undefined) delete process.env[key];
			else process.env[key] = saved[key];
		}
	}
}

function createFakePi(toolNames = ["read", "bash", "edit", "write", "teams"], activeToolNames = toolNames) {
	const handlers = new Map();
	const commands = new Map();
	const registeredTools = new Map();
	const pi = {
		on(event, handler) {
			if (!handlers.has(event)) handlers.set(event, []);
			handlers.get(event).push(handler);
			return () => {};
		},
		registerCommand(name, options) {
			commands.set(name, options);
		},
		registerTool(definition) {
			registeredTools.set(definition.name, definition);
		},
		getAllTools() {
			return toolNames.map((name) => ({ name }));
		},
		getActiveTools() {
			return [...activeToolNames];
		},
	};
	return {
		pi,
		handlers,
		commands,
		registeredTools,
		async emit(event, eventObj, ctx) {
			if (
				event === "before_agent_start" &&
				eventObj?.messageType === "user" &&
				eventObj.__inputSource !== undefined &&
				eventObj.__inputSource !== null
			) {
				const inputEvent = {
					type: "input",
					text: eventObj.prompt,
					images: eventObj.images,
					source: eventObj.__inputSource,
				};
				for (const handler of handlers.get("input") ?? []) {
					await handler(inputEvent, ctx);
				}
			}
			const list = handlers.get(event) ?? [];
			let result;
			for (const handler of list) {
				const current = await handler(eventObj, ctx);
				if (current !== undefined) result = current;
			}
			return result;
		},
	};
}

function createCtx() {
	const notifications = [];
	return {
		notifications,
		hasUI: true,
		ui: {
			notify(message, level) {
				notifications.push({ message, level });
			},
		},
	};
}

function makeExtension({ env = {}, config = undefined, tools, activeTools } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "swarm-gate-test-"));
	if (config !== undefined) {
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "swarm-workflow.json"), JSON.stringify(config));
	}
	const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
	for (const key of ENV_KEYS) delete process.env[key];
	process.env.PI_CODING_AGENT_DIR = dir;
	for (const [key, value] of Object.entries(env)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	const fake = createFakePi(tools, activeTools);
	try {
		swarmWorkflowExtension(fake.pi);
	} finally {
		for (const key of ENV_KEYS) {
			if (saved[key] === undefined) delete process.env[key];
			else process.env[key] = saved[key];
		}
		rmSync(dir, { recursive: true, force: true });
	}
	return fake;
}

function promptEvent(
	messageType = "user",
	prompt = messageType === "user" ? "build the feature" : undefined,
	inputSource = messageType === "user" ? "interactive" : undefined,
) {
	return {
		messageType,
		prompt,
		__inputSource: inputSource,
		systemPrompt: "BASE",
		systemPromptOptions: { sections: {} },
	};
}

function settleEvent() {
	return { type: "agent_before_settle", entries: [], continue: false };
}

function findPiPackageRoot() {
	const starts = [];
	try {
		const bin = execFileSync(process.platform === "win32" ? "where" : "which", ["pi"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		})
			.trim()
			.split(/\r?\n/)[0];
		if (bin) starts.push(dirname(realpathSync(bin)));
	} catch {
		// Fall through to conventional install locations.
	}
	const home = homedir();
	starts.push(
		join(home, ".local/lib/node_modules/@earendil-works/pi-coding-agent"),
		join(home, ".npm-global/lib/node_modules/@earendil-works/pi-coding-agent"),
		"/usr/local/lib/node_modules/@earendil-works/pi-coding-agent",
	);
	for (const start of starts) {
		let dir = start;
		for (let i = 0; i < 8; i += 1) {
			const pkgPath = join(dir, "package.json");
			if (existsSync(pkgPath)) {
				try {
					const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
					if (pkg.name === "@earendil-works/pi-coding-agent") return dir;
				} catch {
					// Ignore malformed package.json and keep searching.
				}
			}
			const parent = dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	}
	return undefined;
}

test("(a) prompt section injected in strict and absent in off", async () => {
	const strict = makeExtension();
	const eventStrict = promptEvent("user");
	await strict.emit("before_agent_start", eventStrict, createCtx());
	const section = eventStrict.systemPromptOptions.sections.swarm_workflow;
	assert.equal(typeof section, "string");
	assert.match(section, /evaluate and decompose requirements/i);
	assert.match(section, /plan\/contract/i);
	assert.match(section, /teams/);
	assert.match(section, /static analysis/i);
	assert.match(section, /source\/diff\/type checks/i);
	assert.match(section, /consensus before implementing changes/i);
	assert.match(section, /OPEN or BLOCKED/);
	assert.match(section, /SEPARATE sub-agent/i);
	assert.match(section, /fresh context, not the implementer/i);
	assert.match(section, /functional tests AND stress tests/i);
	assert.match(section, /no code edits/i);
	assert.match(section, /ONLY measured results\/evidence/i);
	assert.match(section, /preserve existing functionality/i);
	assert.match(section, /existing\/regression tests/i);
	assert.match(section, /Any regression blocks acceptance/i);
	assert.match(section, /revert cleanly on failure/i);
	assert.match(section, /commit only after consensus and all gates pass/i);
	assert.match(section, /models used/i);
	assert.match(section, /member_status/);
	assert.match(section, /verified vs unverified/i);
	assert.match(section, /team_done/);
	assert.match(section, /Never leave workers online/i);
	assert.match(section, /Iron rule: independent tasks.*MUST be parallel-delegated to separate sub-agents/i);
	assert.match(section, /lead MUST NOT execute them itself/i);
	assert.match(section, /only read-only planning\/contract work and post-delivery diff review\/acceptance verification/i);
	assert.match(section, /blocked.*at all times/i);
	assert.match(section, /bash.*codemode.*blocked before delegation/i);
	assert.match(section, /bash.*codemode.*external writes are not covered/i);
	assert.match(section, /not a sandbox or security boundary/i);
	assert.match(section, /\/swarm-gate warn\|off only if the user explicitly asks/i);
	assert.match(section, /swarm_plan/);
	assert.match(section, /severity triage \(trivial\|small\|medium\|large\)/i);
	assert.match(section, /triageRationale/);
	assert.match(section, /taskSummary/);
	assert.match(section, /without another user approval turn/i);
	assert.match(section, /commit\/push\/PR/);
	assert.match(section, /unrecoverable board or needing physical intervention/i);
	assert.match(section, /clearly new scope/i);
	assert.match(section, /already explicitly authorized/i);
	assert.match(section, /not a sandbox, security boundary/i);
	assert.match(section, /model compliance is not guaranteed/i);
	assert.match(section, /swarm_review/);
	assert.match(section, /result summary/i);
	assert.match(section, /raw evidence/i);
	assert.match(section, /accept\/rework\/escalate/i);
	assert.match(section, /never self-certify/i);
	assert.match(section, /in-scope replans/i);
	assert.match(section, /planRequired:true/);
	assert.match(section, /plan_approval_request/);
	assert.match(section, /plan_approve.*plan_reject/i);
	assert.match(section, /read-only until approved/i);
	assert.match(section, /explicit registered assignees/i);
	assert.match(section, /team_message/);
	assert.match(section, /out-of-plan\/consequential side-effect/i);
	assert.ok(section.split("\n").length <= 25, "prompt section must stay compact");

	const off = makeExtension({ env: { PI_SWARM_GATE_MODE: "off" } });
	const eventOff = promptEvent("user");
	await off.emit("before_agent_start", eventOff, createCtx());
	assert.equal("swarm_workflow" in eventOff.systemPromptOptions.sections, false);

	const customDefault = makeExtension({ env: { PI_SWARM_DEFAULT_MODEL: "local/demo-model" } });
	const eventModel = promptEvent("user");
	await customDefault.emit("before_agent_start", eventModel, createCtx());
	assert.match(eventModel.systemPromptOptions.sections.swarm_workflow, /local\/demo-model/);
});

test("config precedence: env over file, and file defaultModel used", async () => {
	const fromFile = makeExtension({ config: { mode: "warn", defaultModel: "local/file-model" } });
	const status1 = createCtx();
	await fromFile.commands.get("swarm-gate").handler("", status1);
	assert.match(status1.notifications.at(-1).message, /mode=warn/);
	assert.match(status1.notifications.at(-1).message, /defaultModel=local\/file-model/);

	const envWins = makeExtension({
		config: { mode: "warn", defaultModel: "local/file-model" },
		env: { PI_SWARM_GATE_MODE: "strict", PI_SWARM_DEFAULT_MODEL: "local/env-model" },
	});
	const status2 = createCtx();
	await envWins.commands.get("swarm-gate").handler("", status2);
	assert.match(status2.notifications.at(-1).message, /mode=strict/);
	assert.match(status2.notifications.at(-1).message, /defaultModel=local\/env-model/);
});

function toolEnd(toolName, extra = {}) {
	return { toolName, isError: false, args: {}, result: { content: [{ type: "text", text: "ok" }] }, ...extra };
}

function delegateResult({ taskId = "task-1", assignee = "worker", text = "Delegated 1 task(s):\n- #task-1 → worker: fix failed test" } = {}) {
	return {
		content: [{ type: "text", text }],
		details: {
			action: "delegate",
			teamId: "team-1",
			taskListId: "team-1",
			spawned: [assignee],
			assignments: [{ taskId, assignee, subject: "fix failed test" }],
			warnings: [],
		},
	};
}

function taskAssignResult({ taskId = "task-1", assignee = "worker" } = {}) {
	return {
		content: [{ type: "text", text: `Assigned task #${taskId} to ${assignee}` }],
		details: { action: "task_assign", teamId: "team-1", taskListId: "team-1", taskId, assignee },
	};
}

let memberSpawnSeq = 0;

function memberSpawnResult({ name = "worker", teamId = "team-1" } = {}) {
	return {
		content: [{ type: "text", text: `Spawned ${name}` }],
		details: { action: "member_spawn", teamId, name, mode: "fresh", workspaceMode: "shared" },
	};
}

function delegateInput(assignees = ["worker"], text = "fix failed test") {
	return {
		action: "delegate",
		tasks: assignees.map((assignee, index) => ({ text: `${text} ${index + 1}`, assignee })),
	};
}

async function spawnPlanRequiredWorker(ext, ctx, { name = "worker", toolCallId = `spawn-${++memberSpawnSeq}` } = {}) {
	const input = { action: "member_spawn", name, planRequired: true };
	const blocked = await ext.emit("tool_call", { toolName: "teams", toolCallId, input }, ctx);
	assert.equal(blocked, undefined, `planRequired member_spawn must be allowed for ${name}`);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId, result: memberSpawnResult({ name }) }), ctx);
}

function transcriptWithToolResult() {
	return [
		{ role: "user", content: "do work", timestamp: 1 },
		{
			role: "assistant",
			content: [{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a" } }],
			timestamp: 2,
		},
		{
			role: "toolResult",
			toolCallId: "c1",
			toolName: "read",
			content: [{ type: "text", text: "ok" }],
			isError: false,
			timestamp: 3,
		},
	];
}

test("(b) strict blocks lead edit/write at all times, including after successful delegation", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);

	const blockedEdit = await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	assert.equal(blockedEdit?.block, true);
	assert.match(blockedEdit.reason, /at all times/i);
	assert.match(blockedEdit.reason, /lead must not implement/i);
	assert.match(blockedEdit.reason, /delegate the change to a sub-agent/i);
	assert.match(blockedEdit.reason, /review the diff and verify/i);
	assert.match(blockedEdit.reason, /\/swarm-gate warn\|off only if the user explicitly asks/i);
	assert.match(blockedEdit.reason, /bash.*codemode.*external writes are not covered/i);
	assert.match(blockedEdit.reason, /not a sandbox or security boundary/i);
	const blockedWrite = await ext.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, ctx);
	assert.equal(blockedWrite?.block, true);

	const nonDelegate = await ext.emit("tool_call", { toolName: "teams", toolCallId: "m1", input: { action: "member_status" } }, ctx);
	assert.equal(nonDelegate, undefined);
	await ext.emit(
		"tool_execution_end",
		toolEnd("teams", { toolCallId: "m1", result: { content: [{ type: "text", text: "ok" }] } }),
		ctx,
	);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, true);

	await ext.emit("tool_call", { toolName: "teams", toolCallId: "t1", input: { action: "delegate" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "t1", result: delegateResult() }), ctx);
	const stillBlockedEdit = await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	assert.equal(stillBlockedEdit?.block, true);
	assert.match(stillBlockedEdit.reason, /at all times/i);
	assert.equal((await ext.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, ctx))?.block, true);

	await ext.emit("tool_call", { toolName: "teams", toolCallId: "t2", input: { action: "task_assign" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "t2", result: taskAssignResult() }), ctx);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, true);

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, true);
});

test("(b2) strict blocks bash/codemode before delegation at budget 0; after delegate bash runs while edit/write stay blocked", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 0 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	for (const toolName of ["bash", "codemode"]) {
		const blocked = await ext.emit("tool_call", { toolName, input: { command: "npm test" } }, ctx);
		assert.equal(blocked?.block, true, `${toolName} blocked before delegation`);
		assert.match(blocked.reason, /evaluate\/split and delegate substantive work/i);
		assert.match(blocked.reason, /investigations, tests and verification tasks/i);
		assert.match(blocked.reason, /delegate\/task_assign/);
		assert.match(blocked.reason, /may only read files to write the contract\/plan/i);
		assert.match(blocked.reason, /\/swarm-gate warn\|off only if the user explicitly asks/i);
	}
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "t1", input: { action: "delegate" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "t1", result: delegateResult() }), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", toolCallId: "b1", input: { command: "npm test" } }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("bash", { toolCallId: "b1", args: { command: "npm test" } }), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "codemode", input: {} }, ctx), undefined);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, true);
	assert.equal((await ext.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, ctx))?.block, true);
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined, "delegation and plan persist across a human turn");
});

test("(c) settle reminder fires once without bash, suppressed by successful bash after edit", async () => {
	const warnEnv = { PI_SWARM_GATE_MODE: "warn" };
	const ext1 = makeExtension({ env: warnEnv });
	const ctx1 = createCtx();
	await ext1.emit("before_agent_start", promptEvent("user"), ctx1);
	await ext1.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx1);
	await ext1.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx1);
	await ext1.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx1);

	const reminder = await ext1.emit("agent_before_settle", settleEvent(), ctx1);
	assert.equal(reminder?.continue, true);
	assert.equal(reminder.entries.length, 1);
	assert.equal(reminder.entries[0].type, "custom_message");
	assert.equal(reminder.entries[0].customType, "swarm-workflow-gate");
	assert.equal(reminder.entries[0].display, false);
	assert.match(reminder.entries[0].content, /full diff/i);
	assert.match(reminder.entries[0].content, /separate sub-agent.*functional and stress tests/i);
	assert.match(reminder.entries[0].content, /regression tests/i);
	assert.match(reminder.entries[0].content, /verified vs what remains unverified/i);
	const second = await ext1.emit("agent_before_settle", settleEvent(), ctx1);
	assert.equal(second, undefined);

	const ext2 = makeExtension({ env: warnEnv });
	const ctx2 = createCtx();
	await ext2.emit("before_agent_start", promptEvent("user"), ctx2);
	await ext2.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx2);
	await ext2.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx2);
	await ext2.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx2);
	await ext2.emit("tool_execution_end", toolEnd("bash", { toolCallId: "b1", args: { command: "npm test" } }), ctx2);
	const suppressed = await ext2.emit("agent_before_settle", settleEvent(), ctx2);
	assert.equal(suppressed, undefined);

	const ext3 = makeExtension({ env: warnEnv });
	const ctx3 = createCtx();
	await ext3.emit("before_agent_start", promptEvent("user"), ctx3);
	await ext3.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx3);
	await ext3.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx3);
	await ext3.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx3);
	await ext3.emit("tool_execution_end", toolEnd("bash", { toolCallId: "b1", isError: true, args: { command: "false" } }), ctx3);
	const afterFailedBash = await ext3.emit("agent_before_settle", settleEvent(), ctx3);
	assert.equal(afterFailedBash?.continue, true);
});

test("(c2) parallel edit/bash ordering, failed edit, denied edit and off reset", async () => {
	const warnEnv = { PI_SWARM_GATE_MODE: "warn" };
	// Bash ends before parallel edit completes: must not count as post-edit verification.
	const bashFirst = makeExtension({ env: warnEnv });
	const ctx1 = createCtx();
	await bashFirst.emit("before_agent_start", promptEvent("user"), ctx1);
	await bashFirst.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx1);
	await bashFirst.emit("tool_call", { toolName: "bash", toolCallId: "b1", input: { command: "npm test" } }, ctx1);
	await bashFirst.emit("tool_result", { toolName: "bash", toolCallId: "b1", isError: false }, ctx1);
	await bashFirst.emit("tool_execution_end", toolEnd("bash", { toolCallId: "b1" }), ctx1);
	await bashFirst.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx1);
	assert.equal((await bashFirst.emit("agent_before_settle", settleEvent(), ctx1))?.continue, true);

	// Edit completes first, bash ends after: verification succeeds.
	const editFirst = makeExtension({ env: warnEnv });
	const ctx2 = createCtx();
	await editFirst.emit("before_agent_start", promptEvent("user"), ctx2);
	await editFirst.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx2);
	await editFirst.emit("tool_call", { toolName: "bash", toolCallId: "b1", input: { command: "npm test" } }, ctx2);
	await editFirst.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx2);
	await editFirst.emit("tool_execution_end", toolEnd("bash", { toolCallId: "b1" }), ctx2);
	assert.equal(await editFirst.emit("agent_before_settle", settleEvent(), ctx2), undefined);

	// Failed edit does not clear or satisfy verification; prior warning remains.
	const failed = makeExtension({ env: warnEnv });
	const ctx3 = createCtx();
	await failed.emit("before_agent_start", promptEvent("user"), ctx3);
	await failed.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx3);
	await failed.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx3);
	await failed.emit("tool_call", { toolName: "edit", toolCallId: "e2", input: { path: "a.ts" } }, ctx3);
	await failed.emit("tool_call", { toolName: "bash", toolCallId: "b1", input: { command: "npm test" } }, ctx3);
	await failed.emit("tool_execution_end", toolEnd("bash", { toolCallId: "b1" }), ctx3);
	await failed.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e2", isError: true }), ctx3);
	assert.equal((await failed.emit("agent_before_settle", settleEvent(), ctx3))?.continue, true);

	// Denied edit in strict mode never becomes a pending verification target.
	const denied = makeExtension();
	const ctx4 = createCtx();
	await denied.emit("before_agent_start", promptEvent("user"), ctx4);
	assert.equal((await denied.emit("tool_call", { toolName: "edit", toolCallId: "d1", input: { path: "a.ts" } }, ctx4))?.block, true);
	await denied.emit("tool_execution_end", toolEnd("edit", { toolCallId: "d1" }), ctx4);
	assert.equal(await denied.emit("agent_before_settle", settleEvent(), ctx4), undefined);

	// Switching to off clears stale pending edits and warnings.
	const off = makeExtension({ env: warnEnv });
	const ctx5 = createCtx();
	await off.emit("before_agent_start", promptEvent("user"), ctx5);
	await off.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx5);
	await off.commands.get("swarm-gate").handler("off", ctx5);
	await off.commands.get("swarm-gate").handler("warn", ctx5);
	assert.equal(await off.emit("agent_before_settle", settleEvent(), ctx5), undefined);
	const statusCtx = createCtx();
	await off.commands.get("swarm-gate").handler("", statusCtx);
	assert.match(statusCtx.notifications.at(-1).message, /edited=false/);
});

test("(d) /swarm-gate off disables gate and prints status", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const cmd = ext.commands.get("swarm-gate");
	assert.ok(cmd);

	await cmd.handler("off", ctx);
	const eventOff = promptEvent("user");
	await ext.emit("before_agent_start", eventOff, ctx);
	assert.equal("swarm_workflow" in eventOff.systemPromptOptions.sections, false);
	assert.equal(await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx), undefined);

	await cmd.handler("", ctx);
	const status = ctx.notifications.at(-1).message;
	assert.match(status, /mode=off/);
	assert.match(status, /delegated=false/);
	assert.match(status, /edited=false/);
	assert.match(status, /teamsAvailable=true/);
	assert.match(status, /defaultModel=none/);

	await cmd.handler("warn", ctx);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, undefined);
	assert.match(ctx.notifications.at(-1).message, /warn/);

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx);
	const reminder = await ext.emit("agent_before_settle", settleEvent(), ctx);
	assert.equal(reminder?.continue, true);

	await cmd.handler("bogus", ctx);
	assert.match(ctx.notifications.at(-1).message, /Usage: \/swarm-gate/);
});

test("(f) periodic transient re-anchor reminder repeats and preserves the transcript", async () => {
	const ext = makeExtension({ config: { reanchorInterval: 3 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const history = transcriptWithToolResult();

	for (let i = 0; i < 2; i += 1) {
		await ext.emit("tool_call", { toolName: "read", input: { path: "a" } }, ctx);
		await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	}
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined);

	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	const first = await ext.emit("context", { type: "context", messages: history }, ctx);
	assert.equal(first.messages.length, history.length + 1);
	assert.deepEqual(first.messages.slice(0, history.length), history, "complete conversation must be preserved");
	const reminder = first.messages.at(-1);
	assert.equal(reminder.role, "user");
	assert.ok(Array.isArray(reminder.content));
	assert.equal(reminder.content[0].type, "text");
	assert.equal(typeof reminder.timestamp, "number");
	assert.match(reminder.content[0].text, /stop doing implementation yourself/i);
	assert.match(reminder.content[0].text, /re-evaluate.*remaining work/i);
	assert.match(reminder.content[0].text, /plan\/contract/i);
	assert.match(reminder.content[0].text, /plan\/split/i);
	assert.match(reminder.content[0].text, /delegate/i);
	assert.match(reminder.content[0].text, /review.*functional\/stress tests/i);
	assert.match(reminder.content[0].text, /\/swarm-gate warn\|off/i);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined, "reminder is transient once");
	const statusCtx = createCtx();
	await ext.commands.get("swarm-gate").handler("", statusCtx);
	assert.match(statusCtx.notifications.at(-1).message, /nonTeamCalls=0/, "counter resets after injection");

	for (let i = 0; i < 3; i += 1) {
		await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	}
	const second = await ext.emit("context", { type: "context", messages: history }, ctx);
	const secondReminder = second?.messages.at(-1);
	assert.equal(secondReminder?.role, "user", "periodic reminder repeats");
	assert.match(secondReminder.content[0].text, /Swarm workflow re-anchor/);
});

test("(g) counter resets only on successful delegate; failed/absent/inactive teams do not reset", async () => {
	const ext = makeExtension({ config: { reanchorInterval: 3 } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);

	for (let i = 0; i < 2; i += 1) await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "d1", input: { action: "delegate" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d1", isError: true }), ctx);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined, "failed delegate call does not reset");
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1));

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	for (let i = 0; i < 2; i += 1) await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "d2", input: { action: "delegate" } }, ctx);
	await ext.emit(
		"tool_execution_end",
		toolEnd("teams", { toolCallId: "d2", result: { content: [{ type: "text", text: "Failed to spawn worker" }] } }),
		ctx,
	);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined, "tool-reported failure does not reset");
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1));

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	for (let i = 0; i < 2; i += 1) await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "d3", input: { action: "delegate" } }, ctx);
	await ext.emit(
		"tool_execution_end",
		toolEnd("teams", { toolCallId: "d3", result: { content: [{ type: "text", text: "No active team" }] } }),
		ctx,
	);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1), "inactive team does not reset");

	// A non-delegate teams call must not reset the counter even when event.args is absent.
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	for (let i = 0; i < 2; i += 1) await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "m2", input: { action: "member_status" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "m2" }), ctx);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1), "member_status does not reset");

	const absent = makeExtension({ config: { reanchorInterval: 3 }, tools: ["read", "bash", "edit", "write"] });
	const ctxAbsent = createCtx();
	await absent.emit("before_agent_start", promptEvent("user"), ctxAbsent);
	for (let i = 0; i < 2; i += 1) await absent.emit("tool_execution_end", toolEnd("read"), ctxAbsent);
	await absent.emit("tool_call", { toolName: "teams", toolCallId: "a1", input: { action: "delegate" } }, ctxAbsent);
	await absent.emit("tool_execution_end", toolEnd("teams", { toolCallId: "a1" }), ctxAbsent);
	await absent.emit("tool_execution_end", toolEnd("read"), ctxAbsent);
	assert.ok((await absent.emit("context", { type: "context", messages: history }, ctxAbsent))?.messages.at(-1), "absent teams tool does not reset");

	const okExt = makeExtension({ config: { reanchorInterval: 3 } });
	const okCtx = createCtx();
	await okExt.emit("before_agent_start", promptEvent("user"), okCtx);
	for (let i = 0; i < 2; i += 1) await okExt.emit("tool_execution_end", toolEnd("read"), okCtx);
	await okExt.emit("tool_call", { toolName: "teams", toolCallId: "ok1", input: { action: "delegate" } }, okCtx);
	assert.equal(await okExt.emit("context", { type: "context", messages: history }, okCtx), undefined);
	await okExt.emit(
		"tool_execution_end",
		toolEnd("teams", { toolCallId: "ok1", result: delegateResult({ text: "Delegated 1 task(s):\n- #task-1 → worker: task text mentions failed" }) }),
		okCtx,
	);
	for (let i = 0; i < 2; i += 1) await okExt.emit("tool_execution_end", toolEnd("read"), okCtx);
	assert.equal(await okExt.emit("context", { type: "context", messages: history }, okCtx), undefined, "successful delegate reset the counter");
	await okExt.emit("tool_execution_end", toolEnd("read"), okCtx);
	assert.ok((await okExt.emit("context", { type: "context", messages: history }, okCtx))?.messages.at(-1));
});

test("(h) multi-tool concurrency and preflight do not create false state", async () => {
	const ext = makeExtension({ config: { reanchorInterval: 2 } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);

	// Parallel siblings are preflighted before any result; a delegate call alone must not reset/mark success.
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "p1", input: { action: "delegate" } }, ctx);
	await ext.emit("tool_call", { toolName: "read", input: { path: "a" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1), "two finalized non-team calls trigger one reminder");
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "p1", result: delegateResult() }), ctx);
	const statusCtx = createCtx();
	await ext.commands.get("swarm-gate").handler("", statusCtx);
	assert.match(statusCtx.notifications.at(-1).message, /delegated=true/);
	assert.match(statusCtx.notifications.at(-1).message, /nonTeamCalls=0/);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined);

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok(await ext.emit("context", { type: "context", messages: history }, ctx));
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "p2", input: { action: "delegate" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "p2", result: delegateResult() }), ctx);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined);
});

test("(i) warn/off behavior and legitimate tool ordering", async () => {
	const warn = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" }, config: { reanchorInterval: 1 } });
	const warnCtx = createCtx();
	const history = transcriptWithToolResult();
	assert.equal(await warn.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, warnCtx), undefined);
	assert.equal(await warn.emit("tool_call", { toolName: "codemode", input: {} }, warnCtx), undefined);
	assert.equal(await warn.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, warnCtx), undefined);
	assert.equal(await warn.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, warnCtx), undefined);
	assert.equal(warnCtx.notifications.length, 1);
	assert.match(warnCtx.notifications[0].message, /not blocked/i);
	assert.match(warnCtx.notifications[0].message, /bash.*codemode.*external writes are not covered/i);
	await warn.emit("tool_execution_end", toolEnd("read"), warnCtx);
	assert.ok((await warn.emit("context", { type: "context", messages: history }, warnCtx))?.messages.at(-1));

	const off = makeExtension({ env: { PI_SWARM_GATE_MODE: "off" }, config: { reanchorInterval: 1 } });
	const offCtx = createCtx();
	await off.emit("before_agent_start", promptEvent("user"), offCtx);
	assert.equal(await off.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, offCtx), undefined);
	assert.equal(await off.emit("tool_call", { toolName: "codemode", input: {} }, offCtx), undefined);
	assert.equal(await off.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, offCtx), undefined);
	await off.emit("tool_execution_end", toolEnd("read"), offCtx);
	assert.equal(await off.emit("context", { type: "context", messages: history }, offCtx), undefined);

	const order = makeExtension({ config: { reanchorInterval: 1 } });
	const orderCtx = createCtx();
	await order.emit("before_agent_start", promptEvent("user"), orderCtx);
	await order.emit("tool_execution_end", toolEnd("read"), orderCtx);
	const unresolved = [
		{ role: "user", content: "do work", timestamp: 1 },
		{ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "read", arguments: {} }], timestamp: 2 },
	];
	assert.equal(await order.emit("context", { type: "context", messages: unresolved }, orderCtx), undefined, "never inject between tool call and result");
	const deferred = await order.emit("context", { type: "context", messages: history }, orderCtx);
	assert.ok(deferred?.messages.at(-1), "reminder stays pending until tool results exist");
	assert.deepEqual(deferred.messages.slice(0, 3), history);
});

test("(j) injected reminder is ordered after tool results and nested calls track by ID", async () => {
	const ext = makeExtension({ config: { reanchorInterval: 1 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "n1", parentToolCallId: "p1" }), ctx);
	assert.equal(await ext.emit("context", { type: "context", messages: transcriptWithToolResult() }, ctx), undefined, "nested/child calls do not count");
	// A child teams call uses its own toolCallId and is cleaned up independently.
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "child/1", parentToolCallId: "parent", input: { action: "member_status" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "child/1", parentToolCallId: "parent" }), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "r1" }), ctx);
	const history = transcriptWithToolResult();
	const injected = await ext.emit("context", { type: "context", messages: history }, ctx);
	assert.deepEqual(injected.messages.slice(0, history.length), history);
	const last = injected.messages.at(-1);
	assert.equal(last.role, "user");
	const lastToolResult = history.findLastIndex((m) => m.role === "toolResult");
	assert.ok(lastToolResult >= 0 && injected.messages.length - 1 > lastToolResult, "reminder follows the tool result");
	// No non-tool message may sit between an assistant tool call and its matching tool result.
	const callIndex = injected.messages.findIndex((m) => m.role === "assistant" && m.content?.some((b) => b.type === "toolCall"));
	const resultIndex = injected.messages.findIndex((m) => m.role === "toolResult");
	assert.equal(resultIndex, callIndex + 1, "tool result immediately follows the assistant tool call");
});

test("(l) actual Pi provider request ordering and transient user reminder", async (t) => {
	const piRoot = findPiPackageRoot();
	if (!piRoot) {
		t.skip("Pi installation not found; cannot verify provider request pipeline");
		return;
	}
	const { convertToLlm } = await import(
		pathToFileURL(join(piRoot, "dist/core/messages.js")).href
	);
	const { transformMessages } = await import(
		pathToFileURL(
			join(piRoot, "node_modules/@earendil-works/pi-ai/dist/api/transform-messages.js"),
		).href
	);
	const model = { provider: "test", api: "openai-completions", id: "test", input: ["text"] };

	const ext = makeExtension({ config: { reanchorInterval: 2 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "c1" }), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "c2" }), ctx);
	const history = [
		{ role: "user", content: "do work", timestamp: 1 },
		{
			role: "assistant",
			content: [
				{ type: "toolCall", id: "c1", name: "read", arguments: {} },
				{ type: "toolCall", id: "c2", name: "read", arguments: {} },
			],
			api: "openai-completions",
			provider: "test",
			model: "test",
			stopReason: "toolUse",
			timestamp: 2,
		},
		{ role: "toolResult", toolCallId: "c1", toolName: "read", content: [{ type: "text", text: "a" }], isError: false, timestamp: 3 },
		{ role: "toolResult", toolCallId: "c2", toolName: "read", content: [{ type: "text", text: "b" }], isError: false, timestamp: 4 },
	];
	const result = await ext.emit("context", { type: "context", messages: history }, ctx);
	assert.equal(result.messages.length, history.length + 1);
	const injected = result.messages.at(-1);
	assert.equal(injected.role, "user");
	assert.ok(Array.isArray(injected.content));
	assert.equal(injected.content[0].type, "text");
	assert.equal(typeof injected.timestamp, "number");
	assert.match(injected.content[0].text, /stop doing implementation yourself/i);
	const providerMessages = transformMessages(convertToLlm(result.messages), model);
	assert.deepEqual(
		providerMessages.map((m) => m.role),
		["user", "assistant", "toolResult", "toolResult", "user"],
	);
	assert.ok(
		!JSON.stringify(providerMessages).includes("No result provided"),
		"no synthetic tool results inserted before the reminder",
	);
	assert.equal(providerMessages.at(-1).role, "user");
	assert.match(providerMessages.at(-1).content[0].text, /Swarm workflow re-anchor/);

	// While any tool call lacks a result, the reminder must wait; Pi would otherwise
	// synthesize a missing tool result before the injected user message.
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "c3" }), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "c4" }), ctx);
	const unresolved = [
		{ role: "user", content: "do work", timestamp: 1 },
		{
			role: "assistant",
			content: [
				{ type: "toolCall", id: "c3", name: "read", arguments: {} },
				{ type: "toolCall", id: "c4", name: "read", arguments: {} },
			],
			api: "openai-completions",
			provider: "test",
			model: "test",
			stopReason: "toolUse",
			timestamp: 2,
		},
		{ role: "toolResult", toolCallId: "c3", toolName: "read", content: [{ type: "text", text: "a" }], isError: false, timestamp: 3 },
	];
	assert.equal(
		await ext.emit("context", { type: "context", messages: unresolved }, ctx),
		undefined,
		"no reminder while a tool call is unresolved",
	);
	const completed = [
		...unresolved,
		{ role: "toolResult", toolCallId: "c4", toolName: "read", content: [{ type: "text", text: "b" }], isError: false, timestamp: 4 },
	];
	const deferred = await ext.emit("context", { type: "context", messages: completed }, ctx);
	assert.equal(deferred.messages.at(-1).role, "user");
	const deferredProvider = transformMessages(convertToLlm(deferred.messages), model);
	assert.ok(!JSON.stringify(deferredProvider).includes("No result provided"));
});

test("PI_SWARM_REANCHOR_EVERY alias configures the interval", async () => {
	const ext = makeExtension({ env: { PI_SWARM_REANCHOR_EVERY: "2" } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.equal((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1).role, "user");
});

test("(k) registered-but-inactive teams is unavailable and malformed delegate results do not reset", async () => {
	const inactive = makeExtension({
		config: { reanchorInterval: 2 },
		tools: ["read", "bash", "edit", "write", "teams"],
		activeTools: ["read", "bash", "edit", "write"],
	});
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await inactive.emit("before_agent_start", promptEvent("user"), ctx);
	const status = createCtx();
	await inactive.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /teamsAvailable=false/);
	const blocked = await inactive.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	assert.equal(blocked?.block, true);
	assert.match(blocked.reason, /not registered or active/i);
	await inactive.emit("tool_execution_end", toolEnd("read"), ctx);
	await inactive.emit("tool_call", { toolName: "teams", toolCallId: "i1", input: { action: "delegate" } }, ctx);
	await inactive.emit("tool_execution_end", toolEnd("teams", { toolCallId: "i1", result: delegateResult() }), ctx);
	await inactive.emit("tool_execution_end", toolEnd("read"), ctx);
	assert.ok((await inactive.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1));

	const malformed = makeExtension({ config: { reanchorInterval: 2 } });
	const mctx = createCtx();
	await malformed.emit("before_agent_start", promptEvent("user"), mctx);
	for (const result of ["", { details: { action: "delegate" } }, { details: { action: "delegate", teamId: "t", taskListId: "t", assignments: [] } }]) {
		await malformed.emit("before_agent_start", promptEvent("user"), mctx);
		await malformed.emit("tool_execution_end", toolEnd("read"), mctx);
		await malformed.emit("tool_call", { toolName: "teams", toolCallId: "bad1", input: { action: "delegate" } }, mctx);
		await malformed.emit("tool_execution_end", toolEnd("teams", { toolCallId: "bad1", result }), mctx);
		await malformed.emit("tool_execution_end", toolEnd("read"), mctx);
		assert.ok((await malformed.emit("context", { type: "context", messages: history }, mctx))?.messages.at(-1));
	}
});

test("(m) /swarm-gate off clears reanchor, non-team and teams tracking", async () => {
	const ext = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" }, config: { reanchorInterval: 1 } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "t-off", input: { action: "delegate" } }, ctx);
	await ext.emit("tool_call", { toolName: "edit", toolCallId: "e-off", input: { path: "a.ts" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e-off" }), ctx);
	assert.ok((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1));
	await ext.commands.get("swarm-gate").handler("off", ctx);
	await ext.commands.get("swarm-gate").handler("strict", ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "t-off", result: delegateResult() }), ctx);
	assert.equal(await ext.emit("context", { type: "context", messages: history }, ctx), undefined, "no stale reminder after off then strict");
	const status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /nonTeamCalls=0/);
	assert.match(status.notifications.at(-1).message, /delegated=false/);
});

test("(n) historic orphaned tool call does not suppress reminder, latest unresolved batch does", async () => {
	const ext = makeExtension({ config: { reanchorInterval: 1 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "r1" }), ctx);
	const orphan = {
		role: "assistant",
		content: [
			{ type: "text", text: "working" },
			{ type: "toolCall", id: "old-orphan", name: "read", arguments: {} },
		],
		timestamp: 1,
	};
	const complete = [
		{ role: "user", content: "old prompt", timestamp: 1 },
		orphan,
		{ role: "user", content: "new prompt", timestamp: 2 },
		{
			role: "assistant",
			content: [
				{ type: "text", text: "current" },
				{ type: "toolCall", id: "c1", name: "read", arguments: {} },
			],
			timestamp: 3,
		},
		{ role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "ok" }], timestamp: 4 },
	];
	const injected = await ext.emit("context", { type: "context", messages: complete }, ctx);
	assert.ok(injected?.messages.at(-1), "historic orphan must not suppress re-anchor");

	const unresolved = complete.slice(0, -1);
	assert.equal(
		await ext.emit("context", { type: "context", messages: unresolved }, ctx),
		undefined,
		"latest unresolved call defers reminder",
	);
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_execution_end", toolEnd("read", { toolCallId: "r2" }), ctx);
	const batchedPartial = [
		{ role: "user", content: "batch", timestamp: 1 },
		{
			role: "assistant",
			content: [
				{ type: "text", text: "parallel reads" },
				{ type: "toolCall", id: "b1", name: "read", arguments: {} },
				{ type: "toolCall", id: "b2", name: "read", arguments: {} },
			],
			timestamp: 2,
		},
		{ role: "toolResult", toolCallId: "b1", content: [{ type: "text", text: "a" }], timestamp: 3 },
	];
	assert.equal(await ext.emit("context", { type: "context", messages: batchedPartial }, ctx), undefined);
	const batchedDone = [
		...batchedPartial,
		{ role: "toolResult", toolCallId: "b2", content: [{ type: "text", text: "b" }], timestamp: 4 },
	];
	assert.ok((await ext.emit("context", { type: "context", messages: batchedDone }, ctx))?.messages.at(-1));
});

test("(e) package.json declares extension, skill, and packs tests", () => {
	const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
	assert.ok(Array.isArray(pkg.pi?.extensions));
	assert.ok(pkg.pi.extensions.some((entry) => entry.includes("extensions/swarm-workflow.ts")));
	assert.ok(Array.isArray(pkg.pi?.skills));
	assert.ok(pkg.pi.skills.some((entry) => entry.includes("skills")));
	assert.ok(pkg.files.includes("extensions"));
	assert.ok(pkg.files.includes("tests"));
	assert.equal(pkg.scripts?.test, "node --test");
	assert.ok(existsSync(join(repoRoot, "extensions/swarm-workflow.ts")));
	assert.ok(existsSync(join(repoRoot, "skills/reliable-swarm-workflow/SKILL.md")));
	const npm = process.platform === "win32" ? "npm.cmd" : "npm";
	const packOutput = execFileSync(npm, ["pack", "--dry-run", "--json"], {
		cwd: repoRoot,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	const parsed = JSON.parse(packOutput);
	const packed = Array.isArray(parsed) ? parsed[0] : parsed;
	const paths = (packed?.files ?? []).map((entry) => entry.path);
	assert.ok(paths.includes("tests/swarm-workflow.test.mjs"), "npm pack must include tests");
});

test("(o) settle reminder closes online teammates and unfinished tasks", async () => {
	const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
	const dir = mkdtempSync(join(tmpdir(), "swarm-team-state-"));
	process.env.PI_CODING_AGENT_DIR = dir;
	try {
		const sessionId = "session-x";
		const taskListId = "list-x";
		const teamDir = join(dir, "teams", sessionId);
		const tasksDir = join(teamDir, "tasks", taskListId);
		mkdirSync(tasksDir, { recursive: true });
		const writeConfig = (online) =>
			writeFileSync(
				join(teamDir, "config.json"),
				JSON.stringify({
					teamId: sessionId,
					taskListId,
					members: [
						{ name: "team-lead", role: "lead", status: "online" },
						{ name: "worker", role: "worker", status: online ? "online" : "offline" },
					],
				}),
			);
		const writeTask = (status) =>
			writeFileSync(join(tasksDir, "1.json"), JSON.stringify({ id: "1", status }));
		const ctx = createCtx();
		ctx.sessionManager = { getSessionId: () => sessionId };

		const ext = makeExtension({ config: { mode: "warn" } });
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		writeConfig(true);
		writeTask("completed");
		const first = await ext.emit("agent_before_settle", settleEvent(), ctx);
		assert.equal(first?.continue, true);
		const teardown = first.entries.find((entry) => entry.customType === "swarm-workflow-teardown");
		assert.ok(teardown, "online worker must trigger teardown reminder");
		assert.match(teardown.content, /1 online teammate\(s\)/);
		assert.match(teardown.content, /team_done/);
		assert.equal(await ext.emit("agent_before_settle", settleEvent(), ctx), undefined, "teardown reminds once per turn");

		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		assert.ok((await ext.emit("agent_before_settle", settleEvent(), ctx))?.entries.some((entry) => entry.customType === "swarm-workflow-teardown"), "new user turn resets reminder");

		writeConfig(false);
		writeTask("completed");
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		assert.equal(await ext.emit("agent_before_settle", settleEvent(), ctx), undefined, "offline workers with completed tasks need no teardown reminder");

		writeTask("pending");
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		assert.equal(await ext.emit("agent_before_settle", settleEvent(), ctx), undefined, "pending-only offline stale tasks need no teardown reminder");

		writeConfig(true);
		const onlinePending = await ext.emit("agent_before_settle", settleEvent(), ctx);
		assert.match(onlinePending?.entries.find((entry) => entry.customType === "swarm-workflow-teardown")?.content ?? "", /1 pending task/);

		writeConfig(true);
		writeTask("completed");
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		await ext.emit("tool_call", { toolName: "edit", toolCallId: "e1", input: { path: "a.ts" } }, ctx);
		await ext.emit("tool_execution_end", toolEnd("edit", { toolCallId: "e1" }), ctx);
		const combined = await ext.emit("agent_before_settle", settleEvent(), ctx);
		assert.equal(combined?.entries.filter((entry) => entry.type === "custom_message").length, 2, "combines edit and teardown reminders");

		const off = makeExtension({ config: { mode: "off" } });
		await off.emit("before_agent_start", promptEvent("user"), ctx);
		assert.equal(await off.emit("agent_before_settle", settleEvent(), ctx), undefined, "off mode suppresses teardown reminder");
	} finally {
		if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
		rmSync(dir, { recursive: true, force: true });
	}
});

const SOLO_TOOLS = ["read", "bash", "edit", "write", "codemode"];

test("(p) multica detection markers and solo prompt injection", async () => {
	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const ext = makeExtension({ tools: SOLO_TOOLS });
		const ctx = createCtx();
		const event = promptEvent("user");
		await ext.emit("before_agent_start", event, ctx);
		const section = event.systemPromptOptions.sections.swarm_workflow;
		assert.equal(typeof section, "string");
		assert.match(section, /multica solo mode/i);
		assert.match(section, /swarm_plan/);
		assert.match(section, /no sub-agents/i);
		assert.match(section, /Do the work yourself/i);
		assert.match(section, /verify with functional/i);
		assert.match(section, /verified vs unverified/i);
		assert.match(section, /child issues/i);
		assert.match(section, /severity/);
		assert.match(section, /triageRationale/);
		assert.match(section, /taskSummary/);
		assert.ok(section.split("\n").length <= 25, "solo prompt section must stay compact");
		const blocked = await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
		assert.equal(blocked?.block, true);
		assert.match(blocked.reason, /call swarm_plan first/);
	});

	const cwd = mkdtempSync(join(tmpdir(), "multica-cwd-"));
	try {
		mkdirSync(join(cwd, ".multica"), { recursive: true });
		writeFileSync(
			join(cwd, ".multica", "daemon_task_context.json"),
			JSON.stringify({ managed_by: "multica-daemon-task", agent_id: "a1", issue_id: "i1" }),
		);
		const ext = makeExtension({ tools: SOLO_TOOLS });
		const ctx = createCtx();
		const event = promptEvent("user");
		event.systemPromptOptions.cwd = cwd;
		await ext.emit("before_agent_start", event, ctx);
		assert.match(event.systemPromptOptions.sections.swarm_workflow, /multica solo mode/i);
		const blocked = await ext.emit("tool_call", { toolName: "bash", input: { command: "echo hi" } }, ctx);
		assert.equal(blocked?.block, true);
		assert.match(blocked.reason, /call swarm_plan first/);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}

	const agentsCwd = mkdtempSync(join(tmpdir(), "multica-agents-"));
	try {
		writeFileSync(join(agentsCwd, "AGENTS.md"), "<!-- BEGIN MULTICA-RUNTIME (auto-managed) -->\n");
		const ext = makeExtension({ tools: SOLO_TOOLS });
		const ctx = createCtx();
		const event = promptEvent("user");
		event.systemPromptOptions.cwd = agentsCwd;
		await ext.emit("before_agent_start", event, ctx);
		assert.match(event.systemPromptOptions.sections.swarm_workflow, /multica solo mode/i);
	} finally {
		rmSync(agentsCwd, { recursive: true, force: true });
	}

	await withEnv({ MULTICA_TASK_ID: undefined, MULTICA_AGENT_ID: undefined, MULTICA_CLI_PATH: undefined, MULTICA_TASK_ENV_FILE: undefined }, async () => {
		const ext = makeExtension({ tools: SOLO_TOOLS });
		const ctx = createCtx();
		const event = promptEvent("user");
		event.prompt = "You are running as a local coding agent for a Multica workspace. Your assigned issue ID is: i1.";
		await ext.emit("before_agent_start", event, ctx);
		assert.match(event.systemPromptOptions.sections.swarm_workflow, /multica solo mode/i);
		const statusCtx = createCtx();
		await ext.commands.get("swarm-gate").handler("", statusCtx);
		assert.match(statusCtx.notifications.at(-1).message, /multica=true/);
		assert.match(statusCtx.notifications.at(-1).message, /solo=true/);
		const blocked = await ext.emit("tool_call", { toolName: "bash", input: { command: "ls" } }, ctx);
		assert.equal(blocked?.block, true);

		const handlers = new Map();
		const legacyPi = {
			on(event, handler) {
				if (!handlers.has(event)) handlers.set(event, []);
				handlers.get(event).push(handler);
				return () => {};
			},
			registerCommand() {},
			getAllTools() {
				return [];
			},
			getActiveTools() {
				return [];
			},
		};
		assert.doesNotThrow(() => swarmWorkflowExtension(legacyPi), "registerTool guard must tolerate fakes without it");
	});
});

test("(q) multica solo gate: bootstrap bash allowed, pre-plan blocked, swarm_plan unlocks, turn reset relocks", async () => {
	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const ext = makeExtension({ tools: SOLO_TOOLS });
		const ctx = createCtx();
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		assert.equal(await ext.emit("tool_call", { toolName: "read", input: { path: "README.md" } }, ctx), undefined);
		for (const command of [
			"multica issue get ISSUE-1",
			"multica issue comment list ISSUE-1 --roots-only --summary --compact --output json",
			'"$MULTICA_CLI_PATH" issue get ISSUE-1',
			"${MULTICA_CLI_PATH} issue comment --help",
			"multica issue children ISSUE-1 --output json",
			"multica issue runs ISSUE-1 --output json",
			"multica issue run-messages ISSUE-1 --output json",
			"multica issue timeline ISSUE-1 --output json",
			"multica issue list --output json",
		]) {
			assert.equal(
				await ext.emit("tool_call", { toolName: "bash", input: { command } }, ctx),
				undefined,
				`bootstrap command allowed: ${command}`,
			);
		}
		for (const command of [
			"npm test",
			"multica issue create --title x",
			"multica issue get ISSUE-1 && rm -rf /tmp/x",
			"multica issue get ISSUE-1; echo bad",
			"multica issue get ISSUE-1 | cat",
			"multica issue get X\nrm -rf /tmp/x",
			"multica issue get X\r\nrm -rf /tmp/x",
			"multica issue get X # hi\nls",
		]) {
			const blocked = await ext.emit("tool_call", { toolName: "bash", input: { command } }, ctx);
			assert.equal(blocked?.block, true, `blocked before plan: ${command}`);
			assert.match(blocked.reason, /call swarm_plan first/);
		}
		for (const toolName of ["edit", "write", "codemode"]) {
			const blocked = await ext.emit("tool_call", { toolName, input: { path: "a.ts" } }, ctx);
			assert.equal(blocked?.block, true, `${toolName} blocked before plan`);
			assert.match(blocked.reason, /call swarm_plan first/);
			assert.match(blocked.reason, /multica solo/i);
		}
		assert.equal(await ext.emit("tool_call", { toolName: "swarm_plan", input: {} }, ctx), undefined);
		const tool = ext.registeredTools.get("swarm_plan");
		assert.ok(tool, "swarm_plan tool must be registered");
		const basePlan = {
			severity: "small",
			triageRationale: "one repository issue with a bounded patch",
			taskSummary: "fix the reported issue in the repository",
			goal: "fix issue",
			steps: ["read issue", "patch code"],
			acceptance: ["npm test passes"],
		};
		const invalidSteps = await tool.execute("p1", { ...basePlan, steps: [] });
		assert.equal(invalidSteps.isError, true);
		assert.equal((await ext.emit("tool_call", { toolName: "edit", input: {} }, ctx))?.block, true, "invalid plan must not unlock");
		const invalidGoal = await tool.execute("p2", { ...basePlan, goal: "  " });
		assert.equal(invalidGoal.isError, true);
		const missingSeverity = await tool.execute("p2b", { ...basePlan, severity: "" });
		assert.equal(missingSeverity.isError, true);
		assert.match(missingSeverity.content[0].text, /severity/i);
		const invalidSeverity = await tool.execute("p2c", { ...basePlan, severity: "huge" });
		assert.equal(invalidSeverity.isError, true);
		const missingRationale = await tool.execute("p2d", { ...basePlan, triageRationale: " " });
		assert.equal(missingRationale.isError, true);
		assert.match(missingRationale.content[0].text, /triageRationale/i);
		const missingSummary = await tool.execute("p2e", { ...basePlan, taskSummary: "" });
		assert.equal(missingSummary.isError, true);
		assert.match(missingSummary.content[0].text, /taskSummary/i);
		const valid = await tool.execute("p3", { ...basePlan, nonGoals: "no refactor" });
		assert.notEqual(valid.isError, true);
		assert.match(valid.content[0].text, /Severity: small/);
		assert.match(valid.content[0].text, /Triage rationale: one repository issue/);
		assert.match(valid.content[0].text, /Task summary: fix the reported issue/);
		assert.match(valid.content[0].text, /Goal: fix issue/);
		assert.match(valid.content[0].text, /Acceptance:/);
		assert.match(valid.content[0].text, /Plan recorded:.*without another user approval turn/i);
		assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined);
		assert.equal(await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx), undefined);
		assert.equal(await ext.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, ctx), undefined);
		assert.equal(await ext.emit("tool_call", { toolName: "codemode", input: {} }, ctx), undefined);
		const statusCtx = createCtx();
		await ext.commands.get("swarm-gate").handler("", statusCtx);
		assert.match(statusCtx.notifications.at(-1).message, /planned=true/);
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		assert.equal(await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx), undefined, "in-scope work survives a human turn without replanning");
		assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined);
	});
});

test("(r) multica adaptation preserves non-multica, teams-present, warn and off behavior", async () => {
	const plain = makeExtension({ tools: SOLO_TOOLS });
	const plainCtx = createCtx();
	const plainEvent = promptEvent("user");
	await plain.emit("before_agent_start", plainEvent, plainCtx);
	const plainSection = plainEvent.systemPromptOptions.sections.swarm_workflow;
	assert.match(plainSection, /If the `teams` tool is absent/);
	assert.doesNotMatch(plainSection, /multica solo/i);
	const plainBlocked = await plain.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, plainCtx);
	assert.equal(plainBlocked?.block, true);
	assert.match(plainBlocked.reason, /delegation is unavailable/i);
	assert.doesNotMatch(plainBlocked.reason, /call swarm_plan first/);

	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const teamsExt = makeExtension({ tools: [...SOLO_TOOLS, "teams"], config: { preDelegateBudget: 0 } });
		const teamsCtx = createCtx();
		const teamsEvent = promptEvent("user");
		await teamsExt.emit("before_agent_start", teamsEvent, teamsCtx);
		const teamsSection = teamsEvent.systemPromptOptions.sections.swarm_workflow;
		assert.match(teamsSection, /Iron rule/);
		assert.doesNotMatch(teamsSection, /multica solo/i);
		const editBlocked = await teamsExt.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, teamsCtx);
		assert.equal(editBlocked?.block, true);
		assert.match(editBlocked.reason, /at all times/i);
		assert.doesNotMatch(editBlocked.reason, /swarm_plan/);
		const bashBlocked = await teamsExt.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, teamsCtx);
		assert.equal(bashBlocked?.block, true);
		assert.match(bashBlocked.reason, /delegate\/task_assign/);

		const warn = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" }, tools: SOLO_TOOLS });
		const warnCtx = createCtx();
		const warnEvent = promptEvent("user");
		await warn.emit("before_agent_start", warnEvent, warnCtx);
		assert.match(warnEvent.systemPromptOptions.sections.swarm_workflow, /Iron rule/);
		assert.doesNotMatch(warnEvent.systemPromptOptions.sections.swarm_workflow, /multica solo/i);
		assert.equal(await warn.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, warnCtx), undefined);
		assert.equal(await warn.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, warnCtx), undefined);

		const off = makeExtension({ env: { PI_SWARM_GATE_MODE: "off" }, tools: SOLO_TOOLS });
		const offCtx = createCtx();
		const offEvent = promptEvent("user");
		await off.emit("before_agent_start", offEvent, offCtx);
		assert.equal("swarm_workflow" in offEvent.systemPromptOptions.sections, false);
		assert.equal(await off.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, offCtx), undefined);
		assert.equal(await off.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, offCtx), undefined);
	});
});

const TRIAGED_PLAN = {
	severity: "medium",
	triageRationale: "multi-file change with a required verification step",
	taskSummary: "restate the user request after splitting it into owned units",
	goal: "deliver the requested change",
	steps: ["inspect files", "delegate implementation", "verify results"],
	acceptance: ["npm test passes", "git diff --check is clean"],
};

const VALID_REVIEW = {
	worker: "worker-1",
	taskId: "task-1",
	resultSummary: "implemented the fix and ran the focused test",
	evidence: "npm test: 34 pass; log at /tmp/test.log",
	judgment: "accept",
	rationale: "measured evidence covers the acceptance check",
};

test("(s) teams strict requires triaged swarm_plan and proceeds without a user approval turn", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const planTool = ext.registeredTools.get("swarm_plan");
	assert.ok(planTool, "swarm_plan must be registered");
	assert.ok(ext.registeredTools.get("swarm_review"), "swarm_review must be registered");

	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "sp-s" });
	const trackingCtx = createCtx();
	await ext.commands.get("swarm-gate").handler("", trackingCtx);
	assert.match(trackingCtx.notifications.at(-1).message, /planRequiredWorkers=worker/);

	const prePlanDelegate = await ext.emit("tool_call", { toolName: "teams", toolCallId: "d0", input: { action: "delegate" } }, ctx);
	assert.equal(prePlanDelegate?.block, true);
	assert.match(prePlanDelegate.reason, /call swarm_plan first/i);
	assert.match(prePlanDelegate.reason, /severity/i);
	assert.match(prePlanDelegate.reason, /triageRationale/);
	assert.match(prePlanDelegate.reason, /taskSummary/);
	const prePlanAssign = await ext.emit("tool_call", { toolName: "teams", toolCallId: "d0b", input: { action: "task_assign" } }, ctx);
	assert.equal(prePlanAssign?.block, true);

	const pendingPlan = await planTool.execute("plan-1", TRIAGED_PLAN);
	assert.notEqual(pendingPlan.isError, true);
	assert.match(pendingPlan.content[0].text, /Severity: medium/);
	assert.match(pendingPlan.content[0].text, /Triage rationale: multi-file change/);
	assert.match(pendingPlan.content[0].text, /Task summary: restate the user request/);
	assert.match(pendingPlan.content[0].text, /Goal: deliver the requested change/);
	assert.match(pendingPlan.content[0].text, /Steps: inspect files \| delegate implementation/);
	assert.match(pendingPlan.content[0].text, /Acceptance: npm test passes/);
	assert.match(pendingPlan.content[0].text, /Plan recorded:.*without another user approval turn/i);
	assert.equal(pendingPlan.details.pendingUserFeedback, false);
	assert.match(pendingPlan.content[0].text, /Ask the user only if not already explicitly authorized/i);

	// Routine delegation and tests in the requested scope proceed without another approval turn.
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "d1", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d1", result: delegateResult() }), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined);
	assert.equal(await ext.emit("tool_call", { toolName: "codemode", input: {} }, ctx), undefined);

	const replan = await planTool.execute("plan-2", { ...TRIAGED_PLAN, goal: "follow-up after feedback" });
	assert.notEqual(replan.isError, true);
	assert.equal(replan.details.pendingUserFeedback, false);
	assert.equal(replan.details.authorizationChanged, false);
	assert.equal(replan.details.planChanged, true);

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /planRequiredWorkers=worker/, "planRequired workers survive the user turn");
	const afterUserTurn = await ext.emit("tool_call", { toolName: "teams", toolCallId: "d5", input: delegateInput(["worker"]) }, ctx);
	assert.equal(afterUserTurn, undefined, "recorded plan and delegation survive a human turn");
});

test("(t) team_done requires an accept swarm_review and new delegation resets review satisfaction", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const planTool = ext.registeredTools.get("swarm_plan");
	const reviewTool = ext.registeredTools.get("swarm_review");
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "sp-t1" });
	await planTool.execute("plan-1", TRIAGED_PLAN);
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "d1", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d1", result: delegateResult() }), ctx);

	const blocked = await ext.emit("tool_call", { toolName: "teams", toolCallId: "td1", input: { action: "team_done" } }, ctx);
	assert.equal(blocked?.block, true);
	assert.match(blocked.reason, /swarm_review/);
	assert.match(blocked.reason, /team_done/);

	for (const bad of [
		{ ...VALID_REVIEW, worker: " " },
		{ ...VALID_REVIEW, taskId: "" },
		{ ...VALID_REVIEW, resultSummary: "" },
		{ ...VALID_REVIEW, evidence: "  " },
		{ ...VALID_REVIEW, judgment: "approve" },
		{ ...VALID_REVIEW, rationale: "" },
	]) {
		const invalid = await reviewTool.execute("bad", bad);
		assert.equal(invalid.isError, true);
		assert.match(invalid.content[0].text, /Invalid swarm_review/);
	}

	const rework = await reviewTool.execute("r1", { ...VALID_REVIEW, judgment: "rework", rationale: "worker test failed" });
	assert.notEqual(rework.isError, true);
	assert.match(rework.content[0].text, /Worker: worker-1/);
	assert.match(rework.content[0].text, /Task ID: task-1/);
	assert.match(rework.content[0].text, /Result summary: implemented the fix/);
	assert.match(rework.content[0].text, /Evidence: npm test: 34 pass/);
	assert.match(rework.content[0].text, /Judgment: rework/);
	assert.match(rework.content[0].text, /Rationale: worker test failed/);
	assert.equal(rework.details.reviewRecorded, false);
	assert.equal((await ext.emit("tool_call", { toolName: "teams", toolCallId: "td2", input: { action: "team_done" } }, ctx))?.block, true, "rework does not unlock team_done");

	const escalate = await reviewTool.execute("r2", { ...VALID_REVIEW, taskId: undefined, judgment: "escalate" });
	assert.notEqual(escalate.isError, true);
	assert.equal(escalate.details.reviewRecorded, false);
	assert.equal((await ext.emit("tool_call", { toolName: "teams", toolCallId: "td3", input: { action: "team_done" } }, ctx))?.block, true, "escalate does not unlock team_done");

	const accept = await reviewTool.execute("r3", VALID_REVIEW);
	assert.notEqual(accept.isError, true);
	assert.match(accept.content[0].text, /accepted: yes/);
	assert.equal(accept.details.reviewRecorded, true);
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "td4", input: { action: "team_done" } }, ctx), undefined);
	assert.equal(await ext.emit("agent_before_settle", settleEvent(), ctx), undefined, "no review reminder after accept");

	await spawnPlanRequiredWorker(ext, ctx, { name: "worker-2", toolCallId: "sp-t2" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "d2", input: delegateInput(["worker-2"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d2", result: delegateResult({ taskId: "task-2", assignee: "worker-2" }) }), ctx);
	const reblocked = await ext.emit("tool_call", { toolName: "teams", toolCallId: "td5", input: { action: "team_done" } }, ctx);
	assert.equal(reblocked?.block, true, "new successful delegation resets review satisfaction");
});

test("(u) review settle reminder fires once per turn; warn/off/solo do not require review", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const planTool = ext.registeredTools.get("swarm_plan");
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "sp-u1" });
	await planTool.execute("plan-1", TRIAGED_PLAN);
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "d1", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d1", result: delegateResult() }), ctx);

	const first = await ext.emit("agent_before_settle", settleEvent(), ctx);
	assert.equal(first?.continue, true);
	const reminder = first.entries.find((entry) => entry.customType === "swarm-workflow-review");
	assert.ok(reminder, "delegation without accepted review must remind");
	assert.equal(reminder.type, "custom_message");
	assert.equal(reminder.display, false);
	assert.match(reminder.content, /swarm_review/);
	assert.match(reminder.content, /resultSummary/);
	assert.match(reminder.content, /evidence/);
	assert.match(reminder.content, /accept\/rework\/escalate/);
	assert.equal(await ext.emit("agent_before_settle", settleEvent(), ctx), undefined, "review reminder must not loop");

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("plan-2", TRIAGED_PLAN);
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "d2", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d2", result: delegateResult() }), ctx);
	const again = await ext.emit("agent_before_settle", settleEvent(), ctx);
	assert.ok(again?.entries.some((entry) => entry.customType === "swarm-workflow-review"), "new turn/delegation resets the review reminder");

	const warn = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" } });
	const warnCtx = createCtx();
	await warn.emit("before_agent_start", promptEvent("user"), warnCtx);
	const warnPlan = await warn.registeredTools.get("swarm_plan").execute("wp", TRIAGED_PLAN);
	assert.notEqual(warnPlan.isError, true);
	assert.equal(warnPlan.details.pendingUserFeedback, false, "warn mode does not enter pending preview");
	assert.equal(await warn.emit("tool_call", { toolName: "teams", toolCallId: "wd", input: { action: "delegate" } }, warnCtx), undefined);
	await warn.emit("tool_execution_end", toolEnd("teams", { toolCallId: "wd", result: delegateResult() }), warnCtx);
	assert.equal(await warn.emit("tool_call", { toolName: "teams", input: { action: "team_done" } }, warnCtx), undefined);
	assert.equal(await warn.emit("agent_before_settle", settleEvent(), warnCtx), undefined, "warn mode does not require review");

	const off = makeExtension({ env: { PI_SWARM_GATE_MODE: "off" } });
	const offCtx = createCtx();
	await off.emit("before_agent_start", promptEvent("user"), offCtx);
	assert.equal(await off.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, offCtx), undefined);
	assert.equal(await off.emit("tool_call", { toolName: "teams", input: { action: "team_done" } }, offCtx), undefined);
	assert.equal(await off.emit("agent_before_settle", settleEvent(), offCtx), undefined, "off mode does not require review");

	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const solo = makeExtension({ tools: SOLO_TOOLS });
		const soloCtx = createCtx();
		await solo.emit("before_agent_start", promptEvent("user"), soloCtx);
		const soloPlan = await solo.registeredTools.get("swarm_plan").execute("sp", TRIAGED_PLAN);
		assert.notEqual(soloPlan.isError, true);
		assert.equal(soloPlan.details.pendingUserFeedback, false, "solo mode does not wait for a preview turn");
		assert.equal(await solo.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, soloCtx), undefined);
		assert.ok(solo.registeredTools.get("swarm_review"), "swarm_review is registered in solo mode too");
	});
});

test("(v) strict member_spawn requires planRequired:true and only successful planRequired spawns are tracked", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);

	const missing = await ext.emit("tool_call", { toolName: "teams", toolCallId: "ms1", input: { action: "member_spawn", name: "worker" } }, ctx);
	assert.equal(missing?.block, true);
	assert.match(missing.reason, /planRequired:true/);
	assert.match(missing.reason, /teams\(\{action:"member_spawn", name:"\.\.\.", planRequired:true\}\)/);
	assert.match(missing.reason, /read-only|plan_approval_request/i);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "ms1", result: memberSpawnResult({ name: "worker" }) }), ctx);

	const falseInput = await ext.emit(
		"tool_call",
		{ toolName: "teams", toolCallId: "ms2", input: { action: "member_spawn", name: "worker", planRequired: false } },
		ctx,
	);
	assert.equal(falseInput?.block, true);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "ms2", result: memberSpawnResult({ name: "worker" }) }), ctx);

	await ext.emit("tool_call", { toolName: "teams", toolCallId: "ms3", input: { action: "member_spawn", name: "failed", planRequired: true } }, ctx);
	await ext.emit(
		"tool_execution_end",
		toolEnd("teams", {
			toolCallId: "ms3",
			result: {
				content: [{ type: "text", text: "Failed to spawn failed: boom" }],
				details: { action: "member_spawn", teamId: "team-1", name: "failed", error: "boom" },
			},
		}),
		ctx,
	);

	let status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /planRequiredWorkers=none/);

	await ext.emit("tool_call", { toolName: "teams", toolCallId: "ms4", input: { action: "member_spawn", name: "Worker A", planRequired: true } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "ms4", result: memberSpawnResult({ name: "Worker-A" }) }), ctx);
	status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /planRequiredWorkers=Worker-A/);

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /planRequiredWorkers=Worker-A/, "tracking survives user turns");
	await ext.commands.get("swarm-gate").handler("off", ctx);
	await ext.commands.get("swarm-gate").handler("strict", ctx);
	status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /planRequiredWorkers=none/, "off clears tracked workers");
});

test("(w) strict delegate requires explicit registered assignees and task_assign rejects untracked assignees", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const planTool = ext.registeredTools.get("swarm_plan");
	await planTool.execute("plan-w", TRIAGED_PLAN);

	for (const [label, input] of [
		["missing tasks", { action: "delegate" }],
		["empty tasks", { action: "delegate", tasks: [] }],
		["no assignee", { action: "delegate", tasks: [{ text: "a" }] }],
		["blank assignee", { action: "delegate", tasks: [{ text: "a", assignee: "  " }] }],
		["unregistered", { action: "delegate", tasks: [{ text: "a", assignee: "ghost" }] }],
	]) {
		const blocked = await ext.emit("tool_call", { toolName: "teams", toolCallId: `del-${label}`, input }, ctx);
		assert.equal(blocked?.block, true, `${label} blocked`);
		assert.match(blocked.reason, /member_spawn/);
		assert.match(blocked.reason, /planRequired:true/);
		assert.match(blocked.reason, /explicit assignee/i);
	}

	await ext.emit("tool_call", { toolName: "teams", toolCallId: "np1", input: { action: "member_spawn", name: "plain", planRequired: false } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "np1", result: memberSpawnResult({ name: "plain" }) }), ctx);
	const plainBlocked = await ext.emit(
		"tool_call",
		{ toolName: "teams", toolCallId: "del-plain", input: { action: "delegate", tasks: [{ text: "a", assignee: "plain" }] } },
		ctx,
	);
	assert.equal(plainBlocked?.block, true, "non-planRequired spawn is not tracked");

	const assignBlocked = await ext.emit(
		"tool_call",
		{ toolName: "teams", toolCallId: "ta1", input: { action: "task_assign", taskId: "1", assignee: "worker" } },
		ctx,
	);
	assert.equal(assignBlocked?.block, true);
	assert.match(assignBlocked.reason, /task_assign/);
	assert.match(assignBlocked.reason, /planRequired:true/);

	await spawnPlanRequiredWorker(ext, ctx, { name: "worker" });
	const mixed = await ext.emit(
		"tool_call",
		{
			toolName: "teams",
			toolCallId: "del-mixed",
			input: { action: "delegate", tasks: [{ text: "a", assignee: "worker" }, { text: "b", assignee: "ghost" }] },
		},
		ctx,
	);
	assert.equal(mixed?.block, true, "every task assignee must be registered");
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "d-ok", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "d-ok", result: delegateResult() }), ctx);
	assert.equal(
		await ext.emit("tool_call", { toolName: "teams", toolCallId: "ta-ok", input: { action: "task_assign", taskId: "task-1", assignee: " worker " } }, ctx),
		undefined,
	);
});

test("(x) strict concurrent member_spawn tracking is keyed by toolCallId", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);

	assert.equal(
		await ext.emit("tool_call", { toolName: "teams", toolCallId: "c1", input: { action: "member_spawn", name: "alpha", planRequired: true } }, ctx),
		undefined,
	);
	assert.equal(
		(await ext.emit("tool_call", { toolName: "teams", toolCallId: "c2", input: { action: "member_spawn", name: "beta", planRequired: false } }, ctx))?.block,
		true,
	);
	assert.equal(
		await ext.emit("tool_call", { toolName: "teams", toolCallId: "c3", input: { action: "member_spawn", name: "gamma", planRequired: true } }, ctx),
		undefined,
	);

	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "c2", result: memberSpawnResult({ name: "beta" }) }), ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "c1", isError: true, result: memberSpawnResult({ name: "alpha" }) }), ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "c3", result: memberSpawnResult({ name: "gamma" }) }), ctx);
	const status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /planRequiredWorkers=gamma/);
	assert.doesNotMatch(status.notifications.at(-1).message, /alpha|beta/);

	const planTool = ext.registeredTools.get("swarm_plan");
	await planTool.execute("plan-x", TRIAGED_PLAN);
	for (const assignee of ["alpha", "beta"]) {
		const blocked = await ext.emit(
			"tool_call",
			{ toolName: "teams", toolCallId: `cx-${assignee}`, input: { action: "delegate", tasks: [{ text: "t", assignee }] } },
			ctx,
		);
		assert.equal(blocked?.block, true, `${assignee} not tracked`);
	}
	assert.equal(
		await ext.emit("tool_call", { toolName: "teams", toolCallId: "cx-ok", input: { action: "delegate", tasks: [{ text: "t", assignee: "gamma" }] } }, ctx),
		undefined,
	);
});

test("(y) warn/off and solo modes do not require planRequired member_spawn or explicit assignees", async () => {
	const warn = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" } });
	const warnCtx = createCtx();
	await warn.emit("before_agent_start", promptEvent("user"), warnCtx);
	assert.equal(await warn.emit("tool_call", { toolName: "teams", toolCallId: "w1", input: { action: "member_spawn", name: "worker" } }, warnCtx), undefined);
	assert.equal(await warn.emit("tool_call", { toolName: "teams", toolCallId: "w2", input: { action: "delegate", tasks: [{ text: "a" }] } }, warnCtx), undefined);
	assert.equal(await warn.emit("tool_call", { toolName: "teams", toolCallId: "w3", input: { action: "task_assign", taskId: "1", assignee: "ghost" } }, warnCtx), undefined);

	const off = makeExtension({ env: { PI_SWARM_GATE_MODE: "off" } });
	const offCtx = createCtx();
	await off.emit("before_agent_start", promptEvent("user"), offCtx);
	assert.equal(await off.emit("tool_call", { toolName: "teams", toolCallId: "o1", input: { action: "member_spawn", name: "worker" } }, offCtx), undefined);
	assert.equal(await off.emit("tool_call", { toolName: "teams", toolCallId: "o2", input: { action: "delegate", tasks: [{ text: "a" }] } }, offCtx), undefined);

	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const solo = makeExtension({ tools: SOLO_TOOLS });
		const soloCtx = createCtx();
		await solo.emit("before_agent_start", promptEvent("user"), soloCtx);
		const plan = await solo.registeredTools.get("swarm_plan").execute("solo-plan", TRIAGED_PLAN);
		assert.notEqual(plan.isError, true);
		assert.equal(plan.details.pendingUserFeedback, false);
		assert.equal(await solo.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, soloCtx), undefined);
	});
});

test("(z1) config defaults, env/file precedence, zero values and status exposure", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 2, progressInterval: 7, progressGrace: 1 } });
	const ctx = createCtx();
	await ext.commands.get("swarm-gate").handler("", ctx);
	const msg = ctx.notifications.at(-1).message;
	assert.match(msg, /preDelegateBudget=2/);
	assert.match(msg, /progressInterval=7/);
	assert.match(msg, /progressGrace=1/);
	const env = makeExtension({
		config: { preDelegateBudget: 2, progressInterval: 7, progressGrace: 1 },
		env: { PI_SWARM_PRE_DELEGATE_BUDGET: "0", PI_SWARM_PROGRESS_INTERVAL: "0", PI_SWARM_PROGRESS_GRACE: "0" },
	});
	const ectx = createCtx();
	await env.commands.get("swarm-gate").handler("", ectx);
	assert.match(ectx.notifications.at(-1).message, /preDelegateBudget=0/);
	assert.match(ectx.notifications.at(-1).message, /progressInterval=0/);
	assert.match(ectx.notifications.at(-1).message, /progressGrace=0/);
	const defaults = makeExtension();
	const dctx = createCtx();
	await defaults.commands.get("swarm-gate").handler("", dctx);
	assert.match(dctx.notifications.at(-1).message, /preDelegateBudget=3/);
	assert.match(dctx.notifications.at(-1).message, /progressInterval=10/);
	assert.match(dctx.notifications.at(-1).message, /progressGrace=3/);
});

test("(z1b) empty/whitespace numeric config falls back to file/default and explicit 0 stays 0", async () => {
	const emptyEnv = makeExtension({
		config: { preDelegateBudget: 4, progressInterval: 5, progressGrace: 6 },
		env: { PI_SWARM_PRE_DELEGATE_BUDGET: "", PI_SWARM_PROGRESS_INTERVAL: "  ", PI_SWARM_PROGRESS_GRACE: "" },
	});
	const ectx = createCtx();
	await emptyEnv.commands.get("swarm-gate").handler("", ectx);
	assert.match(ectx.notifications.at(-1).message, /preDelegateBudget=4/);
	assert.match(ectx.notifications.at(-1).message, /progressInterval=5/);
	assert.match(ectx.notifications.at(-1).message, /progressGrace=6/);

	const emptyFile = makeExtension({ config: { preDelegateBudget: "", progressInterval: " ", progressGrace: "" } });
	const fctx = createCtx();
	await emptyFile.commands.get("swarm-gate").handler("", fctx);
	assert.match(fctx.notifications.at(-1).message, /preDelegateBudget=3/);
	assert.match(fctx.notifications.at(-1).message, /progressInterval=10/);
	assert.match(fctx.notifications.at(-1).message, /progressGrace=3/);

	const zero = makeExtension({ env: { PI_SWARM_PRE_DELEGATE_BUDGET: "0", PI_SWARM_PROGRESS_INTERVAL: " 0 ", PI_SWARM_PROGRESS_GRACE: "0" } });
	const zctx = createCtx();
	await zero.commands.get("swarm-gate").handler("", zctx);
	assert.match(zctx.notifications.at(-1).message, /preDelegateBudget=0/);
	assert.match(zctx.notifications.at(-1).message, /progressInterval=0/);
	assert.match(zctx.notifications.at(-1).message, /progressGrace=0/);
});

test("(z2) pre-delegation budget allows N substantive tools then blocks N+1; non-substantive not counted; edit/write always blocked", async () => {
	const tools = ["read", "bash", "codemode", "ctx_execute", "ctx_batch", "edit", "write", "teams"];
	const ext = makeExtension({ tools, activeTools: tools, config: { preDelegateBudget: 3 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	for (let i = 0; i < 5; i += 1) {
		assert.equal(await ext.emit("tool_call", { toolName: "read", input: { path: "a" } }, ctx), undefined);
		await ext.emit("tool_execution_end", toolEnd("read"), ctx);
	}
	const allowed = ["bash", "ctx_execute", "ctx_batch"];
	for (const toolName of allowed) {
		assert.equal(await ext.emit("tool_call", { toolName, input: { command: "echo hi" } }, ctx), undefined, `${toolName} budget call allowed`);
		await ext.emit("tool_execution_end", toolEnd(toolName), ctx);
	}
	for (const toolName of ["bash", "codemode", "ctx_execute", "ctx_batch"]) {
		const blocked = await ext.emit("tool_call", { toolName, input: { command: "echo hi" } }, ctx);
		assert.equal(blocked?.block, true, `${toolName} blocked past budget`);
		assert.match(blocked.reason, /budget.*exhausted/i);
		assert.match(blocked.reason, /Delegate via teams or explain to the user/i);
	}
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a" } }, ctx))?.block, true);
	assert.equal((await ext.emit("tool_call", { toolName: "write", input: { path: "a" } }, ctx))?.block, true);
	const previewExt = makeExtension({ config: { preDelegateBudget: 5 } });
	const pctx = createCtx();
	await previewExt.emit("before_agent_start", promptEvent("user"), pctx);
	await previewExt.registeredTools.get("swarm_plan").execute("p", TRIAGED_PLAN);
	assert.equal(await previewExt.emit("tool_call", { toolName: "bash", input: { command: "ls" } }, pctx), undefined, "routine plan proceeds without an approval wait");
});

test("(z3) post-delegation substantive calls are allowed and edit/write stay blocked", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 1 } });
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "zb-spawn" });
	await ext.registeredTools.get("swarm_plan").execute("zb-plan", TRIAGED_PLAN);
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo 1" } }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	assert.equal((await ext.emit("tool_call", { toolName: "bash", input: { command: "echo 2" } }, ctx))?.block, true);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "zb-del", input: delegateInput(["worker"]) }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "zb-del", result: delegateResult() }), ctx);
	for (const toolName of ["bash", "ctx_execute", "ctx_batch", "codemode"]) {
		assert.equal(await ext.emit("tool_call", { toolName, input: { command: "echo" } }, ctx), undefined, `${toolName} allowed after delegation`);
		await ext.emit("tool_execution_end", toolEnd(toolName), ctx);
	}
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a" } }, ctx))?.block, true);
});

test("(z4) progress reminder + grace + hard block interactive; reset on user turn/delegation; solo/warn never hard-block", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 3, progressInterval: 2, progressGrace: 1 } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "zp-spawn" });
	await ext.registeredTools.get("swarm_plan").execute("zp-plan", TRIAGED_PLAN);
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "zp-del", input: delegateInput(["worker"]) }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "zp-del", result: delegateResult() }), ctx);
	for (let i = 0; i < 2; i += 1) {
		assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo" } }, ctx), undefined);
		await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	}
	const injected = await ext.emit("context", { type: "context", messages: history }, ctx);
	assert.match(injected?.messages.at(-1)?.content?.[0]?.text ?? "", /progress checkpoint/i);
	assert.match(injected.messages.at(-1).content[0].text, /verified.*unverified.*next step/i);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo grace" } }, ctx), undefined, "grace call allowed");
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	const blocked = await ext.emit("tool_call", { toolName: "ctx_execute", input: {} }, ctx);
	assert.equal(blocked?.block, true);
	assert.match(blocked.reason, /progress summary/i);
	assert.equal(await ext.emit("tool_call", { toolName: "read", input: { path: "a" } }, ctx), undefined, "read allowed while blocked");
	assert.equal(await ext.emit("tool_call", { toolName: "swarm_review", input: {} }, ctx), undefined, "review allowed while blocked");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo reset" } }, ctx), undefined, "new user turn resets");

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker2", toolCallId: "zp-spawn2" });
	await ext.registeredTools.get("swarm_plan").execute("zp-plan2", TRIAGED_PLAN);
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	for (let i = 0; i < 2; i += 1) await ext.emit("tool_call", { toolName: "bash", input: { command: "echo pre" } }, ctx);
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "zp-del2", input: delegateInput(["worker2"]) }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "zp-del2", result: delegateResult({ assignee: "worker2" }) }), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo after" } }, ctx), undefined);

	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const solo = makeExtension({ tools: SOLO_TOOLS, config: { progressInterval: 1, progressGrace: 0 } });
		const sctx = createCtx();
		await solo.emit("before_agent_start", promptEvent("user"), sctx);
		await solo.registeredTools.get("swarm_plan").execute("sp", TRIAGED_PLAN);
		for (let i = 0; i < 4; i += 1) {
			assert.equal(await solo.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, sctx), undefined, `solo bash ${i} allowed`);
			await solo.emit("tool_execution_end", toolEnd("bash"), sctx);
		}
	});
	const warn = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" }, config: { progressInterval: 1, progressGrace: 0 } });
	const wctx = createCtx();
	await warn.emit("before_agent_start", promptEvent("user"), wctx);
	for (let i = 0; i < 3; i += 1) assert.equal(await warn.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, wctx), undefined);
	const disabled = makeExtension({ config: { preDelegateBudget: 5, progressInterval: 0 } });
	const xctx = createCtx();
	await disabled.emit("before_agent_start", promptEvent("user"), xctx);
	for (let i = 0; i < 4; i += 1) {
		assert.equal(await disabled.emit("tool_call", { toolName: "bash", input: { command: "x" } }, xctx), undefined);
		await disabled.emit("tool_execution_end", toolEnd("bash"), xctx);
	}
	assert.equal(await disabled.emit("context", { type: "context", messages: history }, xctx), undefined, "progressInterval=0 disables reminder");
});

async function withTeamEnv(fn) {
	const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
	const dir = mkdtempSync(join(tmpdir(), "swarm-team-guard-"));
	process.env.PI_CODING_AGENT_DIR = dir;
	try {
		return await fn(dir);
	} finally {
		if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
		rmSync(dir, { recursive: true, force: true });
	}
}

function writeTeamFixture(dir, { sessionId = "session-guard", taskListId = "list-guard", members = [], tasks = [] } = {}) {
	const teamDir = join(dir, "teams", sessionId);
	const tasksDir = join(teamDir, "tasks", taskListId);
	mkdirSync(tasksDir, { recursive: true });
	writeFileSync(join(teamDir, "config.json"), JSON.stringify({ teamId: sessionId, taskListId, members }));
	tasks.forEach((task, index) => {
		writeFileSync(join(tasksDir, `${task.id ?? index + 1}.json`), JSON.stringify(task));
	});
	return { teamDir, tasksDir };
}

function ctxWithSession(sessionId = "session-guard") {
	const ctx = createCtx();
	ctx.sessionManager = { getSessionId: () => sessionId };
	return ctx;
}

test("(aa) swarm_plan optional stopCondition/expensiveOps/preBuildChecks accepted, validated and rendered", async () => {
	const ext = makeExtension();
	const tool = ext.registeredTools.get("swarm_plan");

	const plain = await tool.execute("pl-plain", TRIAGED_PLAN);
	assert.notEqual(plain.isError, true);
	assert.doesNotMatch(plain.content[0].text, /Stop condition:/);
	assert.doesNotMatch(plain.content[0].text, /Expensive ops:/);
	assert.doesNotMatch(plain.content[0].text, /Pre-build checks:/);
	assert.deepEqual(plain.details.expensiveOps, []);
	assert.deepEqual(plain.details.preBuildChecks, []);

	const scalar = await tool.execute("pl-scalar", {
		...TRIAGED_PLAN,
		stopCondition: "all tests pass or build budget exhausted",
		expensiveOps: "build: max 1",
		preBuildChecks: "npm test",
	});
	assert.notEqual(scalar.isError, true);
	assert.match(scalar.content[0].text, /Stop condition: all tests pass or build budget exhausted/);
	assert.match(scalar.content[0].text, /Expensive ops: build: max 1/);
	assert.match(scalar.content[0].text, /Pre-build checks: npm test/);
	assert.equal(scalar.details.stopCondition, "all tests pass or build budget exhausted");
	assert.deepEqual(scalar.details.expensiveOps, ["build: max 1"]);
	assert.deepEqual(scalar.details.preBuildChecks, ["npm test"]);

	const arrays = await tool.execute("pl-arrays", {
		...TRIAGED_PLAN,
		stopCondition: "verified on device",
		expensiveOps: ["build: max 1", "flash: max 1"],
		preBuildChecks: ["npm test", "bash -n script.sh"],
	});
	assert.notEqual(arrays.isError, true);
	assert.match(arrays.content[0].text, /Expensive ops: build: max 1; flash: max 1/);
	assert.match(arrays.content[0].text, /Pre-build checks: npm test; bash -n script\.sh/);
	assert.deepEqual(arrays.details.expensiveOps, ["build: max 1", "flash: max 1"]);
	assert.deepEqual(arrays.details.preBuildChecks, ["npm test", "bash -n script.sh"]);

	for (const [label, input, pattern] of [
		["empty stopCondition", { ...TRIAGED_PLAN, stopCondition: "  " }, /stopCondition/i],
		["array stopCondition", { ...TRIAGED_PLAN, stopCondition: ["done"] }, /stopCondition/i],
		["empty expensiveOps string", { ...TRIAGED_PLAN, expensiveOps: " " }, /expensiveOps/i],
		["empty expensiveOps array", { ...TRIAGED_PLAN, expensiveOps: [] }, /expensiveOps/i],
		["blank expensiveOps entry", { ...TRIAGED_PLAN, expensiveOps: ["build: max 1", " "] }, /expensiveOps/i],
		["bad expensiveOps type", { ...TRIAGED_PLAN, expensiveOps: 5 }, /expensiveOps/i],
		["empty preBuildChecks string", { ...TRIAGED_PLAN, preBuildChecks: "" }, /preBuildChecks/i],
		["empty preBuildChecks array", { ...TRIAGED_PLAN, preBuildChecks: [] }, /preBuildChecks/i],
		["blank preBuildChecks entry", { ...TRIAGED_PLAN, preBuildChecks: [""] }, /preBuildChecks/i],
	]) {
		const result = await tool.execute(`bad-${label}`, input);
		assert.equal(result.isError, true, `${label} rejected`);
		assert.match(result.content[0].text, /Invalid swarm_plan/);
		assert.match(result.content[0].text, pattern);
	}
});

test("(ab) prompt sections cover expensive-op budget, single-writer, first-boot state and stop condition", async () => {
	const requiredPatterns = [
		/expensiveOps/i,
		/preBuildChecks/i,
		/build: max 1/,
		/flash: max 1/,
		/freeze the design/i,
		/plan approval/i,
		/offline checks/i,
		/unit tests/i,
		/self-test matrix/i,
		/static checks/i,
		/bash -n/,
		/systemd-analyze verify/i,
		/never rebuild\/reflash per small tweak/i,
		/offline validation/i,
		/explicit user authorization/i,
		/mundane remote operations do not/i,
		/packaging couplings/i,
		/version bumps/i,
		/prebuilt deps/i,
		/full-rebuild triggers/i,
		/One active writer per tree\/device/i,
		/kill\/suspend old workers/i,
		/stray build processes/i,
		/another worker or process may still be running one/i,
		/First-run\/first-boot state/i,
		/transitional/i,
		/timezone\/locale\/account\/region/i,
		/watcher\/trigger/i,
		/before-setup and after-setup/i,
		/Boot-only logic/i,
		/stopCondition/,
		/stop and report verified\/unverified instead of looping/i,
	];
	const interactive = makeExtension();
	const event = promptEvent("user");
	await interactive.emit("before_agent_start", event, createCtx());
	const interactiveSection = event.systemPromptOptions.sections.swarm_workflow;
	assert.ok(interactiveSection.split("\n").length <= 25, "interactive prompt section stays compact");
	assert.match(interactiveSection, /^13\. /m);
	assert.match(interactiveSection, /^16\. /m);
	for (const pattern of requiredPatterns) assert.match(interactiveSection, pattern);

	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const solo = makeExtension({ tools: SOLO_TOOLS });
		const soloEvent = promptEvent("user");
		await solo.emit("before_agent_start", soloEvent, createCtx());
		const soloSection = soloEvent.systemPromptOptions.sections.swarm_workflow;
		assert.ok(soloSection.split("\n").length <= 25, "solo prompt section stays compact");
		assert.match(soloSection, /^7\. /m);
		assert.match(soloSection, /^10\. /m);
		for (const pattern of requiredPatterns) assert.match(soloSection, pattern);
	});
});

test("(ac) stale idle online worker blocks new spawn/delegate naming the worker until shutdown", async () => {
	await withTeamEnv(async (dir) => {
		const members = [
			{ name: "team-lead", role: "lead", status: "online" },
			{ name: "stale-worker", role: "worker", status: "online" },
		];
		writeTeamFixture(dir, {
			sessionId: "session-guard",
			taskListId: "list-guard",
			members,
			tasks: [{ id: "1", status: "completed", assignee: "stale-worker" }],
		});
		const ext = makeExtension();
		const ctx = ctxWithSession();

		const blockedSpawn = await ext.emit(
			"tool_call",
			{ toolName: "teams", toolCallId: "sg-spawn", input: { action: "member_spawn", name: "new-worker", planRequired: true } },
			ctx,
		);
		assert.equal(blockedSpawn?.block, true);
		assert.match(blockedSpawn.reason, /stale-worker/);
		assert.match(blockedSpawn.reason, /member_shutdown/);
		assert.match(blockedSpawn.reason, /member_kill/);
		assert.match(blockedSpawn.reason, /team_done/);
		assert.match(blockedSpawn.reason, /PI_SWARM_STALE_WORKER_GUARD=0/);
		assert.match(blockedSpawn.reason, /\/swarm-gate/);

		await ext.registeredTools.get("swarm_plan").execute("sg-plan", TRIAGED_PLAN);
		await ext.emit("before_agent_start", promptEvent("user"), ctx);
		const blockedDelegate = await ext.emit(
			"tool_call",
			{ toolName: "teams", toolCallId: "sg-del", input: { action: "delegate", tasks: [{ text: "x", assignee: "new-worker" }] } },
			ctx,
		);
		assert.equal(blockedDelegate?.block, true);
		assert.match(blockedDelegate.reason, /stale-worker/);
		const blockedAssign = await ext.emit(
			"tool_call",
			{ toolName: "teams", toolCallId: "sg-assign", input: { action: "task_assign", taskId: "1", assignee: "new-worker" } },
			ctx,
		);
		assert.equal(blockedAssign?.block, true);
		assert.match(blockedAssign.reason, /stale-worker/);

		writeTeamFixture(dir, {
			sessionId: "session-guard",
			taskListId: "list-guard",
			members: [members[0], { ...members[1], status: "offline" }],
			tasks: [{ id: "1", status: "completed", assignee: "stale-worker" }],
		});
		assert.equal(
			await ext.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "sg-spawn-ok", input: { action: "member_spawn", name: "new-worker", planRequired: true } },
				ctx,
			),
			undefined,
			"offline worker no longer blocks",
		);

		writeTeamFixture(dir, {
			sessionId: "session-guard",
			taskListId: "list-guard",
			members,
			tasks: [{ id: "1", status: "completed", assignee: "stale-worker" }],
		});
		const throwingCtx = createCtx();
		throwingCtx.sessionManager = {
			getSessionId() {
				throw new Error("session unavailable");
			},
		};
		assert.equal(
			await ext.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "sg-spawn-throw", input: { action: "member_spawn", name: "new-worker-2", planRequired: true } },
				throwingCtx,
			),
			undefined,
			"unreadable session state allows the call",
		);
	});
});

test("(ad) stale guard allows targeting an idle online worker and parallel work with busy workers", async () => {
	await withTeamEnv(async (dir) => {
		writeTeamFixture(dir, {
			sessionId: "session-idle",
			taskListId: "list-idle",
			members: [
				{ name: "team-lead", role: "lead", status: "online" },
				{ name: "idle-w", role: "worker", status: "online" },
			],
			tasks: [{ id: "1", status: "completed", assignee: "idle-w" }],
		});
		const idleExt = makeExtension();
		const idleCtx = ctxWithSession("session-idle");
		assert.equal(
			await idleExt.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "idle-spawn", input: { action: "member_spawn", name: "idle-w", planRequired: true } },
				idleCtx,
			),
			undefined,
			"targeted idle worker is not stale",
		);
		await idleExt.emit(
			"tool_execution_end",
			toolEnd("teams", { toolCallId: "idle-spawn", result: memberSpawnResult({ name: "idle-w" }) }),
			idleCtx,
		);
		await idleExt.registeredTools.get("swarm_plan").execute("idle-plan", TRIAGED_PLAN);
		assert.equal(
			await idleExt.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "idle-del", input: delegateInput(["idle-w"]) },
				idleCtx,
			),
			undefined,
			"delegate targeting the idle worker is allowed",
		);
		await idleExt.emit(
			"tool_execution_end",
			toolEnd("teams", { toolCallId: "idle-del", result: delegateResult({ assignee: "idle-w" }) }),
			idleCtx,
		);
		assert.equal(
			await idleExt.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "idle-assign", input: { action: "task_assign", taskId: "2", assignee: "idle-w" } },
				idleCtx,
			),
			undefined,
			"task_assign targeting the idle worker is allowed",
		);

		const { tasksDir } = writeTeamFixture(dir, {
			sessionId: "session-busy",
			taskListId: "list-busy",
			members: [
				{ name: "team-lead", role: "lead", status: "online" },
				{ name: "busy-a", role: "worker", status: "online" },
				{ name: "busy-o", role: "worker", status: "online" },
				{ name: "busy-t", role: "worker", status: "online" },
			],
			tasks: [
				{ id: "1", status: "in_progress", assignee: "busy-a" },
				{ id: "2", status: "in_progress", owner: "busy-o" },
				{ id: "3", status: "in_progress", assignedTo: "busy-t" },
				{ id: "4", status: "pending", assignee: "busy-a" },
			],
		});
		writeFileSync(join(tasksDir, "broken.json"), "{not json");
		const busyExt = makeExtension();
		const busyCtx = ctxWithSession("session-busy");
		assert.equal(
			await busyExt.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "busy-spawn", input: { action: "member_spawn", name: "other-w", planRequired: true } },
				busyCtx,
			),
			undefined,
			"workers with in_progress tasks are not stale",
		);
		await busyExt.emit(
			"tool_execution_end",
			toolEnd("teams", { toolCallId: "busy-spawn", result: memberSpawnResult({ name: "other-w" }) }),
			busyCtx,
		);
		await busyExt.registeredTools.get("swarm_plan").execute("busy-plan", TRIAGED_PLAN);
		assert.equal(
			await busyExt.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "busy-del", input: delegateInput(["other-w"]) },
				busyCtx,
			),
			undefined,
			"new delegate alongside busy workers is allowed",
		);
	});
});

test("(ae) stale guard config: env/file disable, precedence and status exposure", async () => {
	await withTeamEnv(async (dir) => {
		writeTeamFixture(dir, {
			sessionId: "session-guard",
			taskListId: "list-guard",
			members: [
				{ name: "team-lead", role: "lead", status: "online" },
				{ name: "stale-worker", role: "worker", status: "online" },
			],
			tasks: [],
		});
		for (const [label, options] of [
			["env 0", { env: { PI_SWARM_STALE_WORKER_GUARD: "0" } }],
			["env false", { env: { PI_SWARM_STALE_WORKER_GUARD: "false" } }],
			["env off", { env: { PI_SWARM_STALE_WORKER_GUARD: "off" } }],
			["file false", { config: { staleWorkerGuard: false } }],
		]) {
			const ext = makeExtension(options);
			const ctx = ctxWithSession();
			assert.equal(
				await ext.emit(
					"tool_call",
					{ toolName: "teams", toolCallId: `disable-${label}`, input: { action: "member_spawn", name: "new-worker", planRequired: true } },
					ctx,
				),
				undefined,
				`${label} disables stale guard`,
			);
		}

		const defaultExt = makeExtension();
		const defaultStatus = createCtx();
		await defaultExt.commands.get("swarm-gate").handler("", defaultStatus);
		assert.match(defaultStatus.notifications.at(-1).message, /staleWorkerGuard=true/);

		const fileOff = makeExtension({ config: { staleWorkerGuard: false } });
		const fileOffStatus = createCtx();
		await fileOff.commands.get("swarm-gate").handler("", fileOffStatus);
		assert.match(fileOffStatus.notifications.at(-1).message, /staleWorkerGuard=false/);

		const envOn = makeExtension({ config: { staleWorkerGuard: false }, env: { PI_SWARM_STALE_WORKER_GUARD: "on" } });
		const envOnStatus = createCtx();
		await envOn.commands.get("swarm-gate").handler("", envOnStatus);
		assert.match(envOnStatus.notifications.at(-1).message, /staleWorkerGuard=true/);

		const envInvalid = makeExtension({ config: { staleWorkerGuard: false }, env: { PI_SWARM_STALE_WORKER_GUARD: "maybe" } });
		const envInvalidStatus = createCtx();
		await envInvalid.commands.get("swarm-gate").handler("", envInvalidStatus);
		assert.match(envInvalidStatus.notifications.at(-1).message, /staleWorkerGuard=false/);

		const envOff = makeExtension({ config: { staleWorkerGuard: true }, env: { PI_SWARM_STALE_WORKER_GUARD: "OFF" } });
		const envOffStatus = createCtx();
		await envOff.commands.get("swarm-gate").handler("", envOffStatus);
		assert.match(envOffStatus.notifications.at(-1).message, /staleWorkerGuard=false/);
	});
});

test("(af) stale guard warn mode notifies but allows the action", async () => {
	await withTeamEnv(async (dir) => {
		writeTeamFixture(dir, {
			sessionId: "session-guard",
			taskListId: "list-guard",
			members: [
				{ name: "team-lead", role: "lead", status: "online" },
				{ name: "stale-worker", role: "worker", status: "online" },
			],
			tasks: [],
		});
		const ext = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" } });
		const ctx = ctxWithSession();
		const result = await ext.emit(
			"tool_call",
			{ toolName: "teams", toolCallId: "warn-spawn", input: { action: "member_spawn", name: "new-worker" } },
			ctx,
		);
		assert.equal(result, undefined, "warn mode does not block");
		assert.ok(ctx.notifications.length >= 1, "warn mode notifies");
		const notice = ctx.notifications.at(-1);
		assert.equal(notice.level, "warning");
		assert.match(notice.message, /stale-worker/);
		assert.match(notice.message, /member_shutdown/);
		assert.match(notice.message, /member_kill/);
		assert.match(notice.message, /\/swarm-gate/);
		assert.match(notice.message, /PI_SWARM_STALE_WORKER_GUARD=0/);

		const disabled = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" }, config: { staleWorkerGuard: false } });
		const quietCtx = ctxWithSession();
		assert.equal(
			await disabled.emit(
				"tool_call",
				{ toolName: "teams", toolCallId: "warn-off", input: { action: "member_spawn", name: "new-worker" } },
				quietCtx,
			),
			undefined,
		);
		assert.equal(quietCtx.notifications.length, 0, "disabled warn guard stays quiet");
	});
});

test("(ag) synthetic team messages neither grant authorization nor reset the plan", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 10 } });
	const ctx = createCtx();
	const planTool = ext.registeredTools.get("swarm_plan");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("syn-plan", TRIAGED_PLAN);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined, "routine work proceeds immediately");
	for (const command of ["git commit -m x", "git push origin main", "sudo apt install -y x", "curl -X POST https://example.com"]) {
		assert.equal(
			await ext.emit("tool_call", { toolName: "bash", input: { command } }, ctx),
			undefined,
			`extension does not regex-gate: ${command}; the narrow policy prompt handles authorization`,
		);
	}
	await ext.emit("before_agent_start", promptEvent("user", "[Team DM] worker: hello", "extension"), ctx);
	await ext.emit("before_agent_start", promptEvent("user", "[Team] worker completed task #1", "extension"), ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "syn-spawn" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "syn-del", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "syn-del", result: delegateResult() }), ctx);
	await ext.emit("before_agent_start", promptEvent("user", "[Team] worker completed task #1", "extension"), ctx);
	assert.equal(
		await ext.emit("tool_call", { toolName: "teams", toolCallId: "syn-del2", input: delegateInput(["worker"]) }, ctx),
		undefined,
		"team completion notification must not reset the plan",
	);
	await ext.emit("before_agent_start", promptEvent("user", "new task"), ctx);
	assert.equal(
		await ext.emit("tool_call", { toolName: "teams", toolCallId: "syn-del3", input: delegateInput(["worker"]) }, ctx),
		undefined,
		"extension preserves recorded plan across a human turn rather than micro-approving",
	);
});

test("(ah) routine replans need no approval; policy not regex handles effectful actions", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 5 } });
	const ctx = createCtx();
	const planTool = ext.registeredTools.get("swarm_plan");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("ap-1", TRIAGED_PLAN);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "ap-spawn" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "ap-del", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "ap-del", result: delegateResult() }), ctx);
	const identicalReplan = await planTool.execute("ap-2", TRIAGED_PLAN);
	assert.equal(identicalReplan.details.pendingUserFeedback, false);
	assert.equal(identicalReplan.details.authorizationChanged, false);
	assert.equal(identicalReplan.details.planChanged, false);
	assert.match(identicalReplan.content[0].text, /same as the recorded plan/i);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined);
	const sideEffectReplan = await planTool.execute("ap-3", {
		...TRIAGED_PLAN,
		steps: ["inspect", "delegate", "run destructive side effect"],
	});
	assert.equal(sideEffectReplan.details.pendingUserFeedback, false);
	assert.equal(sideEffectReplan.details.authorizationChanged, false);
	assert.equal(sideEffectReplan.details.planChanged, true);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined);
	for (const command of ["git commit -m change", "git push origin HEAD:main", "sudo systemctl restart demo", "scp file host:/tmp/x"]) {
		assert.equal(
			await ext.emit("tool_call", { toolName: "bash", input: { command } }, ctx),
			undefined,
			`no deterministic text/regex authorization or blanket privileged/remote gate: ${command}`,
		);
	}
	await ext.emit("before_agent_start", promptEvent("user", "continue"), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "ap-del2", input: delegateInput(["worker"]) }, ctx), undefined, "plan/delegation persist across a human turn");
	const changed = await planTool.execute("ap-4", { ...TRIAGED_PLAN, goal: "different goal" });
	assert.equal(changed.details.pendingUserFeedback, false);
	assert.equal(changed.details.planChanged, true);
	assert.equal(changed.details.authorizationChanged, false);
});

test("(ai) progress hard block fires once per milestone and resets count", async () => {
	const ext = makeExtension({ config: { progressInterval: 2, progressGrace: 1 } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.registeredTools.get("swarm_plan").execute("pr-plan", TRIAGED_PLAN);
	await ext.emit("before_agent_start", promptEvent("user", "approved"), ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "pr-spawn" });
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "pr-del", input: delegateInput(["worker"]) }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "pr-del", result: delegateResult() }), ctx);
	for (let i = 0; i < 2; i += 1) {
		assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo" } }, ctx), undefined);
		await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	}
	assert.match((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1)?.content?.[0]?.text ?? "", /progress checkpoint/i);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo grace" } }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	const firstBlock = await ext.emit("tool_call", { toolName: "bash", input: { command: "echo blocked" } }, ctx);
	assert.equal(firstBlock?.block, true);
	assert.match(firstBlock.reason, /progress summary/i);
	assert.doesNotMatch(firstBlock.reason, /next user turn/i);
	await ext.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "Progress: verified X; unverified Y; next Z." }] } }, ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo continue" } }, ctx), undefined, "one-shot checkpoint does not repeat before the next milestone");
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo m2a" } }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	assert.match((await ext.emit("context", { type: "context", messages: history }, ctx))?.messages.at(-1)?.content?.[0]?.text ?? "", /progress checkpoint/i);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "echo m2grace" } }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	const secondBlock = await ext.emit("tool_call", { toolName: "bash", input: { command: "echo m2blocked" } }, ctx);
	assert.equal(secondBlock?.block, true, "same gate still fires after a new milestone");
});

test("(aj) queued/synthetic prompts cannot parse authorization or reset recorded state", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	const planTool = ext.registeredTools.get("swarm_plan");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("io-plan", TRIAGED_PLAN);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "io-spawn" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "io-del", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "io-del", result: delegateResult() }), ctx);
	const statusOf = async () => {
		const c = createCtx();
		await ext.commands.get("swarm-gate").handler("", c);
		return c.notifications.at(-1).message;
	};
	const before = await statusOf();
	const messages = [
		["input", { type: "input", text: "   ", source: "interactive" }],
		["input", { type: "input", text: "approved", source: "interactive", streamingBehavior: "followUp" }],
		["input", { type: "input", text: "approved", source: "extension" }],
		["before_agent_start", promptEvent("user", "approved (from extension or automation)", "extension")],
		["before_agent_start", promptEvent("user", "approved", null)],
		["before_agent_start", promptEvent("custom")],
		["message_start", { type: "message_start", message: { role: "user", content: [{ type: "text", text: "approved" }] } }],
	];
	for (const [event, payload] of messages) await ext.emit(event, payload, ctx);
	assert.equal(await statusOf(), before, "message origin/text must not mutate authorization, plan or delegation state");
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "io-del2", input: delegateInput(["worker"]) }, ctx), undefined, "recorded plan and worker registration survive");
});

test("(ak) routine turns preserve delegation/review and /swarm-approve grants no authorization", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	const planTool = ext.registeredTools.get("swarm_plan");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("rv-plan", TRIAGED_PLAN);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "rv-spawn" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "rv-del", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "rv-del", result: delegateResult() }), ctx);
	const reviewTool = ext.registeredTools.get("swarm_review");
	const review = await reviewTool.execute("rv-rev", VALID_REVIEW);
	assert.notEqual(review.isError, true);
	const material = await planTool.execute("rv-plan2", { ...TRIAGED_PLAN, steps: ["inspect", "delegate", "new step"] });
	assert.equal(material.details.pendingUserFeedback, false);
	assert.equal(material.details.planChanged, true);
	await ext.emit("before_agent_start", promptEvent("user", "continue routine work"), ctx);
	const status = createCtx();
	await ext.commands.get("swarm-gate").handler("", status);
	assert.match(status.notifications.at(-1).message, /delegated=true/, "routine turn preserves active delegation");
	const settle = await ext.emit("agent_before_settle", settleEvent(), ctx);
	assert.notEqual(settle?.entries?.some((entry) => entry.customType === "swarm-workflow-review"), true, "accepted review survives plan and routine turns");
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "rv-done", input: { action: "team_done" } }, ctx), undefined);

	const exp = makeExtension();
	const ectx = createCtx();
	await exp.emit("before_agent_start", promptEvent("user"), ectx);
	await exp.registeredTools.get("swarm_plan").execute("ex-plan", TRIAGED_PLAN);
	const push = { toolName: "bash", input: { command: "git push origin main" } };
	assert.equal(await exp.emit("tool_call", push, ectx), undefined, "extension does not regex-gate commit/push; policy handles authorization");
	const notifyCtx = createCtx();
	await exp.commands.get("swarm-approve").handler("", notifyCtx);
	assert.match(notifyCtx.notifications.at(-1).message, /grants no authorization/i);
	assert.equal(await exp.emit("tool_call", push, ectx), undefined, "command does not create authorization state");
});

test("(al) progress latch blocks parallel siblings and assistant summary resets it", async () => {
	const ext = makeExtension({ config: { progressInterval: 1, progressGrace: 0 } });
	const ctx = createCtx();
	const history = transcriptWithToolResult();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.registeredTools.get("swarm_plan").execute("pl-plan", TRIAGED_PLAN);
	await ext.emit("before_agent_start", promptEvent("user", "approved"), ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "pl-spawn" });
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "pl-del", input: delegateInput(["worker"]) }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "pl-del", result: delegateResult() }), ctx);
	const pre = await ext.emit("tool_call", { toolName: "bash", input: { command: "pre" } }, ctx);
	assert.equal(pre, undefined);
	await ext.emit("context", { type: "context", messages: history }, ctx);
	const sibling1 = await ext.emit("tool_call", { toolName: "bash", toolCallId: "s1", input: { command: "s1" } }, ctx);
	const sibling2 = await ext.emit("tool_call", { toolName: "bash", toolCallId: "s2", input: { command: "s2" } }, ctx);
	assert.equal(sibling1?.block, true);
	assert.equal(sibling2?.block, true, "parallel sibling in the same batch must also be blocked");
	await ext.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "Progress: done; next step." }] } }, ctx);
	const afterSummary = await ext.emit("tool_call", { toolName: "bash", input: { command: "after" } }, ctx);
	assert.equal(afterSummary, undefined, "assistant progress text clears the latch without another user turn");
	await ext.emit("tool_execution_end", toolEnd("bash"), ctx);
	const nextWindow = await ext.emit("tool_call", { toolName: "bash", input: { command: "next-window" } }, ctx);
	assert.equal(nextWindow?.block, true, "next window re-arms the progress gate");
});

test("(am) interactive/rpc/queued/extension turns preserve plan/delegation without text parsing", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.registeredTools.get("swarm_plan").execute("or-plan", TRIAGED_PLAN);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "or-spawn" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "or-del", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "or-del", result: delegateResult() }), ctx);
	const statusOf = async () => {
		const c = createCtx();
		await ext.commands.get("swarm-gate").handler("", c);
		return c.notifications.at(-1).message;
	};
	const before = await statusOf();
	const turns = [
		["input", { type: "input", text: "approved", source: "interactive" }],
		["input", { type: "input", text: "approved", source: "rpc" }],
		["input", { type: "input", text: "approved", source: "interactive", streamingBehavior: "followUp" }],
		["input", { type: "input", text: "approved", source: "extension", streamingBehavior: "followUp" }],
		["before_agent_start", promptEvent("user", "approve me\n\nCurrent uncommitted changes appended", "interactive")],
		["before_agent_start", promptEvent("user", "approved", null)],
		["message_start", { type: "message_start", message: { role: "user", content: [{ type: "text", text: "approved" }] } }],
	];
	for (const [event, payload] of turns) {
		await ext.emit(event, payload, ctx);
		assert.equal(await statusOf(), before, `${event} must not mutate plan, delegation or counters`);
	}
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "or-del2", input: delegateInput(["worker"]) }, ctx), undefined, "delegation survives all message origins");
});

test("(an) compaction preserves in-memory state; extension restart requires a fresh plan", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await ext.registeredTools.get("swarm_plan").execute("cp-plan", TRIAGED_PLAN);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "cp-spawn" });
	await ext.emit("session_before_compact", { type: "session_before_compact", reason: "threshold" }, ctx);
	await ext.emit("session_compact", { type: "session_compact", reason: "threshold" }, ctx);
	await ext.emit("before_agent_start", promptEvent("user", "approved", null), ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "cp-del", input: delegateInput(["worker"]) }, ctx), undefined, "compaction preserves recorded plan and worker registration");
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "cp-del", result: delegateResult() }), ctx);
	const restarted = makeExtension();
	const rctx = createCtx();
	await restarted.emit("before_agent_start", promptEvent("user", "new task"), rctx);
	const reblocked = await restarted.emit("tool_call", { toolName: "teams", toolCallId: "cp-del2", input: delegateInput(["worker"]) }, rctx);
	assert.equal(reblocked?.block, true, "extension restart resets in-memory plan and requires a fresh plan");
	assert.match(reblocked.reason, /call swarm_plan first/i);
});

test("(ao) material fingerprint covers every plan field; plans never block routine work", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 10 } });
	const ctx = createCtx();
	const planTool = ext.registeredTools.get("swarm_plan");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("mf-plan", TRIAGED_PLAN);
	const variations = [
		["goal", { goal: "materially different goal" }],
		["steps", { steps: ["inspect", "delegate", "run destructive side effect"] }],
		["taskSummary", { taskSummary: "different summary" }],
		["triageRationale", { triageRationale: "different rationale" }],
		["acceptance", { acceptance: ["different acceptance"] }],
		["nonGoals", { nonGoals: ["new non-goal"] }],
		["stopCondition", { stopCondition: "stop immediately" }],
		["expensiveOps", { expensiveOps: ["flash: max 1"] }],
		["preBuildChecks", { preBuildChecks: ["new pre-build check"] }],
		["severity", { severity: "large" }],
	];
	for (const [field, patch] of variations) {
		const result = await planTool.execute(`mf-${field}`, { ...TRIAGED_PLAN, ...patch });
		assert.equal(result.details.authorizationChanged, false, `${field} changes do not alter user authorization`);
		assert.equal(result.details.planChanged, true, `${field} change is recorded informationally`);
		assert.equal(result.details.pendingUserFeedback, false, `${field} change is not a routine approval gate`);
	}
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined, "routine tests remain allowed");
	for (const command of ["git commit -m x", "sudo systemctl restart demo", "curl -X POST https://example.com", "scp file host:/tmp/x"]) {
		assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command } }, ctx), undefined, `no blanket regex gate: ${command}`);
	}
});

test("(ap) swarm_progress is observational and preserves plan/delegation/review state", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 5, progressInterval: 2, progressGrace: 0 } });
	const ctx = createCtx();
	const progressTool = ext.registeredTools.get("swarm_progress");
	const planTool = ext.registeredTools.get("swarm_plan");
	assert.ok(progressTool, "swarm_progress must be registered");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	await planTool.execute("ap-plan", TRIAGED_PLAN);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "ap-spawn" });
	assert.equal(await ext.emit("tool_call", { toolName: "teams", toolCallId: "ap-del", input: delegateInput(["worker"]) }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "ap-del", result: delegateResult() }), ctx);
	const review = await ext.registeredTools.get("swarm_review").execute("ap-review", VALID_REVIEW);
	assert.equal(review.details.accepted, true);
	const statusBefore = createCtx();
	await ext.commands.get("swarm-gate").handler("", statusBefore);
	const beforeStatus = statusBefore.notifications.at(-1).message;
	const report = await progressTool.execute("ap-progress", {
		verified: ["source diff reviewed"],
		unverified: ["stress tests not run"],
		nextStep: "run final checks",
		taskId: 17,
	});
	assert.notEqual(report.isError, true);
	assert.equal(report.details.observational, true);
	assert.equal(report.details.authorizationChanged, false);
	assert.equal(report.details.pendingUserFeedback, false);
	assert.equal(report.details.planned, true);
	assert.match(report.content[0].text, /authorization unchanged/i);
	await ext.emit("tool_call", { toolName: "swarm_progress", toolCallId: "ap-pg", input: { verified: ["a"], unverified: [], nextStep: "b" } }, ctx);
	await ext.emit("tool_execution_end", toolEnd("swarm_progress", { toolCallId: "ap-pg" }), ctx);
	const statusAfter = createCtx();
	await ext.commands.get("swarm-gate").handler("", statusAfter);
	assert.equal(statusAfter.notifications.at(-1).message, beforeStatus, "progress must not change plan, approval, delegation, counters, or gates");
	const settle = await ext.emit("agent_before_settle", settleEvent(), ctx);
	assert.notEqual(settle?.entries?.some((entry) => entry.customType === "swarm-workflow-review"), true, "accepted review survives progress");
	const changed = await planTool.execute("ap-changed", { ...TRIAGED_PLAN, taskSummary: "reworded summary" });
	assert.equal(changed.details.planChanged, true);
	assert.equal(changed.details.pendingUserFeedback, false);
	assert.equal(changed.details.authorizationChanged, false);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", input: { command: "npm test" } }, ctx), undefined, "in-scope plan update still proceeds without extra approval");
	const afterChange = await progressTool.execute("ap-progress2", { verified: [], unverified: [], nextStep: "continue" });
	assert.equal(afterChange.details.pendingUserFeedback, false);
	assert.equal(afterChange.details.authorizationChanged, false);
});

test("(aq) swarm_progress validation, concurrency, modes and progress-latch isolation", async () => {
	const ext = makeExtension({ config: { preDelegateBudget: 5, progressInterval: 1, progressGrace: 0 } });
	const ctx = createCtx();
	const planTool = ext.registeredTools.get("swarm_plan");
	const progressTool = ext.registeredTools.get("swarm_progress");
	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const promptSection = ctx.notifications.length;
	const event = promptEvent("user");
	await ext.emit("before_agent_start", event, ctx);
	assert.match(event.systemPromptOptions.sections.swarm_workflow, /swarm_progress/);
	assert.match(event.systemPromptOptions.sections.swarm_workflow, /model compliance is not guaranteed/i);
	assert.match(readFileSync(join(repoRoot, "README.md"), "utf8"), /swarm_progress/);
	assert.match(readFileSync(join(repoRoot, "README.zh-CN.md"), "utf8"), /swarm_progress/);
	assert.match(readFileSync(join(repoRoot, "skills/reliable-swarm-workflow/SKILL.md"), "utf8"), /swarm_progress/);
	assert.ok(promptSection >= 0);

	await planTool.execute("aq-plan", TRIAGED_PLAN);
	await ext.commands.get("swarm-approve").handler("", ctx);
	await spawnPlanRequiredWorker(ext, ctx, { name: "worker", toolCallId: "aq-spawn" });
	await ext.emit("tool_call", { toolName: "teams", toolCallId: "aq-del", input: delegateInput(["worker"]) }, ctx);
	await ext.emit("tool_execution_end", toolEnd("teams", { toolCallId: "aq-del", result: delegateResult() }), ctx);

	assert.equal(await ext.emit("tool_call", { toolName: "bash", toolCallId: "aq-b1", input: { command: "echo 1" } }, ctx), undefined);
	await ext.emit("tool_execution_end", toolEnd("bash", { toolCallId: "aq-b1" }), ctx);
	const latched = await ext.emit("tool_call", { toolName: "bash", toolCallId: "aq-b2", input: { command: "echo 2" } }, ctx);
	assert.equal(latched?.block, true);
	assert.match(latched.reason, /progress checkpoint/i);
	assert.equal(await ext.emit("tool_call", { toolName: "swarm_progress", toolCallId: "aq-pc", input: { verified: ["a"], unverified: [], nextStep: "b" } }, ctx), undefined);
	const [concurrentA, concurrentB] = await Promise.all([
		progressTool.execute("aq-p1", { verified: ["a"], unverified: ["b"], nextStep: "c" }),
		progressTool.execute("aq-p2", { verified: ["d"], unverified: [], nextStep: "e", summary: "f", taskId: 2 }),
	]);
	assert.notEqual(concurrentA.isError, true);
	assert.notEqual(concurrentB.isError, true);
	assert.equal((await ext.emit("tool_call", { toolName: "bash", toolCallId: "aq-b3", input: { command: "echo 3" } }, ctx))?.block, true, "progress calls do not clear the latch");
	await ext.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "Progress: verified a; next c." }] } }, ctx);
	assert.equal(await ext.emit("tool_call", { toolName: "bash", toolCallId: "aq-b4", input: { command: "echo 4" } }, ctx), undefined, "visible assistant text clears the latch");

	const invalid = [
		["missing verified", { unverified: [], nextStep: "x" }],
		["missing unverified", { verified: [], nextStep: "x" }],
		["missing nextStep", { verified: [], unverified: [] }],
		["empty nextStep", { verified: [], unverified: [], nextStep: "  " }],
		["non-array verified", { verified: "ok", unverified: [], nextStep: "x" }],
		["empty list entry", { verified: ["ok"], unverified: [" "], nextStep: "x" }],
		["wrong list item type", { verified: [1], unverified: [], nextStep: "x" }],
		["empty summary", { verified: [], unverified: [], nextStep: "x", summary: " " }],
		["empty taskId", { verified: [], unverified: [], nextStep: "x", taskId: " " }],
		["non-finite taskId", { verified: [], unverified: [], nextStep: "x", taskId: Number.NaN }],
		["extra field", { verified: [], unverified: [], nextStep: "x", approved: true }],
		["null params", null],
		["array params", []],
	];
	for (const [label, bad] of invalid) {
		const result = await progressTool.execute("aq-invalid", bad);
		assert.equal(result.isError, true, `${label} must be rejected`);
	}
	const empty = await progressTool.execute("aq-empty", { verified: [], unverified: [], nextStep: "do work" });
	assert.notEqual(empty.isError, true, "empty verified/unverified lists are valid");

	const warn = makeExtension({ env: { PI_SWARM_GATE_MODE: "warn" } });
	const wctx = createCtx();
	await warn.emit("before_agent_start", promptEvent("user"), wctx);
	const warnProgress = await warn.registeredTools.get("swarm_progress").execute("w1", { verified: ["w"], unverified: [], nextStep: "next" });
	assert.notEqual(warnProgress.isError, true);
	assert.equal(warnProgress.details.planned, false);
	assert.equal(warnProgress.details.authorizationChanged, false);
	assert.equal(await warn.emit("tool_call", { toolName: "swarm_progress", input: { verified: [], unverified: [], nextStep: "n" } }, wctx), undefined);
	const off = makeExtension({ env: { PI_SWARM_GATE_MODE: "off" } });
	const offProgress = await off.registeredTools.get("swarm_progress").execute("o1", { verified: [], unverified: ["u"], nextStep: "n" });
	assert.notEqual(offProgress.isError, true);
	assert.equal(offProgress.details.pendingUserFeedback, false);
	await withEnv({ MULTICA_TASK_ID: "task-1" }, async () => {
		const solo = makeExtension({ tools: SOLO_TOOLS });
		const sctx = createCtx();
		await solo.emit("before_agent_start", promptEvent("user"), sctx);
		await solo.registeredTools.get("swarm_plan").execute("s-plan", TRIAGED_PLAN);
		const soloProgress = await solo.registeredTools.get("swarm_progress").execute("s1", { verified: ["s"], unverified: [], nextStep: "next" });
		assert.notEqual(soloProgress.isError, true);
		assert.equal(soloProgress.details.planned, true);
		assert.equal(soloProgress.details.pendingUserFeedback, false);
	});
});
