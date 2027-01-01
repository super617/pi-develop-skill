import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import engineeringDisciplineExtension from "../extensions/engineering-discipline.ts";
import {
	isConventionPath,
	isConventionReadCommand,
} from "../extensions/engineering-discipline-core.mjs";

delete process.env.PI_ENGINEERING_DISCIPLINE;

function createFakePi() {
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
	};
	return {
		pi,
		handlers,
		commands,
		registeredTools,
		async emit(event, eventObj, ctx) {
			let result;
			for (const handler of handlers.get(event) ?? []) {
				const current = await handler(eventObj, ctx);
				if (current !== undefined) result = current;
			}
			return result;
		},
	};
}

function makeExtension() {
	const fake = createFakePi();
	engineeringDisciplineExtension(fake.pi);
	return fake;
}

function createCtx(cwd) {
	const notifications = [];
	return {
		cwd,
		notifications,
		hasUI: true,
		ui: {
			notify(message, level) {
				notifications.push({ message, level });
			},
		},
	};
}

function makeRepo(files = {}) {
	const root = mkdtempSync(join(tmpdir(), "eng-disc-test-"));
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(root, rel);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, content);
	}
	return root;
}

function promptEvent() {
	return {
		systemPrompt: "BASE",
		systemPromptOptions: { sections: {} },
	};
}

function toolCall(fake, ctx, toolCallId, toolName, input) {
	return fake.emit("tool_call", { toolCallId, toolName, input }, ctx);
}

function toolEnd(fake, ctx, toolCallId, toolName, isError = false) {
	return fake.emit("tool_execution_end", { toolCallId, toolName, isError }, ctx);
}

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

async function withRepo(files, fn) {
	const root = makeRepo(files);
	try {
		return await fn(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

function assertAllowed(result) {
	assert.notEqual(result?.block, true, `unexpected block: ${result?.reason ?? ""}`);
}

function assertBlocked(result, pattern) {
	assert.equal(result?.block, true, "expected tool call to be blocked");
	if (pattern) assert.match(result.reason, pattern);
}

async function placement(fake, ctx, params, toolCallId = "placement") {
	const tool = fake.registeredTools.get("placement_check");
	assert.ok(tool, "placement_check tool must be registered");
	return tool.execute(toolCallId, params, undefined, undefined, ctx);
}

test("prompt section injects mandatory engineering discipline keywords", async () => {
	await withRepo({}, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);
		const event = promptEvent();
		await fake.emit("before_agent_start", event, ctx);
		const section = event.systemPromptOptions.sections.engineering_discipline;
		assert.equal(typeof section, "string");
		assert.match(section, /highest priority/i);
		assert.match(section, /Engineering discipline/);
		assert.match(section, /AGENTS\.md/);
		assert.match(section, /docs\/conventions\.md/);
		assert.match(section, /placement_check/);
		assert.match(section, /decoupled/);
		assert.match(section, /one source of truth/);
		assert.match(section, /not a sandbox/);
		assert.match(section, /\/engineering-discipline/);
		assert.ok(section.split("\n").length <= 15);
	});
});

test("edit/write blocked before reading existing convention and reason has no absolute path", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n", "src/a.ts": "export {};\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);

		const editResult = await toolCall(fake, ctx, "e1", "edit", { path: "src/a.ts" });
		assertBlocked(editResult, /AGENTS\.md/);
		assert.equal(editResult.reason.includes(root), false);
		assert.equal(editResult.reason.includes(tmpdir()), false);

		const writeResult = await toolCall(fake, ctx, "w1", "write", { path: "src/new.ts" });
		assertBlocked(writeResult, /AGENTS\.md/);
		assert.equal(writeResult.reason.includes(root), false);
	});
});

test("docs and skills conventions are discovered and listed relatively", async () => {
	await withRepo({ "docs/placement.md": "# placement\n", "skills/demo/SKILL.md": "# demo\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);
		const result = await toolCall(fake, ctx, "e1", "edit", { path: "src/a.ts" });
		assertBlocked(result, /docs\/placement\.md/);
		assert.match(result.reason, /skills\/demo\/SKILL\.md/);
		assert.equal(result.reason.includes(root), false);
	});
});

