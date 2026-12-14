"use strict";

// The spawned fixture hooks preload this file to block fallback to another
// running overlay, including when the QA listener fails to respond.
if (require.main !== module) {
  const net = require("node:net");
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (options?.host !== "127.0.0.1" || Number(options.port) !== Number(process.env.CLAW_QA_PORT)) {
      process.nextTick(() => this.destroy(new Error("QA loopback target rejected")));
      return this;
    }
    return connect.apply(this, args);
  };
  return;
}

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const os = require("node:os");
assert.equal(process.platform, "darwin", "This fixture uses the macOS hook environment");
const app = path.resolve(__dirname, "../../apps/client-desktop");
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "claw-292-"));
const home = path.join(sandbox, "home");
const cwd = path.join(sandbox, "workspace");
const ads = path.join(sandbox, "ads");
for (const dir of [home, cwd, ads]) fs.mkdirSync(dir);
const { writeRuntimeConfig } = require(app + "/hooks/server-config");
const { sendStateHealthResponse, handleStatePost } = require(app + "/src/server-route-state");
const installers = require(app + "/hooks/antigravity-install");
const themeLoader = require(app + "/src/theme-loader");
themeLoader.init(app + "/src");
const ctx = {
  theme: themeLoader.loadTheme(themeLoader.DEFAULT_THEME_ID),
  pendingPermissions: [],
  isAgentEnabled: () => enabled,
  playSound() {},
  syncHitWin() {},
  sendToHitWin() {},
  sendToRenderer(name, state) { if (name === "state-change") console.log("visual", state); },
};
const runtime = require(app + "/src/state")(ctx);
runtime.refreshTheme();
let enabled = true;
const port = 23334;
const options = {
  ctx: {
    ...ctx,
    STATE_SVGS: runtime.STATE_SVGS,
    sessions: runtime.sessions,
    setState: runtime.setState,
    updateSession(id, state, event, opts) {
      runtime.updateSession(id, state, event, opts);
      console.log("accepted", opts.agentId, event, state, runtime.sessions.get(id)?.state ?? "removed", runtime.sessions.size);
    },
  },
  codexOfficialTurns: new Map(),
  createRequestHookRecorder() {
    return {
      acceptedUnlessDnd() {},
      droppedByDisabled() { console.log("disabled gate"); },
      droppedByDnd() {},
      droppedInvalidAgent() {},
    };
  },
  shouldDropForDnd: () => false,
};
const server = http.createServer((req, res) => {
  if (req.url === "/state" && req.method === "GET") return sendStateHealthResponse(res, { getHookServerPort: () => port });
  if (req.url === "/state" && req.method === "POST") return handleStatePost(req, res, options);
  res.writeHead(404).end();
});

function invoke(script, event, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(app, "hooks", script), event], {
      cwd,
      env: {
        HOME: home,
        PATH: path.dirname(process.execPath) + ":/usr/bin:/bin",
        TMPDIR: sandbox,
        XDG_CONFIG_HOME: path.join(home, ".config"),
        XDG_DATA_HOME: path.join(home, ".local", "share"),
        XDG_CACHE_HOME: path.join(home, ".cache"),
        CLAWAD_DATA: ads,
        CLAW_QA_PORT: String(port),
        NODE_OPTIONS: "--require=" + JSON.stringify(__filename),
        TERM: "dumb",
      },
    });
    child.on("error", reject);
    child.stdin.on("error", () => {});
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.end(JSON.stringify(payload));
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error("QA hook failed")));
  });
}

