"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const desktop = path.resolve(__dirname, "../../apps/client-desktop");
const { writeRuntimeConfig } = require(desktop + "/hooks/server-config");
const { handleStatePost, sendStateHealthResponse } = require(desktop + "/src/server-route-state");
const themeLoader = require(desktop + "/src/theme-loader");
const mode = process.argv.at(-1) === "agy" ? "agy" : "gemini";
const electron = process.versions.electron ? require("electron") : null;
const executable = process.env.QA_AGENT;
const prompt = process.env.QA_PROMPT;
const node = process.env.QA_NODE || process.execPath;
const osHome = os.userInfo().homedir;
const ingressPort = 23334;
const modelPort = 24392;
const noOp = () => {};

assert.equal(process.platform, "darwin");
assert(path.isAbsolute(executable || ""), "Set QA_AGENT to the matching executable");
assert(prompt?.trim(), "Set QA_PROMPT to a short synthetic prompt");
assert(path.isAbsolute(node), "Set QA_NODE to an absolute Node.js executable");
if (electron) assert(process.env.QA_NODE, "Set QA_NODE to Node.js when using Electron");

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "claw-292-live-")));
const home = path.join(root, "home");
const workspace = path.join(root, "workspace");
const adData = path.join(root, "ads");
for (const dir of [home, workspace, adData, path.join(root, "electron")]) fs.mkdirSync(dir);
electron?.app.setPath("userData", path.join(root, "electron"));
let window;
const frames = [];
const paintChecks = [];
const events = [];
let modelCalls = 0;

themeLoader.init(desktop + "/src");
const theme = themeLoader.loadTheme(themeLoader.DEFAULT_THEME_ID);
const ctx = {
  theme, pendingPermissions: [],
  isAgentEnabled: (id) => id === (mode === "agy" ? "antigravity-cli" : "gemini-cli"),
  playSound: noOp, syncHitWin: noOp, sendToHitWin: noOp,
  sendToRenderer(name, state, asset) {
    if (name !== "state-change") return;
    console.log("ipc", state);
    if (!window || !asset) return;
    window.webContents.send(name, state, asset);
    paintChecks.push(checkFrame(state, path.basename(asset)));
  },
};
const runtime = require(desktop + "/src/state")(ctx);
runtime.refreshTheme();

async function checkFrame(state, basename) {
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(40);
    const mounted = await window.webContents.executeJavaScript(`
      [...document.querySelectorAll("#pet-media-layer img, #pet-media-layer object")].some(el => {
        const url = el.getAttribute("src") || el.getAttribute("data") || "";
        const loaded = el.tagName === "IMG" ? el.complete && el.naturalWidth > 0 : !!el.contentDocument?.documentElement;
        return loaded && url.includes(${JSON.stringify(basename)}) && Number(getComputedStyle(el).opacity) > 0;
      })
    `);
    if (!mounted) continue;
    const frame = await window.webContents.capturePage();
    if (!frame.isEmpty()) {
      frames.push(state);
      return;
    }
  }
}

const route = {
  ctx: {
    ...ctx, STATE_SVGS: runtime.STATE_SVGS, sessions: runtime.sessions, setState: runtime.setState,
    updateSession(id, state, event, options) {
      runtime.updateSession(id, state, event, options);
      events.push(event);
      console.log("event", event, state, runtime.sessions.get(id)?.state || "removed");
    },
  },
  codexOfficialTurns: new Map(),
  shouldDropForDnd: () => false,
  createRequestHookRecorder: () => ({
    acceptedUnlessDnd: noOp, droppedByDisabled: noOp, droppedByDnd: noOp, droppedInvalidAgent: noOp,
  }),
};
const ingress = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/state") {
    return sendStateHealthResponse(res, { getHookServerPort: () => ingressPort });
  }
  if (req.method === "POST" && req.url === "/state") return handleStatePost(req, res, route);
  res.writeHead(404).end();
});
const model = http.createServer((req, res) => {
  req.resume(); // Discard the synthetic request body.
  req.on("end", async () => {
    if (req.method !== "POST" || !req.url.includes(":streamGenerateContent")) {
      return res.writeHead(404).end("{}");
    }
    modelCalls++;
    await delay(1300);
    const parts = mode === "gemini" && modelCalls === 1
      ? [{ functionCall: { name: "glob", args: { pattern: "*.qa" } } }]
      : [{ text: "2" }];
    const result = {
      candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    };
    res.writeHead(200, { "Content-Type": "text/event-stream" }).end("data: " + JSON.stringify(result) + "\n\n");
  });
});
function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
function invoke(args) {
  // OS-level containment includes native child processes and installer hooks.
  const profile = [
    "(version 1)", "(allow default)", "(deny network-outbound)",
    `(allow network-outbound (remote ip "localhost:${ingressPort}") (remote ip "localhost:${modelPort}"))`,
    `(deny file-write* (subpath ${JSON.stringify(osHome)}))`,
    ...[".gemini", ".clawd"].map((dir) => `(deny file-read* (subpath ${JSON.stringify(path.join(osHome, dir))}))`),
  ].join(" ");
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, executable, ...args], {
      cwd: workspace,
      detached: true,
      stdio: "ignore",
      env: {
        HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local/share"),
        XDG_CACHE_HOME: path.join(home, ".cache"), TMPDIR: root, GEMINI_CLI_HOME: home,
        TERM: "dumb", PATH: path.dirname(node) + ":/usr/bin:/bin", CLAWAD_DATA: adData,
        GEMINI_API_KEY: "fixture", GOOGLE_GEMINI_BASE_URL: "http://127.0.0.1:" + modelPort,
      },
    });
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
    }, 20000);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => { clearTimeout(timer); resolve(code); });
  });
}

