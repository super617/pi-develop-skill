import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import swarmWorkflowExtension from "../extensions/swarm-workflow.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_KEYS = ["PI_CODING_AGENT_DIR", "PI_SWARM_GATE_MODE", "PI_SWARM_DEFAULT_MODEL"];

function createFakePi(toolNames = ["read", "bash", "edit", "write", "teams"]) {
	const handlers = new Map();
	const commands = new Map();
	const pi = {
		on(event, handler) {
			if (!handlers.has(event)) handlers.set(event, []);
			handlers.get(event).push(handler);
			return () => {};
		},
		registerCommand(name, options) {
			commands.set(name, options);
		},
		getAllTools() {
			return toolNames.map((name) => ({ name }));
		},
	};
	return {
		pi,
		handlers,
		commands,
		async emit(event, eventObj, ctx) {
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

function makeExtension({ env = {}, config = undefined, tools } = {}) {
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
	const fake = createFakePi(tools);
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

function promptEvent(messageType = "user") {
	return {
		messageType,
		prompt: messageType === "user" ? "build the feature" : undefined,
		systemPrompt: "BASE",
		systemPromptOptions: { sections: {} },
	};
}

function settleEvent() {
	return { type: "agent_before_settle", entries: [], continue: false };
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

test("(b) edit blocked before delegation, allowed after teams delegate, reset on next user prompt", async () => {
	const ext = makeExtension();
	const ctx = createCtx();
	await ext.emit("before_agent_start", promptEvent("user"), ctx);

	const blockedEdit = await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	assert.equal(blockedEdit?.block, true);
	assert.match(blockedEdit.reason, /teams/);
	const blockedWrite = await ext.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, ctx);
	assert.equal(blockedWrite?.block, true);

	const nonDelegate = await ext.emit("tool_call", { toolName: "teams", input: { action: "member_status" } }, ctx);
	assert.equal(nonDelegate, undefined);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, true);

	await ext.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx);
	const allowed = await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	assert.equal(allowed, undefined);
	const allowedWrite = await ext.emit("tool_call", { toolName: "write", input: { path: "b.ts" } }, ctx);
	assert.equal(allowedWrite, undefined);

	await ext.emit("before_agent_start", promptEvent("user"), ctx);
	const blockedAgain = await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	assert.equal(blockedAgain?.block, true);

	await ext.emit("tool_call", { toolName: "teams", input: { action: "task_assign" } }, ctx);
	assert.equal((await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx))?.block, undefined);
});

test("(c) settle reminder fires once without bash, suppressed by successful bash after edit", async () => {
	const ext1 = makeExtension();
	const ctx1 = createCtx();
	await ext1.emit("before_agent_start", promptEvent("user"), ctx1);
	await ext1.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx1);
	await ext1.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx1);

	const reminder = await ext1.emit("agent_before_settle", settleEvent(), ctx1);
	assert.equal(reminder?.continue, true);
	assert.equal(reminder.entries.length, 1);
	assert.equal(reminder.entries[0].type, "custom_message");
	assert.equal(reminder.entries[0].customType, "swarm-workflow-gate");
	assert.equal(reminder.entries[0].display, false);
	assert.match(reminder.entries[0].content, /full diff/i);
	assert.match(reminder.entries[0].content, /verified vs what remains unverified/i);
	const second = await ext1.emit("agent_before_settle", settleEvent(), ctx1);
	assert.equal(second, undefined);

	const ext2 = makeExtension();
	const ctx2 = createCtx();
	await ext2.emit("before_agent_start", promptEvent("user"), ctx2);
	await ext2.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx2);
	await ext2.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx2);
	await ext2.emit("tool_result", { toolName: "bash", isError: false, input: { command: "npm test" } }, ctx2);
	const suppressed = await ext2.emit("agent_before_settle", settleEvent(), ctx2);
	assert.equal(suppressed, undefined);

	const ext3 = makeExtension();
	const ctx3 = createCtx();
	await ext3.emit("before_agent_start", promptEvent("user"), ctx3);
	await ext3.emit("tool_call", { toolName: "teams", input: { action: "delegate" } }, ctx3);
	await ext3.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx3);
	await ext3.emit("tool_result", { toolName: "bash", isError: true, input: { command: "false" } }, ctx3);
	const afterFailedBash = await ext3.emit("agent_before_settle", settleEvent(), ctx3);
	assert.equal(afterFailedBash?.continue, true);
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
	await ext.emit("tool_call", { toolName: "edit", input: { path: "a.ts" } }, ctx);
	const reminder = await ext.emit("agent_before_settle", settleEvent(), ctx);
	assert.equal(reminder?.continue, true);

	await cmd.handler("bogus", ctx);
	assert.match(ctx.notifications.at(-1).message, /Usage: \/swarm-gate/);
});

test("(e) package.json declares extension and skill", () => {
	const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
	assert.ok(Array.isArray(pkg.pi?.extensions));
	assert.ok(pkg.pi.extensions.some((entry) => entry.includes("extensions/swarm-workflow.ts")));
	assert.ok(Array.isArray(pkg.pi?.skills));
	assert.ok(pkg.pi.skills.some((entry) => entry.includes("skills")));
	assert.ok(pkg.files.includes("extensions"));
	assert.equal(pkg.scripts?.test, "node --test");
	assert.ok(existsSync(join(repoRoot, "extensions/swarm-workflow.ts")));
	assert.ok(existsSync(join(repoRoot, "skills/reliable-swarm-workflow/SKILL.md")));
});