test("repo without conventions bootstraps AGENTS.md and unlocks only after successful write", async () => {
	await withRepo({}, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);

		const nonBootstrap = await toolCall(fake, ctx, "w0", "write", { path: "src/a.ts" });
		assertBlocked(nonBootstrap, /AGENTS\.md, README\.md, or docs\/conventions\.md/);

		const bootstrap = await toolCall(fake, ctx, "w1", "write", { path: "AGENTS.md", content: "# rules\n" });
		assertAllowed(bootstrap);

		const failedEnd = await toolEnd(fake, ctx, "w1", "write", true);
		assert.equal(failedEnd, undefined);
		const afterFailure = await toolCall(fake, ctx, "w2", "write", { path: "src/a.ts" });
		assertBlocked(afterFailure, /no placement convention document exists/);

		const retry = await toolCall(fake, ctx, "w3", "write", { path: "AGENTS.md", content: "# rules\n" });
		assertAllowed(retry);
		await toolEnd(fake, ctx, "w3", "write", false);

		const event = promptEvent();
		await fake.emit("before_agent_start", event, ctx);
		const statusCtx = createCtx(root);
		await fake.commands.get("engineering-discipline").handler("status", statusCtx);
		assert.match(statusCtx.notifications.at(-1).message, /conventionsRead=true/);

		writeFileSync(join(root, "src-existing.ts"), "export {};\n");
		const editExisting = await toolCall(fake, ctx, "e1", "edit", { path: "src-existing.ts" });
		assertAllowed(editExisting);
	});
});

test("read and bash read commands mark conventions read; destructive or echo bash does not", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n", "src/a.ts": "export {};\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);

		assert.equal(
			(await toolCall(fake, ctx, "b0", "bash", { command: "echo AGENTS.md" })),
			undefined,
		);
		assert.equal(
			(await toolCall(fake, ctx, "b1", "bash", { command: "rm AGENTS.md" })),
			undefined,
		);
		assert.equal(
			(await toolCall(fake, ctx, "b2", "bash", { command: "sed -i 's/a/b/' AGENTS.md" })),
			undefined,
		);
		assertBlocked(await toolCall(fake, ctx, "e0", "edit", { path: "src/a.ts" }), /AGENTS\.md/);

		await toolCall(fake, ctx, "b3", "bash", { command: "cat AGENTS.md" });
		assertAllowed(await toolCall(fake, ctx, "e1", "edit", { path: "src/a.ts" }));

		const fresh = makeExtension();
		const freshCtx = createCtx(root);
		await toolCall(fresh, freshCtx, "r1", "read", { path: "AGENTS.md" });
		assertAllowed(await toolCall(fresh, freshCtx, "e2", "edit", { path: "src/a.ts" }));
	});
});

test("new file requires placement_check for exact path; existing file does not", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n", "src/a.ts": "export {};\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);
		await toolCall(fake, ctx, "r1", "read", { path: "AGENTS.md" });

		assertAllowed(await toolCall(fake, ctx, "e1", "edit", { path: "src/a.ts" }));
		assertAllowed(await toolCall(fake, ctx, "w1", "write", { path: "src/a.ts", content: "export {};\n" }));

		const blockedNew = await toolCall(fake, ctx, "w2", "write", { path: "src/new.ts", content: "export const x = 1;\n" });
		assertBlocked(blockedNew, /placement_check/);

		const approved = await placement(fake, ctx, {
			path: "src/new.ts",
			purpose: "expose the new helper",
			owner: "src module",
			reason: "no existing file owns this helper; keeps boundaries decoupled",
		});
		assert.notEqual(approved.isError, true);
		assert.match(approved.content[0].text, /src\/new\.ts/);
		assert.equal(approved.content[0].text.includes(root), false);

		assertAllowed(await toolCall(fake, ctx, "w3", "write", { path: "src/new.ts", content: "export const x = 1;\n" }));
		assertBlocked(await toolCall(fake, ctx, "w4", "write", { path: "src/other.ts", content: "export {};\n" }), /placement_check/);
	});
});

test("placement_check rejects blank fields, traversal, outside paths, and directories", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);
		await toolCall(fake, ctx, "r1", "read", { path: "AGENTS.md" });

		const base = { path: "src/new.ts", purpose: "purpose", owner: "owner", reason: "reason" };
		const blankPurpose = await placement(fake, ctx, { ...base, purpose: "   " }, "p1");
		assert.equal(blankPurpose.isError, true);
		assert.match(blankPurpose.content[0].text, /purpose is required/);

		const blankOwner = await placement(fake, ctx, { ...base, owner: "" }, "p2");
		assert.equal(blankOwner.isError, true);

		const traversal = await placement(fake, ctx, { ...base, path: "../escape.ts" }, "p3");
		assert.equal(traversal.isError, true);
		assert.equal(traversal.content[0].text.includes(root), false);

		const outside = await placement(fake, ctx, { ...base, path: "/tmp/outside-workspace/file.ts" }, "p4");
		assert.equal(outside.isError, true);
		assert.equal(outside.content[0].text.includes("/tmp"), false);

		const directory = await placement(fake, ctx, { ...base, path: "src/" }, "p5");
		assert.equal(directory.isError, true);
		assert.match(directory.content[0].text, /not a directory/);

		assertBlocked(await toolCall(fake, ctx, "w1", "write", { path: "src/new.ts", content: "x" }), /placement_check/);

		const insideAbs = await placement(fake, ctx, { ...base, path: join(root, "src/abs.ts") }, "p6");
		assert.notEqual(insideAbs.isError, true);
		assert.equal(insideAbs.details.path, "src/abs.ts");
		assertAllowed(await toolCall(fake, ctx, "w2", "write", { path: "src/abs.ts", content: "x" }));
	});
});

