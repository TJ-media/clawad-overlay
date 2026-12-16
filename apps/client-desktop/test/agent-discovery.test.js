"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { getAllAgents } = require("../agents/registry");
const { INSTALLABLE_AGENT_IDS, installAgentIntegration, uninstallAgentIntegration, setAgentCustomDiscoveryPaths } = require("../src/settings-actions-agents");
const { detectAgentInstallations } = require("../src/agent-installation-detector");
const { bucketAgentsForTutorial } = require("../src/tutorial-agent-buckets");
const { classifyAgent, connectionStatus, describeAgent, matchesAgentName, profiles, shouldShowNextStep } = require("../src/agent-discovery");
const strings = require("../src/agent-discovery-i18n");
const copilot = require("../hooks/copilot-install");
const antigravity = require("../hooks/antigravity-install");
const { registerPiExtension, unregisterPiExtension, DEFAULT_EXTENSION_DIR } = require("../hooks/pi-install");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claw-293-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const homeDir = path.join(root, "home");
  fs.mkdirSync(homeDir);
  return { root, homeDir, dataDir: path.join(root, "ads"), env: {}, localDiscovery: true, skipDefaultIntegrations: false };
}

function write(file, text, options) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, options);
  return file;
}

function get(report, id) {
  return report.agents.find((agent) => agent.agentId === id);
}

test("Settings and onboarding can find all 21 built-ins and separate registration from local detection", (t) => {
  const options = fixture(t);
  const report = detectAgentInstallations(options);
  const ids = getAllAgents().map((agent) => agent.id);
  assert.equal(report.agents.length, 21);
  assert.deepEqual(Object.keys(profiles).sort(), ids.slice().sort());
  assert.deepEqual([...INSTALLABLE_AGENT_IDS].sort(), ids.slice().sort());
  const buckets = bucketAgentsForTutorial({
    installableIds: INSTALLABLE_AGENT_IDS,
    detectionAgents: report.agents,
    agentsPref: { codex: { integrationInstalled: true, enabled: false } },
  });
  assert.deepEqual(buckets.cleanup.map((entry) => entry.agentId), ["codex"]);
  assert.deepEqual(buckets.install, []);
  assert.equal(buckets.unavailable.length, 20);
  assert.equal(classifyAgent({ connected: true, detection: get(report, "codex") }), "connected");
  assert.equal(buckets.unavailable.some((agent) => matchesAgentName(agent.label, agent.agentId, "  ANTIGRAVITY ")), true);
  assert.equal(buckets.unavailable.some((agent) => matchesAgentName(agent.label, agent.agentId, "  MUSE CODE ")), true);
  assert.equal(connectionStatus({ installed: false }), "discoveryUnregistered");
  assert.equal(connectionStatus({ installed: true, enabled: false, lastStateAt: 1 }), "discoveryDisabled");
  assert.equal(connectionStatus({ installed: true, enabled: true, lastStateAt: null }), "discoveryWaiting");
  assert.equal(connectionStatus({ installed: true, enabled: true, lastStateAt: 1 }), "discoveryReceived");
});

test("a config trace is not recommended, while an executable in a saved path is; no hooks are changed", (t) => {
  const options = fixture(t);
  const config = write(path.join(options.homeDir, ".gemini", "settings.json"), '{"theme":"fixture"}');
  const trace = get(detectAgentInstallations(options), "gemini-cli");
  assert.equal(trace.discoveryReason, "trace");
  assert.equal(classifyAgent({ detection: trace }), "unavailable");
  const bin = write(path.join(options.root, "alternate", process.platform === "win32" ? "gemini.cmd" : "gemini"), "fixture", { mode: 0o755 });
  const wrong = write(path.join(options.root, "other", "agent"), "different tool", { mode: 0o755 });
  const result = setAgentCustomDiscoveryPaths({ agentId: "gemini-cli", addPath: bin }, { snapshot: { agents: {
    "gemini-cli": { customDiscoveryPaths: [wrong] },
  } } });
  const found = get(detectAgentInstallations({ ...options, snapshot: result.commit }), "gemini-cli");
  assert.equal(classifyAgent({ detection: found }), "recommended");
  assert.deepEqual(found.customPaths, [{ path: wrong, status: "invalidPath" }, { path: bin, status: "foundPath" }]);
  assert.equal(fs.readFileSync(config, "utf8"), '{"theme":"fixture"}');
  const cursor = get(detectAgentInstallations({
    ...options, snapshot: { agents: { "cursor-agent": { customDiscoveryPaths: [wrong] } } },
  }), "cursor-agent");
  assert.equal(cursor.detectedInstalled, false, "generic agent alias could belong to a different tool");
});

test("Windows command candidates and duplicate installations are identified without running them", (t) => {
  const options = fixture(t);
  const dirs = [path.join(options.root, "one"), path.join(options.root, "two")];
  for (const dir of dirs) write(path.join(dir, "qwen.cmd"), "@exit /b 17");
  const report = detectAgentInstallations({ ...options, platform: "win32", env: { Path: dirs.join(";") } });
  const entry = get(report, "qwen-code");
  assert.equal(entry.detectedInstalled, true);
  assert.equal(entry.discoveryIssue, "duplicate");
  assert.deepEqual(entry.matches, dirs.map((dir) => path.join(dir, "qwen.cmd")));
});

