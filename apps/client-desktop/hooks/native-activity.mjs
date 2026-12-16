"use strict";

// Called exclusively from installed hook/plugin entry points, never from
// /state, animation, or permission routes. Only local lifecycle facts cross
// the file boundary. No data is sent to the network by this module.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
const agents = new Set(["cursor-agent","codebuddy","workbuddy","kiro-cli","kimi-cli","codewhale",
  "opencode","mimocode","pi","openclaw","qoder","qoderwork","reasonix"]);
const stops = new Set(["Stop", "StopFailure", "SessionEnd", "Interrupt", "PermissionRequest", "stop"]);
const digest = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 32);
function read(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

// Check the Mac overlay preferences at both boundaries, including for a
// plugin that remains loaded after the integration was turned off.
function connected(home, agent) {
  if (!home) return false;
  try {
    const prefs = read(path.join(home, "Library/Application Support/Claw-Ad/clawd-prefs.json"));
    const entry = prefs.agents?.[agent];
    return entry?.enabled === true && entry.integrationInstalled === true;
  } catch { return false; }
}

function lockConnection(file) {
  // The CLI uses this lock to revoke consent. Concurrent sub-processes
  // must not drop a stop simply because another session is writing.
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20; i++) {
    try { return fs.openSync(file, "wx", 0o600); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const { pid } = read(file);
        if (Number.isSafeInteger(pid) && pid > 1) process.kill(pid, 0);
      } catch (e) {
        if (e.code === "ESRCH") { try { fs.unlinkSync(file); } catch {} }
      }
      Atomics.wait(wait, 0, 0, 5);
    }
  }
  return null;
}

function revocationFile(dir, scope) {
  return path.join(dir, "activity-revocations", scope + ".json");
}

function isRevoked(dir, scope, startedAt) {
  if (typeof scope !== "string" || !/^[a-f0-9]{32}$/.test(scope)) return true;
  try {
    const { through } = read(revocationFile(dir, scope));
    return !Number.isSafeInteger(through) || startedAt <= through;
  } catch (error) {
    return error.code !== "ENOENT";
  }
}

function recordNative(agent, event, session, pid, options = {}) {
  const { env = process.env, platform = process.platform, arch = process.arch, now = Date.now() } = options;
  const start = event === "UserPromptSubmit" || event === "userPromptSubmit";
  if (platform !== "darwin" || arch !== "arm64" || env.CLAWD_REMOTE || !agents.has(agent) ||
      (!start && !stops.has(event)) || !Number.isSafeInteger(pid) || pid <= 1 ||
      typeof session !== "string" || !session.trim() || session.length > 256 ||
      /(?:^|:)default$|[\x00-\x1f\x7f]/.test(session)) return false;
  const dir = env.CLAWAD_DATA || path.join(os.homedir(), ".clawad");
  return withConnection(dir, agent, now, () => {
    const allowed = connected(env.HOME, agent);
    if (start && !allowed) return false;
    if (start && fs.existsSync(path.join(dir, "paused"))) return false;
    process.kill(pid, 0);
    const scope = digest(agent);
    const file = path.join(dir, "work-state", digest(JSON.stringify([scope,pid,session])) + ".json");
    const state = fs.existsSync(file) ? read(file)
      : {version:1, scope, ownerPid:pid, active:false, intervals:[]};
    if (state.version !== 1 || state.scope !== scope || state.ownerPid !== pid ||
        !Array.isArray(state.intervals) || state.updatedAt > now || (!start && !state.active)) return false;
    let limit;
    try { limit = read(path.join(dir, "overlay-policy.json")).activity?.staleActiveMs; } catch {}
    let revoked = false;
    if (start) {
      if (!Number.isSafeInteger(limit) || limit <= 0) return false;
      // A new submission supersedes an unfinished one. Never bridge the gap.
      // MiMo announces busy on each update throughout one request.
      if (state.active && !isRevoked(dir, scope, state.startedAt)
        && (state.startedAt === now || agent === "mimocode")) return false;
      if (isRevoked(dir, scope, now)) return false;
      state.startedAt = now;
    } else {
      if (!state.pendingEnd || !Number.isSafeInteger(state.startedAt) || state.startedAt > now) return false;
      revoked = isRevoked(dir, scope, state.startedAt);
      if (allowed && !revoked && Number.isSafeInteger(limit) && now - state.startedAt <= limit) {
        state.intervals.push({startedAt:state.startedAt, endedAt:now});
        state.intervals = state.intervals.slice(-32);
      }
      delete state.startedAt;
    }
    state.native = true;
    state.active = state.pendingEnd = start;
    state.updatedAt = now;
    fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
    writeState(file, state);
    return !revoked;
  });
}

function writeState(file, state) {
  const temp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(state), {flag:"wx", mode:0o600});
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
}

// Discard only pending work. A later re-enable cannot bridge a disabled
// period, even if the plugin stayed loaded and no event fired during it.
function discardNative(dir, agent, now = Date.now()) {
  if (!agents.has(agent) && agent !== "hermes") return false;
  const file = revocationFile(dir, digest(agent));
  // Publish the cutoff without waiting on the activity writer. Readers and
  // both native writers reject old pending spans even if an event is in flight.
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  let previous = 0;
  try { previous = read(file).through || 0; } catch {}
  writeState(file, {through:Math.max(previous, now)});
  return true;
}

function withConnection(dir, agent, now, operation) {
  const config = path.join(dir, "activity-agents", agent + ".json");
  const lock = config + ".lock";
  let acquired = false;
  try {
    if (!fs.existsSync(config)) return false;
    // Serialize with CLI enable/disable/remove. Never overwrite a busy lock.
    const fd = lockConnection(lock);
    if (fd === null) return false;
    acquired = true;
    try { fs.writeFileSync(fd, JSON.stringify({pid:process.pid, startedAt:new Date(now).toISOString()})); }
    finally { fs.closeSync(fd); }
    const link = read(config);
    if (link.version !== 1 || link.mode !== "native" || link.enabled !== true || link.verifiedForAds !== true) return false;
    return operation();
  } catch { return false; }
  finally {
    if (acquired) try { fs.unlinkSync(lock); } catch {}
  }
}

function commandActivity(body, input) {
  if (!body || !input || input.parent_session_id || input.parentSessionId || input.agent_id ||
      input.is_subagent || body.headless || input.parent_business_info?.name) return;
  const session = body.agent_id === "kiro-cli" ? "cli" :
    body.agent_id === "cursor-agent" ? input.conversation_id || input.session_id : input.session_id || input.sessionId;
  recordNative(body.agent_id, body.event, session, body.agent_pid || process.ppid);
}
export { recordNative, commandActivity, discardNative, isRevoked };
