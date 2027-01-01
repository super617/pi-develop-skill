import test from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const installScript = join(repoRoot, "install.sh");
const SKILL_DEFAULT = "git:github.com/super617/pi-develop-skill";
const TEAMS_DEFAULT = "npm:@tmustier/pi-agent-teams@0.5.5";

function makeTemp(prefix = "install-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeFakePi(dir) {
  const fakePi = join(dir, "fake-pi.cjs");
  writeFileSync(
    fakePi,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const logFile = process.env.FAKE_PI_LOG;
const stateFile = process.env.FAKE_PI_STATE;
const countsFile = stateFile + ".counts";
if (logFile) fs.appendFileSync(logFile, JSON.stringify(args) + "\\n");
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value));
}
const command = args[0];
if (command === "install") {
  const source = args[1];
  if (
    process.env.FAKE_FAIL_INSTALL === "*" ||
    process.env.FAKE_FAIL_INSTALL === source
  ) {
    process.stderr.write("Error: simulated install failure for " + source + "\\n");
    process.exit(42);
  }
  const state = readJson(stateFile, []);
  if (!state.includes(source)) state.push(source);
  writeJson(stateFile, state);
  process.stdout.write("Installed " + source + "\\n");
  process.exit(0);
}
if (command === "list") {
  const counts = readJson(countsFile, { list: 0 });
  counts.list += 1;
  writeJson(countsFile, counts);
  const failList = process.env.FAKE_FAIL_LIST;
  if (
    failList === "1" ||
    failList === "all" ||
    (failList === "first" && counts.list === 1) ||
    (failList === "second" && counts.list === 2)
  ) {
    process.stderr.write("Error: simulated list failure\\n");
    process.exit(23);
  }
  const state = readJson(stateFile, []);
  if (state.length === 0) {
    process.stdout.write("No packages installed.\\n");
  } else {
    process.stdout.write("User packages:\\n");
    for (let i = 0; i < state.length; i++) {
      process.stdout.write("  " + state[i] + "\\n    /fake/path/" + i + "\\n");
    }
  }
  process.exit(0);
}
process.stderr.write("Error: unsupported fake pi command\\n");
process.exit(2);
`,
  );
  chmodSync(fakePi, 0o755);
  return fakePi;
}

function setupFake() {
  const dir = makeTemp();
  const fakePi = writeFakePi(dir);
  const logFile = join(dir, "calls.jsonl");
  const stateFile = join(dir, "state.json");
  const env = {
    ...process.env,
    HOME: dir,
    PI_BIN: fakePi,
    PI_OFFLINE: "1",
    PI_SKIP_VERSION_CHECK: "1",
    FAKE_PI_LOG: logFile,
    FAKE_PI_STATE: stateFile,
  };
  delete env.PI_DEVELOP_SKILL_SOURCE;
  delete env.PI_AGENT_TEAMS_SOURCE;
  delete env.PI_CODING_AGENT_DIR;
  delete env.FAKE_FAIL_INSTALL;
  delete env.FAKE_FAIL_LIST;
  return {
    dir,
    env,
    logFile,
    stateFile,
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function runInstaller(env, cwd = repoRoot) {
  return spawnSync("sh", [installScript], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 20000,
  });
}

function readCalls(logFile) {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function readState(stateFile) {
  if (!existsSync(stateFile)) return [];
  return JSON.parse(readFileSync(stateFile, "utf8"));
}

test("package manifest does not embed teams or reference node_modules", () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.equal(pkg.dependencies?.["@tmustier/pi-agent-teams"], undefined);
  assert.deepEqual(pkg.pi.extensions, [
    "./extensions/swarm-workflow.ts",
    "./extensions/advisor.ts",
    "./extensions/engineering-discipline.ts",
  ]);
  assert.deepEqual(pkg.pi.skills, ["./skills"]);
  assert.ok(!JSON.stringify(pkg).includes("node_modules"));
  assert.ok(!JSON.stringify(pkg).includes("@tmustier/pi-agent-teams"));
  assert.ok(pkg.files.includes("tests"));
});

test("install.sh has valid shell syntax and is executable", () => {
  const syntax = spawnSync("sh", ["-n", installScript], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  assert.ok((statSync(installScript).mode & 0o111) !== 0);
});

test("fresh run installs skill, then teams, then lists packages", () => {
  const fake = setupFake();
  try {
    const result = runInstaller(fake.env);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readCalls(fake.logFile), [
      ["install", SKILL_DEFAULT],
      ["list"],
      ["install", TEAMS_DEFAULT],
      ["list"],
    ]);
    assert.deepEqual(readState(fake.stateFile), [SKILL_DEFAULT, TEAMS_DEFAULT]);
    assert.match(result.stdout, /Installed packages:/);
    assert.match(result.stdout, /npm:@tmustier\/pi-agent-teams@0\.5\.5/);
    assert.ok(!readCalls(fake.logFile).some(([cmd]) => ["remove", "uninstall"].includes(cmd)));
  } finally {
    fake.cleanup();
  }
});

test("existing standalone teams package is detected via pi list and skipped", () => {
  for (const existing of [
    "npm:@tmustier/pi-agent-teams",
    "npm:@tmustier/pi-agent-teams@0.5.5",
  ]) {
    const fake = setupFake();
    try {
      writeFileSync(fake.stateFile, JSON.stringify([existing]));
      const result = runInstaller(fake.env);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const calls = readCalls(fake.logFile);
      const installedSources = calls
        .filter(([cmd]) => cmd === "install")
        .map(([, source]) => source);
      assert.deepEqual(installedSources, [SKILL_DEFAULT]);
      assert.match(result.stdout, /already present in pi list/);
    } finally {
      fake.cleanup();
    }
  }
});

test("similarly named teams packages do not count as installed", () => {
  const fake = setupFake();
  try {
    writeFileSync(
      fake.stateFile,
      JSON.stringify(["npm:@tmustier/pi-agent-teams-extra", "npm:@tmustier/pi-agent-teams2"]),
    );
    const result = runInstaller(fake.env);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const installedSources = readCalls(fake.logFile)
      .filter(([cmd]) => cmd === "install")
      .map(([, source]) => source);
    assert.deepEqual(installedSources, [SKILL_DEFAULT, TEAMS_DEFAULT]);
  } finally {
    fake.cleanup();
  }
});

test("repeated execution installs teams only once and does not duplicate state", () => {
  const fake = setupFake();
  try {
    const first = runInstaller(fake.env);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const second = runInstaller(fake.env);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    const calls = readCalls(fake.logFile);
    const teamsInstalls = calls.filter(
      ([cmd, source]) => cmd === "install" && source === TEAMS_DEFAULT,
    );
    assert.equal(teamsInstalls.length, 1);
    assert.deepEqual(readState(fake.stateFile), [SKILL_DEFAULT, TEAMS_DEFAULT]);
    assert.match(second.stdout, /already present in pi list/);
  } finally {
    fake.cleanup();
  }
});

test("skill install failure aborts before teams and can be retried", () => {
  const fake = setupFake();
  try {
    fake.env.FAKE_FAIL_INSTALL = SKILL_DEFAULT;
    const failed = runInstaller(fake.env);
    assert.equal(failed.status, 42);
    assert.deepEqual(readCalls(fake.logFile), [["install", SKILL_DEFAULT]]);
    assert.deepEqual(readState(fake.stateFile), []);
    assert.match(failed.stderr, /pi install failed/);

    delete fake.env.FAKE_FAIL_INSTALL;
    const retry = runInstaller(fake.env);
    assert.equal(retry.status, 0, retry.stderr + retry.stdout);
    assert.deepEqual(readState(fake.stateFile), [SKILL_DEFAULT, TEAMS_DEFAULT]);
  } finally {
    fake.cleanup();
  }
});

test("teams install failure exits non-zero and retry completes installation", () => {
  const fake = setupFake();
  try {
    fake.env.FAKE_FAIL_INSTALL = TEAMS_DEFAULT;
    const failed = runInstaller(fake.env);
    assert.equal(failed.status, 42);
    assert.deepEqual(readCalls(fake.logFile), [
      ["install", SKILL_DEFAULT],
      ["list"],
      ["install", TEAMS_DEFAULT],
    ]);
    assert.deepEqual(readState(fake.stateFile), [SKILL_DEFAULT]);
    assert.match(failed.stderr, /pi install failed/);

    delete fake.env.FAKE_FAIL_INSTALL;
    const retry = runInstaller(fake.env);
    assert.equal(retry.status, 0, retry.stderr + retry.stdout);
    assert.deepEqual(readState(fake.stateFile), [SKILL_DEFAULT, TEAMS_DEFAULT]);
  } finally {
    fake.cleanup();
  }
});

test("pi list failures are detected instead of treated as missing packages", () => {
  for (const [failList, expectedCalls, expectedInstalled] of [
    [
      "first",
      [["install", SKILL_DEFAULT], ["list"]],
      [SKILL_DEFAULT],
    ],
    [
      "second",
      [["install", SKILL_DEFAULT], ["list"], ["install", TEAMS_DEFAULT], ["list"]],
      [SKILL_DEFAULT, TEAMS_DEFAULT],
    ],
  ]) {
    const fake = setupFake();
    try {
      fake.env.FAKE_FAIL_LIST = failList;
      const result = runInstaller(fake.env);
      assert.equal(result.status, 23);
      assert.deepEqual(readCalls(fake.logFile), expectedCalls);
      assert.deepEqual(readState(fake.stateFile), expectedInstalled);
      assert.match(result.stderr, /pi list failed/);
    } finally {
      fake.cleanup();
    }
  }
});

test("custom source overrides and PI_BIN are honored, including repeated runs", () => {
  const fake = setupFake();
  try {
    const customSkill = join(fake.dir, "custom-skill");
    const customTeams = join(fake.dir, "custom-teams");
    fake.env.PI_DEVELOP_SKILL_SOURCE = customSkill;
    fake.env.PI_AGENT_TEAMS_SOURCE = customTeams;
    const first = runInstaller(fake.env);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    assert.deepEqual(readCalls(fake.logFile), [
      ["install", customSkill],
      ["list"],
      ["install", customTeams],
      ["list"],
    ]);
    assert.deepEqual(readState(fake.stateFile), [customSkill, customTeams]);

    const second = runInstaller(fake.env);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    const teamsInstalls = readCalls(fake.logFile).filter(
      ([cmd, source]) => cmd === "install" && source === customTeams,
    );
    assert.equal(teamsInstalls.length, 1);
  } finally {
    fake.cleanup();
  }
});

test("invalid PI_BIN fails cleanly without running pi", () => {
  const fake = setupFake();
  try {
    fake.env.PI_BIN = join(fake.dir, "does-not-exist");
    const result = runInstaller(fake.env);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /PI_BIN/);
    assert.deepEqual(readCalls(fake.logFile), []);
  } finally {
    fake.cleanup();
  }
});

test("real Pi isolated agent dir installs local packages offline and skips teams on repeat", (t) => {
  const realPi = process.env.REAL_PI_BIN || "pi";
  const version = spawnSync(realPi, ["--version"], { encoding: "utf8", timeout: 5000 });
  if (version.error || version.status !== 0) {
    t.skip("real pi CLI not available");
    return;
  }
  const dir = makeTemp("install-real-pi-");
  try {
    const agentDir = join(dir, "agent");
    const cwd = join(dir, "cwd");
    const teamsDir = join(dir, "teams-pkg");
    mkdirSync(agentDir, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    mkdirSync(join(teamsDir, "skills", "teams"), { recursive: true });
    writeFileSync(
      join(teamsDir, "package.json"),
      JSON.stringify({
        name: "@tmustier/pi-agent-teams",
        version: "0.5.5",
        keywords: ["pi-package"],
        pi: { skills: ["./skills"] },
      }),
    );
    writeFileSync(
      join(teamsDir, "skills", "teams", "SKILL.md"),
      "---\nname: teams\ndescription: fake local teams package for installer test\n---\n\nFake teams skill.\n",
    );
    const env = {
      ...process.env,
      HOME: dir,
      PI_BIN: realPi,
      PI_CODING_AGENT_DIR: agentDir,
      PI_DEVELOP_SKILL_SOURCE: repoRoot,
      PI_AGENT_TEAMS_SOURCE: teamsDir,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
    };
    delete env.FAKE_FAIL_INSTALL;
    delete env.FAKE_FAIL_LIST;

    const first = runInstaller(env, cwd);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const settingsPath = join(agentDir, "settings.json");
    assert.ok(existsSync(settingsPath));
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    assert.equal(settings.packages.length, 2);

    const second = runInstaller(env, cwd);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    const settingsAfter = JSON.parse(readFileSync(settingsPath, "utf8"));
    assert.equal(settingsAfter.packages.length, 2);
    assert.doesNotMatch(second.stdout, /Installing Pi agent teams package:/);
    assert.match(second.stdout, /already present in pi list/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
