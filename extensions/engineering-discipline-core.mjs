import { isAbsolute, relative, resolve, sep } from "node:path";

const OFF_VALUES = new Set(["off", "0", "false", "no"]);
export const BOOTSTRAP_CANDIDATES = ["AGENTS.md", "README.md", "docs/conventions.md"];
const FIXED_CONVENTIONS = [
	"AGENTS.md",
	"README.md",
	"CONTRIBUTING.md",
	"docs/README.md",
	"docs/conventions.md",
	"skills/README.md",
	".pi/extensions/README.md",
];
const CONVENTION_PATTERNS = [
	/(^|\/)agents\.md$/,
	/(^|\/)readme\.md$/,
	/(^|\/)contributing\.md$/,
	/(^|\/)docs\/.*\.md$/,
	/(^|\/)skills\/(?:readme\.md|.+\/skill\.md)$/,
	/(^|\/)\.pi\/extensions\/.+$/,
	/(^|\/)\.(?:agents|claude)\/skills\/.+\/skill\.md$/,
];
const READ_COMMANDS = new Set([
	"cat",
	"sed",
	"head",
	"tail",
	"less",
	"more",
	"grep",
	"rg",
	"awk",
	"nl",
	"wc",
	"stat",
	"ls",
	"tree",
	"find",
	"skills",
]);
const SAFE_GIT_SUBCOMMANDS = new Set(["show", "diff", "log", "blame", "grep"]);

export function isEnvDisabled(env = process.env) {
	const raw = env?.PI_ENGINEERING_DISCIPLINE;
	if (typeof raw !== "string") return false;
	return OFF_VALUES.has(raw.trim().toLowerCase());
}

export function createState(env = process.env) {
	const envDisabled = isEnvDisabled(env);
	return {
		enabled: !envDisabled,
		envDisabled,
		conventionsRead: false,
		placementApproved: new Map(),
		pendingBootstrapPath: null,
	};
}

export function isGateEnabled(state) {
	return Boolean(state && state.enabled && !state.envDisabled);
}

function normalizeInputPath(value) {
	if (typeof value !== "string") return null;
	const raw = value.trim();
	if (!raw || raw.includes("\0")) return null;
	return raw.replace(/\\/g, "/");
}

export function resolveWorkspacePath(value, cwd) {
	const raw = normalizeInputPath(value);
	if (!raw || typeof cwd !== "string" || !cwd.trim()) return null;
	const cwdAbs = resolve(cwd);
	const abs = isAbsolute(raw) ? resolve(raw) : resolve(cwdAbs, raw);
	const rel = relative(cwdAbs, abs);
	if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
	return { abs, rel: rel.split(sep).join("/") };
}

function isConventionRelative(rel) {
	const lower = rel.toLowerCase();
	return CONVENTION_PATTERNS.some((pattern) => pattern.test(lower));
}