async function main() {
  await listen(ingress, ingressPort);
  await listen(model, modelPort);
  assert(writeRuntimeConfig(ingressPort, { homeDir: home }));
  if (electron) {
    await electron.app.whenReady();
    electron.app.dock?.hide();
    const config = themeLoader.createThemeContext(theme).getRendererConfig();
    window = new electron.BrowserWindow({
      show: false, transparent: true, width: 320, height: 240,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true,
        preload: desktop + "/src/preload.js",
        additionalArguments: ["--theme-config=" + JSON.stringify(config)],
      },
    });
    await window.loadFile(desktop + "/src/index.html");
  }
  const options = { homeDir: home, nodeBin: node, silent: true, backup: true };
  const agyFixture = mode === "agy";
  const file = path.join(home, agyFixture ? ".gemini/config/hooks.json" : ".gemini/settings.json");
  const existing = agyFixture
    ? { "qa-existing": { enabled: false } }
    : {
      hooks: { SessionStart: [{ hooks: [{ name: "qa-existing", type: "command", command: "/usr/bin/true" }] }] },
      hooksConfig: { enabled: true }, telemetry: { enabled: false }, general: { enableAutoUpdate: false },
      security: { auth: { selectedType: "gemini-api-key" } },
    };
  writeJson(file, existing);
  if (!agyFixture) {
    writeJson(path.join(home, ".gemini/trustedFolders.json"), { [workspace]: "TRUST_FOLDER" });
  }
  const before = fs.readFileSync(file);
  const hooks = require(desktop + (agyFixture ? "/hooks/antigravity-install" : "/hooks/gemini-install"));
  const register = agyFixture ? hooks.registerAntigravityHooks : hooks.registerGeminiHooks;
  const remove = agyFixture ? hooks.unregisterAntigravityHooks : hooks.unregisterGeminiHooks;
  try {
    assert.equal(register(options).added, agyFixture ? 4 : 8);
    const connected = fs.readFileSync(file);
    assert.equal(register(options).skipped, agyFixture ? 4 : 8);
    assert.deepEqual(fs.readFileSync(file), connected);
    const args = agyFixture
      ? ["--settings", '{"modelProvider":"gemini"}', "--mode", "plan", "--print", prompt, "--print-timeout", "15s"]
      : ["--model", "gemini-2.5-flash", "--prompt", prompt, "--output-format", "text"];
    assert.equal(await invoke(args), 0);
    await delay(650);
    assert.equal(modelCalls, agyFixture ? 1 : 2);
    const required = agyFixture
      ? ["UserPromptSubmit", "AfterAgent", "Stop"]
      : ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "AfterAgent", "SessionEnd"];
    for (const event of required) assert(events.includes(event), "Missing " + event);
    await Promise.all(paintChecks);
    if (electron) assert(frames.includes("thinking") && frames.includes(agyFixture ? "attention" : "working"));
    assert.equal(remove(options).removed, agyFixture ? 1 : 8);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), existing);
    assert.deepEqual(fs.readdirSync(adData), []);
    console.log("model calls", modelCalls, "Chromium frames", frames.join(", ") || "not requested");
  } finally {
    fs.writeFileSync(file, before);
    assert.deepEqual(fs.readFileSync(file), before);
    console.log("fixture restored byte-for-byte");
  }
}

main().catch((err) => {
  console.error(err.code || err.name, err.message.replaceAll(root, "<test profile>"));
  process.exitCode = 1;
}).finally(() => {
  runtime.cleanup();
  for (const server of [ingress, model]) {
    server.closeAllConnections();
    server.close();
  }
  window?.destroy();
  fs.rmSync(root, { recursive: true, force: true });
  electron?.app.exit(process.exitCode || 0);
});