test("discovery distinguishes corrupt JSON/TOML and read-only config and install leaves failed tools untouched", async (t) => {
  const options = fixture(t);
  const gemini = write(path.join(options.homeDir, ".gemini", "settings.json"), "{broken");
  const whale = write(path.join(options.homeDir, ".codewhale", "config.toml"), "broken = [\n");
  const qwen = write(path.join(options.homeDir, ".qwen", "settings.json"), "{}", { mode: 0o444 });
  const report = detectAgentInstallations({ ...options, platform: "darwin" });
  assert.equal(get(report, "gemini-cli").configurationIssue, "corrupt");
  assert.equal(get(report, "codewhale").configurationIssue, "corrupt");
  if (process.platform !== "win32") assert.equal(get(report, "qwen-code").configurationIssue, "readOnly");
  // Reuse the Settings command seam and prove a failed selection doesn't mutate
  // prefs or prevent a later, independent selection from connecting.
  const snapshot = { agents: { "gemini-cli": { enabled: false }, pi: { enabled: false } } };
  const used = [];
  const deps = {
    snapshot,
    preflightAgentConnection: (id) => get(report, id).configurationIssue,
    syncIntegrationForAgent: (id) => { used.push(id); return { status: "ok" }; },
  };
  assert.deepEqual(await installAgentIntegration("gemini-cli", deps), { status: "error", issue: "corrupt" });
  const result = await installAgentIntegration("pi", deps);
  assert.equal(result.commit.agents.pi.integrationInstalled, true);
  assert.equal(result.commit.agents["gemini-cli"].enabled, false);
  assert.deepEqual(used, ["pi"]);
  assert.equal(fs.readFileSync(gemini, "utf8"), "{broken");
  assert.equal(fs.readFileSync(whale, "utf8"), "broken = [\n");
  assert.equal(fs.readFileSync(qwen, "utf8"), "{}");
});

test("Copilot reports an existing permission hook and leaves it intact on repeat connection", (t) => {
  const options = fixture(t);
  const copilotHome = path.join(options.homeDir, ".copilot");
  const source = JSON.stringify({ version: 1, hooks: { permissionRequest: [{ type: "command", bash: "user-approval" }] } });
  const config = write(path.join(copilotHome, "hooks", "hooks.json"), source);
  const before = get(detectAgentInstallations(options), "copilot-cli");
  assert.equal(before.permissionConflict, true);
  const opts = { homeDir: options.homeDir, env: {}, nodeBin: process.execPath, silent: true };
  assert.equal(copilot.registerCopilotHooks(opts).permissionSkippedDueToUserHook, true);
  const first = fs.readFileSync(config, "utf8");
  assert.equal(copilot.registerCopilotHooks(opts).permissionSkippedDueToUserHook, true);
  assert.equal(fs.readFileSync(config, "utf8"), first);
  assert.deepEqual(JSON.parse(first).hooks.permissionRequest, JSON.parse(source).hooks.permissionRequest);
  copilot.unregisterCopilotHooks(opts);
  assert.deepEqual(JSON.parse(fs.readFileSync(config, "utf8")).hooks.permissionRequest, JSON.parse(source).hooks.permissionRequest);
});

test("Antigravity is idempotent and preserves mixed hook groups on POSIX and Windows command generation", (t) => {
  const { homeDir } = fixture(t);
  const original = {
    existing: { Stop: [{ type: "command", command: "other-integration" }] },
    clawd: { enabled: false, PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "user-post-tool" }] }] },
  };
  for (const platform of ["darwin", "win32"]) {
    const configPath = write(path.join(homeDir, platform, "hooks.json"), JSON.stringify(original));
    const opts = { homeDir, platform, configPath, nodeBin: process.execPath, silent: true };
    assert.equal(antigravity.registerAntigravityHooks(opts).added, 4);
    const once = fs.readFileSync(configPath, "utf8");
    assert.equal(antigravity.registerAntigravityHooks(opts).skipped, 4);
    assert.equal(fs.readFileSync(configPath, "utf8"), once);
    assert.equal(antigravity.unregisterAntigravityHooks(opts).removed, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(configPath, "utf8")), original);
  }
});

test("Pi removal preserves unrelated files and can be reconnected", (t) => {
  const { homeDir } = fixture(t);
  const parentDir = path.join(homeDir, ".pi", "agent");
  const extensionDir = path.join(parentDir, "extensions", path.basename(DEFAULT_EXTENSION_DIR));
  const userFile = write(path.join(extensionDir, "user-note.txt"), "keep this");
  const options = { parentDir, silent: true };
  assert.equal(registerPiExtension(options).installed, true);
  assert.equal(unregisterPiExtension(options).removed, true);
  assert.equal(fs.readFileSync(userFile, "utf8"), "keep this");
  assert.equal(registerPiExtension(options).installed, true);
});