export function isConventionPath(value, cwd) {
	if (cwd !== undefined) {
		const resolved = resolveWorkspacePath(value, cwd);
		return Boolean(resolved && isConventionRelative(resolved.rel));
	}
	const raw = normalizeInputPath(value);
	if (!raw) return false;
	const rel = raw.replace(/^\.\//, "");
	if (!rel || rel === "." || rel.startsWith("../") || rel === "..") return false;
	return isConventionRelative(rel);
}

export function isBootstrapCandidate(value) {
	if (typeof value !== "string") return false;
	const raw = value.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
	return BOOTSTRAP_CANDIDATES.some((candidate) => candidate.toLowerCase() === raw);
}

function safeExists(cwd, rel, fsExists) {
	if (typeof fsExists !== "function") return false;
	try {
		return Boolean(fsExists(resolve(cwd, rel)));
	} catch {
		return false;
	}
}

function safeListDir(cwd, relDir, listDir) {
	if (typeof listDir !== "function") return [];
	try {
		const entries = listDir(resolve(cwd, relDir));
		return Array.isArray(entries) ? entries.filter((entry) => typeof entry === "string" && entry.length > 0) : [];
	} catch {
		return [];
	}
}

export function findConventionFiles(cwd, fsExists, listDir) {
	if (typeof cwd !== "string" || !cwd.trim()) return [];
	const found = new Set();
	for (const rel of FIXED_CONVENTIONS) {
		if (safeExists(cwd, rel, fsExists)) found.add(rel);
	}
	for (const entry of safeListDir(cwd, "docs", listDir).slice(0, 100)) {
		if (!entry.toLowerCase().endsWith(".md") || entry.includes("/") || entry.includes("\\")) continue;
		const rel = `docs/${entry}`;
		if (safeExists(cwd, rel, fsExists)) found.add(rel);
	}
	for (const entry of safeListDir(cwd, "skills", listDir).slice(0, 100)) {
		if (entry.startsWith(".") || entry.includes("/") || entry.includes("\\")) continue;
		const rel = `skills/${entry}/SKILL.md`;
		if (safeExists(cwd, rel, fsExists)) found.add(rel);
	}
	return [...found].sort();
}

function stripQuotes(token) {
	return token.replace(/^["']|["']$/g, "");
}

function tokenizeCommand(segment) {
	const tokens = segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
	return tokens.map(stripQuotes).filter((token) => token.length > 0);
}

function segmentIsReadCommand(segment, cwd) {
	if (!segment.trim()) return false;
	const tokens = tokenizeCommand(segment);
	if (tokens.length === 0) return false;
	let index = 0;
	while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index])) index += 1;
	if (tokens[index] === "sudo") index += 1;
	const commandToken = tokens[index];
	if (!commandToken) return false;
	const commandName = commandToken.split("/").pop();
	if (commandName === "git") {
		const subcommand = tokens[index + 1];
		if (!subcommand || !SAFE_GIT_SUBCOMMANDS.has(subcommand)) return false;
	} else if (!READ_COMMANDS.has(commandName)) {
		return false;
	}
	if (commandName === "sed" && tokens.slice(index + 1).some((token) => token.startsWith("-i") || token.startsWith("--in-place"))) {
		return false;
	}
	for (const token of tokens.slice(index + 1)) {
		if (!token || token.startsWith("-") || token.includes("=")) continue;
		const resolved = resolveWorkspacePath(token, cwd);
		if (resolved && isConventionRelative(resolved.rel)) return true;
	}
	return false;
}

