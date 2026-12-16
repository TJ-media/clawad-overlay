"use strict";

const path = require("path");
const { profiles } = require("./agent-discovery");
const copilot = require("../hooks/copilot-install");
const antigravity = require("../hooks/antigravity-install");
const { resolveMuseCodeExecutable } = require("../hooks/muse-code-install");

function findExecutables(agentId, paths, { fs, homeDir, env, platform }) {
  const profile = profiles[agentId];
  if (!profile) return { matches: [], customPaths: [] };
  const names = profile[2];
  const bundles = profile[3] || [];
  const windows = platform === "win32";
  const extensions = windows ? [".exe", ".cmd", ".bat"] : [""];
  const basenames = new Set(names.flatMap((name) => extensions.map((ext) => name + ext)));
  const cursorAliases = agentId === "cursor-agent" ? extensions.map((ext) => "agent" + ext) : [];
  const bundleNames = new Set(bundles.map((name) => name.toLowerCase() + ".app"));
  const matches = new Map();
  function probe(candidate) {
    try {
      const stat = fs.statSync(candidate);
      const name = path.basename(candidate).toLowerCase();
      const museExecutable = agentId === "muse-code" ? resolveMuseCodeExecutable(candidate, platform) : null;
      if (agentId === "muse-code" && !museExecutable) return false;
      const real = fs.realpathSync(candidate);
      const isBundle = platform === "darwin" && bundleNames.has(name) && stat.isDirectory()
        && fs.statSync(path.join(real, "Contents", "Info.plist")).isFile();
      const recognized = agentId === "muse-code" || basenames.has(name)
        || (cursorAliases.includes(name) && basenames.has(path.basename(real).toLowerCase()));
      const isBinary = recognized && stat.isFile() && (windows || (stat.mode & 0o111) !== 0);
      if (!isBundle && !isBinary) return false;
      const key = museExecutable || (windows ? real.toLowerCase() : real);
      if (!matches.has(key)) matches.set(key, candidate);
      return true;
    } catch {
      return false;
    }
  }
  function probeDirectory(dir) {
    let found = false;
    for (const name of [...basenames, ...cursorAliases]) {
      if (probe(path.join(dir, name))) found = true;
    }
    if (platform === "darwin") {
      for (const name of bundles) {
        if (probe(path.join(dir, name + ".app"))) found = true;
      }
    }
    return found;
  }
  const customPaths = paths.customDiscoveryPaths.map((candidate) => {
    if (!path.isAbsolute(candidate)) return { path: candidate, status: "invalidPath" };
    try {
      const stat = fs.statSync(candidate);
      const found = probe(candidate) || (stat.isDirectory()
        && (probeDirectory(candidate) || probeDirectory(path.join(candidate, "bin"))));
      return { path: candidate, status: found ? "foundPath" : "invalidPath" };
    } catch {
      return { path: candidate, status: "invalidPath" };
    }
  });
  const conventional = windows
    ? [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Microsoft", "WindowsApps"),
      env.APPDATA && path.join(env.APPDATA, "npm"),
      ...bundles.flatMap((name) => [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs", name),
        env.ProgramFiles && path.join(env.ProgramFiles, name)])]
    : [path.join(homeDir, ".local", "bin"), path.join(homeDir, "bin"), "/opt/homebrew/bin", "/usr/local/bin",
      ...(bundles.length ? ["/Applications", path.join(homeDir, "Applications")] : [])];
  const dirs = String(env.PATH || env.Path || "").split(windows ? ";" : ":");
  for (const dir of new Set([...dirs, ...conventional].filter((dir) => dir && path.isAbsolute(dir)))) {
    probeDirectory(dir);
  }
  for (const candidate of paths.commandPaths) probe(candidate);
  return { matches: [...matches.values()], customPaths };
}