test("env off disables gate and prompt; env remains authoritative over command on", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n", "src/a.ts": "export {};\n" }, async (root) => {
		await withEnv({ PI_ENGINEERING_DISCIPLINE: "off" }, async () => {
			const fake = makeExtension();
			const ctx = createCtx(root);

			assertAllowed(await toolCall(fake, ctx, "e1", "edit", { path: "src/a.ts" }));
			const event = promptEvent();
			await fake.emit("before_agent_start", event, ctx);
			assert.equal("engineering_discipline" in event.systemPromptOptions.sections, false);

			const cmd = fake.commands.get("engineering-discipline");
			await cmd.handler("on", ctx);
			assert.match(ctx.notifications.at(-1).message, /stays disabled/);
			assertAllowed(await toolCall(fake, ctx, "e2", "edit", { path: "src/a.ts" }));
		});
	});
});

test("command off/on toggles session gate and updates prompt section and status", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n", "src/a.ts": "export {};\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);
		const cmd = fake.commands.get("engineering-discipline");

		const sectionEvent = promptEvent();
		await fake.emit("before_agent_start", sectionEvent, ctx);
		assert.equal(typeof sectionEvent.systemPromptOptions.sections.engineering_discipline, "string");

		await cmd.handler("bogus", ctx);
		assert.match(ctx.notifications.at(-1).message, /Usage: \/engineering-discipline/);

		await cmd.handler("off", ctx);
		assert.match(ctx.notifications.at(-1).message, /disabled/i);
		assertAllowed(await toolCall(fake, ctx, "e1", "edit", { path: "src/a.ts" }));

		const offEvent = promptEvent();
		await fake.emit("before_agent_start", offEvent, ctx);
		assert.equal("engineering_discipline" in offEvent.systemPromptOptions.sections, false);

		const statusOff = createCtx(root);
		await cmd.handler("status", statusOff);
		assert.match(statusOff.notifications.at(-1).message, /enabled=false/);

		await cmd.handler("on", ctx);
		assertBlocked(await toolCall(fake, ctx, "e2", "edit", { path: "src/a.ts" }), /AGENTS\.md/);
	});
});

test("other tools pass through and headless/missing ctx does not throw", async () => {
	await withRepo({ "AGENTS.md": "# conventions\n" }, async (root) => {
		const fake = makeExtension();
		const ctx = createCtx(root);
		assertAllowed(await toolCall(fake, ctx, "o1", "bash", { command: "pwd" }));
		assertAllowed(await toolCall(fake, ctx, "o2", "read", { path: "src/missing.ts" }));

		const headless = { cwd: root, hasUI: false };
		await fake.emit("before_agent_start", {}, headless);
		await fake.emit("tool_execution_end", { toolCallId: "missing" }, headless);
		await fake.commands.get("engineering-discipline").handler("status", headless);
		await fake.commands.get("engineering-discipline").handler("off", headless);
		assertAllowed(await toolCall(fake, { cwd: root }, "e1", "edit", { path: "src/a.ts" }));
	});
});

test("convention path and bash read heuristics", () => {
	assert.equal(isConventionPath("AGENTS.md"), true);
	assert.equal(isConventionPath("./README.md"), true);
	assert.equal(isConventionPath("docs/anything/deep.md"), true);
	assert.equal(isConventionPath("docs/guide.MD"), true);
	assert.equal(isConventionPath("skills/README.md"), true);
	assert.equal(isConventionPath("skills/demo/SKILL.md"), true);
	assert.equal(isConventionPath(".pi/extensions/custom.ts"), true);
	assert.equal(isConventionPath("src/a.ts"), false);
	assert.equal(isConventionPath("../AGENTS.md"), false);
	assert.equal(isConventionPath("docs/readme.txt"), false);

	assert.equal(isConventionReadCommand("cat AGENTS.md", "/repo"), true);
	assert.equal(isConventionReadCommand("sed -n '1,20p' docs/guide.md", "/repo"), true);
	assert.equal(isConventionReadCommand("grep -n boundary skills/README.md", "/repo"), true);
	assert.equal(isConventionReadCommand("git show HEAD:AGENTS.md", "/repo"), false);
	assert.equal(isConventionReadCommand("cat /repo/AGENTS.md", "/repo"), true);
	assert.equal(isConventionReadCommand("echo AGENTS.md", "/repo"), false);
	assert.equal(isConventionReadCommand("rm AGENTS.md", "/repo"), false);
	assert.equal(isConventionReadCommand("sed -i 's/a/b/' AGENTS.md", "/repo"), false);
	assert.equal(isConventionReadCommand("cat AGENTS.md > out.txt", "/repo"), false);
	assert.equal(isConventionReadCommand("cat ../outside/AGENTS.md", "/repo"), false);
});