test("catalog evidence and feature labels are translated, independent of registration or receipt", () => {
  for (const dictionary of Object.values(strings)) {
    for (const agent of getAllAgents()) {
      const description = describeAgent(agent.id, agent.capabilities, {
        connectionPaths: ["/fixture"], managedEntry: "hook.js", adPrerequisites: "cliMissing",
      }, (key) => dictionary[key]);
      const { nextStep, approvalNotice, warnings, technical } = description;
      assert.ok(technical.length >= 9, agent.name);
      const lines = [nextStep, approvalNotice, ...warnings, ...technical];
      assert.ok(lines.every((line) => typeof line === "string" && !line.includes("{version}")), agent.name);
      assert.ok(technical.some((line) => line.includes("/fixture")), agent.name);
      assert.ok(![nextStep, approvalNotice, ...warnings].some((line) => line.includes("/fixture")), agent.name);
    }
  }
  const t = (key) => key;
  assert.ok(describeAgent("gemini-cli", { notificationHook: true }, {}, t).technical.includes("discoveryApproval_native"));
  assert.ok(describeAgent("pi", {}, {}, t).technical.includes("discoveryAdsNone"));
  assert.ok(describeAgent("codex", { permissionApproval: true }, {}, t).technical.includes("discoveryAdsConditional"));
  assert.ok(describeAgent("opencode", {}, {}, t).technical.includes("discoveryStateUnverified"));
});

test("connection guidance keeps preflight warnings visible and follows live receipt", () => {
  const description = describeAgent("antigravity-cli", {}, {
    discoveryIssue: "readOnly",
    permissionConflict: true,
    matches: ["/fixture/one", "/fixture/two"],
  }, (key) => strings.en[key]);
  assert.equal(description.warnings.length, 2);
  assert.match(description.warnings[0], /read-only/);
  assert.match(description.warnings[1], /Existing permission hook/);
  assert.equal(description.approvalNotice, "");
  assert.ok(description.technical.includes("/fixture/one"));
  assert.equal(shouldShowNextStep({ installed: false, enabled: false }), true);
  assert.equal(shouldShowNextStep({ installed: true, enabled: false }), false);
  assert.equal(shouldShowNextStep({ installed: true, enabled: true }), true);
  assert.equal(shouldShowNextStep({ installed: true, enabled: true, lastStateAt: 12 }), false);
});

test("MiMo uses JSONC for every settings filename during connect and remove", async (t) => {
  const options = fixture(t);
  const { registerMimocodePlugin, unregisterMimocodePlugin } = require("../hooks/mimocode-install");
  const dir = path.join(options.homeDir, ".config", "mimocode");
  for (const filename of ["config.json", "mimocode.json", "mimocode.jsonc"]) {
    write(path.join(dir, filename), '{ /* user setting */ "theme": "dark", }');
  }
  const configPath = path.join(dir, "mimocode.jsonc");
  const installerOptions = { configPath, silent: true };
  const deps = {
    preflightAgentConnection: () => get(detectAgentInstallations(options), "mimocode").configurationIssue,
    syncIntegrationForAgent: () => registerMimocodePlugin(installerOptions),
    uninstallIntegrationForAgent: () => unregisterMimocodePlugin(installerOptions),
  };
  assert.equal((await installAgentIntegration("mimocode", deps)).status, "ok");
  assert.match(fs.readFileSync(configPath, "utf8"), /mimocode-plugin/);
  assert.equal((await uninstallAgentIntegration("mimocode", deps)).status, "ok");
  assert.doesNotMatch(fs.readFileSync(configPath, "utf8"), /mimocode-plugin/);
  for (const filename of ["config.json", "mimocode.json", "mimocode.jsonc"]) {
    assert.match(fs.readFileSync(path.join(dir, filename), "utf8"), /user setting/);
  }
});

test("removing Codex hooks does not require write access to config.toml", async (t) => {
  if (process.platform === "win32") return t.skip("POSIX mode bits");
  const options = fixture(t);
  const { integrationPlan } = require("../src/agent-local-discovery");
  const { unregisterCodexHooks } = require("../hooks/codex-install");
  const dir = path.join(options.homeDir, ".codex");
  const config = write(path.join(dir, "config.toml"), "[features]\nhooks = true\n", { mode: 0o444 });
  const userHook = { type: "command", command: "user-hook" };
  const hooksPath = write(path.join(dir, "hooks.json"), JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: "command", command: "node codex-hook.js" }, userHook] }] },
  }));
  const preflightAgentConnection = (agentId, operation) => integrationPlan({ agentId }, { configPath: hooksPath, parentDir: dir }, {
    ...options, fs, platform: process.platform, operation,
  }).configurationIssue;
  assert.equal(preflightAgentConnection("codex"), "readOnly");
  const result = await uninstallAgentIntegration("codex", {
    preflightAgentConnection,
    uninstallIntegrationForAgent: () => unregisterCodexHooks({ hooksPath, silent: true }),
  });
  assert.equal(result.status, "ok");
  assert.deepEqual(JSON.parse(fs.readFileSync(hooksPath, "utf8")).hooks.Stop, [{ hooks: [userHook] }]);
  assert.equal(fs.readFileSync(config, "utf8"), "[features]\nhooks = true\n");
});