function preflightFile(file, { fs, platform }, { jsonc = false } = {}) {
  for (let target = file; target; target = path.dirname(target)) {
    try {
      const stat = fs.statSync(target);
      if (target !== file && !stat.isDirectory()) return "invalidPath";
      if (target === file && !stat.isFile()) return "invalidPath";
      if (platform !== "win32" && !(stat.mode & 0o222)) return "readOnly";
      fs.accessSync(target, fs.constants.W_OK);
      if (target !== file) return null;
      if (!/\.(?:jsonc?|toml)$/.test(file)) continue;
      const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
      let value;
      if (file.endsWith(".toml")) {
        try {
          const settings = require("smol-toml").parse(text);
          if (settings.hooks?.enabled === false || settings.features?.hooks === false
            || (settings.features?.hooks === undefined && settings.features?.codex_hooks === false)) {
            return "hooksDisabled";
          }
        } catch {
          return "corrupt";
        }
        continue;
      } else if (jsonc || file.endsWith(".jsonc")) {
        const errors = [];
        value = require("jsonc-parser").parse(text, errors, { allowTrailingComma: true });
        if (errors.length) return "corrupt";
      } else {
        value = JSON.parse(text);
      }
      if (!value || typeof value !== "object" || Array.isArray(value)
        || (value.hooks != null && (typeof value.hooks !== "object" || Array.isArray(value.hooks)))) return "corrupt";
      if (value.disableAllHooks === true) return "hooksDisabled";
      // Atomic writers also need the containing directory writable.
    } catch (error) {
      if (error instanceof SyntaxError) return "corrupt";
      if (["EACCES", "EPERM", "EROFS"].includes(error.code)) return "readOnly";
      if (error.code !== "ENOENT") return "invalidPath";
    }
    if (path.dirname(target) === target) break;
  }
  return null;
}

function integrationPlan(descriptor, paths, options) {
  const { fs, homeDir } = options;
  const { agentId, marker } = descriptor;
  let writeTargets = [paths.configPath];
  let extraTargets = [];
  const isDirectory = (dir) => {
    try { return fs.statSync(dir).isDirectory(); } catch { return false; }
  };
  if (agentId === "kiro-cli") {
    writeTargets = [path.join(paths.configPath, "clawd.json")];
    // The existing installer appends hooks to eligible profiles in this directory.
    try {
      extraTargets = fs.readdirSync(paths.configPath)
        .filter((name) => name.endsWith(".json") && !name.includes(".example") && !["clawd.json", "kiro_default.json"].includes(name))
        .map((name) => path.join(paths.configPath, name));
    } catch {}
  } else if (agentId === "kimi-cli" || agentId === "reasonix") {
    const existing = paths.configTargets.filter((target) => isDirectory(target.parentDir));
    writeTargets = existing.length ? existing.map((target) => target.configPath) : [paths.configPath];
  } else if (agentId === "workbuddy") {
    writeTargets = [require("../hooks/workbuddy-install").resolveWorkBuddySettingsPath({ homeDir, fs })];
  } else if (agentId === "mimocode") {
    writeTargets = require("../agents/opencode-family").getFamilyConfig(agentId).configCandidates
      .map((name) => path.join(paths.parentDir, name));
  } else if (agentId === "codex" && options.operation !== "uninstall") {
    writeTargets.push(path.join(paths.parentDir, "config.toml"));
  } else if (agentId === "pi" || agentId === "hermes") {
    writeTargets = (agentId === "pi"
      ? [descriptor.marker, descriptor.coreFile, descriptor.markerFile]
      : descriptor.managedFiles).map((file) => path.join(paths.configPath, file));
  }
  if (agentId === "antigravity-cli") {
    extraTargets.push(path.join(homeDir, ".gemini", "antigravity-cli", path.basename(antigravity.DEFAULT_STATUSLINE_SETTINGS_PATH)));
  } else if (agentId === "hermes") {
    extraTargets.push(paths.configFilePath);
  }
  const checkedTargets = agentId === "kiro-cli" ? [...writeTargets, ...extraTargets] : writeTargets;
  // MiMo merges all of its candidate files using JSONC, including .json files.
  const issue = checkedTargets.map((file) => preflightFile(file, options, { jsonc: agentId === "mimocode" })).find(Boolean);
  let museIssue = null;
  if (agentId === "muse-code") {
    if (options.platform !== "darwin" || process.arch !== "arm64") museIssue = "musePlatform";
    else {
      try {
        const config = JSON.parse(fs.readFileSync(paths.configPath, "utf8").replace(/^\uFEFF/, ""));
        if (config.schema_version !== 1) museIssue = "corrupt";
      } catch {}
    }
  }
  let permissionConflict = false;
  if (agentId === "copilot-cli") {
    permissionConflict = copilot.hasUserPermissionHookInOtherFiles(path.dirname(paths.configPath), paths.configPath, { fs })
      || copilot.hasUserPermissionHookInSettingsJson(paths.settingsPath, { fs });
    try {
      const config = JSON.parse(fs.readFileSync(paths.configPath, "utf8").replace(/^\uFEFF/, ""));
      permissionConflict ||= !copilot.isCopilotPermissionRegistrable(config.hooks?.permissionRequest || []);
    } catch {}
  }
  return {
    connectionPaths: [...new Set([...writeTargets, ...extraTargets])],
    managedEntry: descriptor.commandMarker || marker,
    configurationIssue: issue || museIssue || null,
    permissionConflict,
  };
}

module.exports = { findExecutables, integrationPlan };