export function isConventionReadCommand(command, cwd) {
	if (typeof command !== "string") return false;
	const text = command.trim();
	if (!text || text.length > 8000) return false;
	if (/[`]|\$\(/.test(text)) return false;
	for (const segment of text.split(/&&|\|\||[;|\n]/)) {
		const trimmed = segment.trim();
		if (!trimmed) continue;
		if (/(?:^|[^2])>|>>|\btee\b/.test(trimmed)) continue;
		if (segmentIsReadCommand(trimmed, cwd)) return true;
	}
	return false;
}

function extractToolPath(input) {
	if (!input || typeof input !== "object") return undefined;
	for (const key of ["path", "filePath", "file_path"]) {
		if (typeof input[key] === "string" && input[key].trim()) return input[key];
	}
	return undefined;
}

function isTruthyError(event) {
	const result = event?.result;
	return Boolean(event?.isError || result?.isError || result?.result?.isError);
}

export function checkToolCall({ toolName, input, cwd, fsExists, listDir, state }) {
	if (!isGateEnabled(state)) return { block: false };
	if (toolName === "placement_check") return { block: false };

	if (toolName === "read") {
		const rawPath = extractToolPath(input);
		const resolved = resolveWorkspacePath(rawPath, cwd);
		if (resolved && isConventionPath(resolved.rel)) state.conventionsRead = true;
		return { block: false };
	}

	if (toolName === "bash") {
		const command = typeof input?.command === "string" ? input.command : "";
		if (isConventionReadCommand(command, cwd)) state.conventionsRead = true;
		return { block: false };
	}

	if (toolName !== "edit" && toolName !== "write") return { block: false };
	const resolved = resolveWorkspacePath(extractToolPath(input), cwd);
	if (!resolved) {
		return {
			block: true,
			reason:
				"Engineering discipline gate: edit/write target must be a non-empty path inside the current workspace. " +
				"Use a workspace-relative path; do not write outside the workspace.",
		};
	}
	const exists = safeExists(cwd, resolved.rel, fsExists);

	if (!state.conventionsRead) {
		const conventions = findConventionFiles(cwd, fsExists, listDir);
		if (conventions.length > 0) {
			const listed = conventions.slice(0, 8).join(", ");
			return {
				block: true,
				reason:
					`Engineering discipline gate: read the repository placement conventions before edit/write. ` +
					`Read one of these existing convention files first: ${listed}. ` +
					`After reading a convention, retry; new files also require placement_check.`,
			};
		}
		if (toolName === "write" && isBootstrapCandidate(resolved.rel)) {
			state.pendingBootstrapPath = resolved.rel;
			return { block: false, bootstrap: true, path: resolved.rel };
		}
		return {
			block: true,
			reason:
				"Engineering discipline gate: no placement convention document exists in this workspace. " +
				"First create AGENTS.md, README.md, or docs/conventions.md describing where files belong, " +
				"module ownership, and dependency boundaries; only bootstrap writes to those paths are allowed.",
		};
	}

	if (exists) return { block: false };
	const approved = state.placementApproved instanceof Map && state.placementApproved.has(resolved.rel);
	if (approved) return { block: false };
	return {
		block: true,
		reason:
			`Engineering discipline gate: new file ${resolved.rel} requires placement_check first. ` +
			"Call placement_check with path, purpose, owner (module/directory), and reason: explain why an existing file " +
			"cannot be reused, which directory/module owns the new file, and how module boundaries stay decoupled.",
	};
}

export function validatePlacementCheck({ input, cwd, fsExists }) {
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		return { ok: false, error: "Invalid placement_check: parameters must be an object." };
	}
	const rawPath = typeof input.path === "string" ? input.path.trim() : "";
	if (!rawPath) {
		return { ok: false, error: "Invalid placement_check: path is required and must be non-empty." };
	}
	if (rawPath.endsWith("/") || rawPath.endsWith("\\")) {
		return { ok: false, error: "Invalid placement_check: path must name a file, not a directory." };
	}
	const resolved = resolveWorkspacePath(rawPath, cwd);
	if (!resolved) {
		return {
			ok: false,
			error: "Invalid placement_check: path must resolve to a file inside the current workspace (no traversal outside it).",
		};
	}
	const fields = {};
	for (const field of ["purpose", "owner", "reason"]) {
		const value = typeof input[field] === "string" ? input[field].trim() : "";
		if (!value) {
			return { ok: false, error: `Invalid placement_check: ${field} is required and must be non-empty.` };
		}
		if (value.length > 4000) {
			return { ok: false, error: `Invalid placement_check: ${field} must be at most 4000 characters.` };
		}
		fields[field] = value;
	}
	const exists = safeExists(cwd, resolved.rel, fsExists);
	return {
		ok: true,
		path: resolved.rel,
		record: { path: resolved.rel, ...fields, exists },
	};
}

export function approvePlacement(state, record) {
	if (!state || !record || typeof record.path !== "string" || !record.path) return undefined;
	if (!(state.placementApproved instanceof Map)) state.placementApproved = new Map();
	const stored = {
		path: record.path,
		purpose: record.purpose,
		owner: record.owner,
		reason: record.reason,
	};
	state.placementApproved.set(record.path, stored);
	return stored;
}

export function confirmToolSuccess(state, { pendingBootstrapPath, isError } = {}) {
	if (!state) return false;
	const path = pendingBootstrapPath ?? state.pendingBootstrapPath;
	if (!path) return false;
	if (isTruthyError({ isError })) {
		if (state.pendingBootstrapPath === path) state.pendingBootstrapPath = null;
		return false;
	}
	state.conventionsRead = true;
	if (state.pendingBootstrapPath === path) state.pendingBootstrapPath = null;
	return true;
}