(async () => {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  assert(writeRuntimeConfig(port, { homeDir: home }));
  const configDir = path.join(home, ".gemini", "config");
  const statusDir = path.join(home, ".gemini", "antigravity-cli");
  const hookConfig = path.join(configDir, "hooks.json");
  const statusConfig = path.join(statusDir, "settings.json");
  const cleanHome = path.join(sandbox, "empty");
  assert.equal(installers.registerAntigravityHooks({ homeDir: cleanHome, silent: true }).installed, false);
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(statusDir, { recursive: true });
  const fixture = { "qa-existing": { enabled: false, Stop: [{ type: "command", command: "true" }] } };
  const statusFixture = { statusLine: { type: "command", command: "true" } };
  fs.writeFileSync(hookConfig, JSON.stringify(fixture, null, 2) + "\n");
  fs.writeFileSync(statusConfig, JSON.stringify(statusFixture, null, 2) + "\n");
  const originalHooks = fs.readFileSync(hookConfig);
  const originalStatus = fs.readFileSync(statusConfig);
  try {
    const opts = { homeDir: home, nodeBin: process.execPath, silent: true, backup: true };
    const first = installers.registerAntigravityHooks(opts);
    const again = installers.registerAntigravityHooks(opts);
    const status = installers.registerAntigravityStatusline(opts);
    console.log("registration", first.added, "repeat-skipped", again.skipped, "existing-statusLine", status.skippedExisting);
    assert.equal(first.added, 4);
    assert.equal(again.skipped, 4);
    assert.equal(status.skippedExisting, true);
    const agy = (event, id, fields = {}) => invoke("antigravity-hook.js", event, { conversationId: id, ...fields });
    const gemini = (event, id, fields = {}) => invoke("gemini-hook.js", event, { session_id: id, ...fields });
    await agy("PreInvocation", "fixture-a");
    assert.equal(runtime.sessions.size, 1);
    await agy("PostToolUse", "fixture-a");
    await agy("Stop", "fixture-a", { fullyIdle: false });
    assert.deepEqual([...runtime.sessions.values()].map(({ state }) => state), ["working"]);
    await agy("PreInvocation", "fixture-b");
    await gemini("SessionStart", "fixture-a");
    await gemini("BeforeAgent", "fixture-a");
    assert.equal(runtime.sessions.size, 3);
    await gemini("AfterAgent", "fixture-a");
    assert.equal([...runtime.sessions.values()].find((s) => s.agentId === "gemini-cli").state, "idle");
    await gemini("SessionEnd", "fixture-a");
    assert.equal(runtime.sessions.size, 2);
    await agy("PostInvocation", "fixture-a");
    await agy("Stop", "fixture-b");
    await agy("PostToolUse", "fixture-a", { error: true });
    await agy("Stop", "fixture-b", { terminationReason: "error" });
    const before = fs.readFileSync(hookConfig);
    enabled = false;
    runtime.clearSessionsByAgent("antigravity-cli");
    await agy("PreInvocation", "fixture-a");
    assert.equal(runtime.sessions.size, 0);
    assert.deepEqual(fs.readFileSync(hookConfig), before);
    enabled = true;
    await agy("PreInvocation", "fixture-a");
    assert.equal(runtime.sessions.size, 1);
    assert.equal(fs.readdirSync(ads).length, 0);
    const removed = installers.unregisterAntigravityHooks(opts);
    const statusRemoved = installers.unregisterAntigravityStatusline(opts);
    assert.equal(removed.removed, 1);
    assert.equal(statusRemoved.removed, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(hookConfig)), fixture);
    assert.deepEqual(fs.readFileSync(statusConfig), originalStatus);
    assert.deepEqual(fs.readFileSync(removed.backupPath), before);
    console.log("uninstall", removed.removed, "previous group and statusline preserved; backup inspected; ads empty");
  } finally {
    fs.writeFileSync(hookConfig, originalHooks);
    fs.writeFileSync(statusConfig, originalStatus);
    assert.deepEqual(fs.readFileSync(hookConfig), originalHooks);
    assert.deepEqual(fs.readFileSync(statusConfig), originalStatus);
    console.log("fixture restore byte-identical");
  }
})().catch((error) => {
  console.error(error.name, error.code || "QA assertion failed");
  process.exitCode = 1;
}).finally(() => {
  runtime.cleanup();
  server.close();
  fs.rmSync(sandbox, { recursive: true, force: true });
});
