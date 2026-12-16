"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { resolveNodeBin } = require("./server-config");
const { asarUnpackedPath, readJsonFile, removeMatchingCommandHooks } = require("./json-utils");
const { eventMap } = require("../agents/muse-code");

const MARKER = "muse-code-hook.js";
const EVENTS = Object.keys(eventMap);
const BINARY_NAME = /^muse-bin-(\d+\.\d+\.\d+-R\d+(?:\.\d+)?)$/;
const signatureCache = new Map();

function resolveMuseSettingsPath({ homeDir = os.homedir(), env = process.env } = {}) {
  const config = env.XDG_CONFIG_HOME;
  return path.join(config && path.isAbsolute(config) ? config : path.join(homeDir, ".config"), "muse", "settings.json");
}

function nativeMuseCode(file, stat) {
  const identity = `${file}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  if (signatureCache.has(identity)) return signatureCache.get(identity);
  const result = spawnSync("/usr/bin/codesign", [
    "--verify", "--strict",
    '-R=identifier "muse-arm64" and anchor apple generic and certificate leaf[subject.OU] = "V9WTTPBFK9"',
    file,
  ], { timeout: 10000, stdio: "ignore" });
  if (signatureCache.size >= 32) signatureCache.clear();
  signatureCache.set(identity, result.status === 0);
  return result.status === 0;
}

function resolveMuseCodeExecutable(candidate, platform = process.platform) {
  if (platform !== "darwin") return null;
  try {
    const file = fs.realpathSync(candidate);
    const stat = fs.statSync(file);
    if (!stat.isFile() || !(stat.mode & 0o111)) return null;
    if (stat.size >= 10 * 1024 * 1024) return nativeMuseCode(file, stat) ? file : null;
    if (stat.size > 96 * 1024 || path.basename(file) !== "muse") return null;
    // Inspect the installer shim without running it or letting it update.
    const launcher = fs.readFileSync(file, "utf8");
    if (!launcher.includes("https://api.meta.ai/muse-code/channels/") ||
        !launcher.includes("muse-code/launcher-") || !launcher.includes("active_binary()")) return null;
    const dir = path.dirname(file);
    const marker = path.join(dir, ".muse-version");
    if (fs.statSync(marker).size > 64) return null;
    const active = fs.readFileSync(marker, "utf8").trim();
    const name = `muse-bin-${active}`;
    if (!BINARY_NAME.test(name)) return null;
    const binary = fs.realpathSync(path.join(dir, name));
    const installed = fs.statSync(binary);
    return installed.isFile() && (installed.mode & 0o111) && nativeMuseCode(binary, installed) ? binary : null;
  } catch {
    return null;
  }
}

function quote(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

const isOverlayCommand = (command) => /(?:^|\/)muse-code-hook\.js' 'clawad-muse-state' /.test(command);

function editMuseHooks(settingsPath, nodeBin) {
  // The CLI activity installer uses this same short-lived lock on the Muse
  // settings file. Each side only owns its own command entries.
  let root;
  let mode = 0o600;
  try {
    if (fs.lstatSync(settingsPath).isSymbolicLink()) throw new Error("Muse settings path is a symbolic link");
    root = readJsonFile(settingsPath);
    mode = fs.statSync(settingsPath).mode & 0o777;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (!nodeBin) return { removed: 0 };
    root = { schema_version: 1 };
  }
  if (!root || root.schema_version !== 1 ||
      (root.hooks !== undefined && (!root.hooks || typeof root.hooks !== "object" || Array.isArray(root.hooks)))) {
    throw new Error("Invalid Muse Code settings.json");
  }
  const before = JSON.stringify(root);
  const hooks = root.hooks || {};
  const script = asarUnpackedPath(path.join(__dirname, MARKER));
  let removed = 0;
  for (const event of EVENTS) {
    const current = hooks[event];
    if (current !== undefined && !Array.isArray(current)) throw new Error("Invalid Muse Code hook group");
    const command = nodeBin && ("exec " + [nodeBin, script, "clawad-muse-state", event].map(quote).join(" "));
    const entry = { hooks: [{ type: "command", command, timeout: 3, ...(event === "ToolUseStart" ? { async: true } : {}) }] };
    const result = removeMatchingCommandHooks(current, isOverlayCommand);
    if (nodeBin && result.removed === 1 && current.some((item) => JSON.stringify(item) === JSON.stringify(entry))) continue;
    removed += result.removed;
    const next = result.entries || [];
    if (nodeBin) next.push(entry);
    if (next.length || current?.length === 0) hooks[event] = next;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length || nodeBin) root.hooks = hooks;
  else if (removed) delete root.hooks;
  if (JSON.stringify(root) === before) return { added: 0, updated: 0, removed: 0, skipped: nodeBin ? EVENTS.length : 0 };
  const tmp = `${settingsPath}.clawad-${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(root, null, 2) + "\n", { mode, flag: "wx" });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, settingsPath);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
  return { added: nodeBin && !removed ? EVENTS.length : 0, updated: nodeBin && removed ? EVENTS.length : 0, removed };
}

function changeMuseHooks(options, install) {
  if (install && (process.platform !== "darwin" || process.arch !== "arm64")) {
    return { status: "error", issue: "musePlatform", message: "Muse Code integration requires an Apple Silicon Mac" };
  }
  const settings = options.settingsPath || resolveMuseSettingsPath(options);
  if (!install && !fs.existsSync(settings)) return { removed: 0 };
  const nodeBin = install ? options.nodeBin || resolveNodeBin(options) : null;
  if (install && !nodeBin) return { status: "error", message: "Node.js could not be found" };
  fs.mkdirSync(path.dirname(settings), { recursive: true, mode: 0o700 });
  const lock = `${settings}.clawad-muse.lock`;
  const fd = fs.openSync(lock, "wx", 0o600);
  try {
    return editMuseHooks(settings, nodeBin);
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

module.exports = {
  MARKER, EVENTS, resolveMuseSettingsPath, resolveMuseCodeExecutable,
  registerMuseHooks: (options = {}) => changeMuseHooks(options, true),
  unregisterMuseHooks: (options = {}) => changeMuseHooks(options, false),
};
