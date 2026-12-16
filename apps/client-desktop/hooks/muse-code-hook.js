"use strict";

const crypto = require("node:crypto");
const { postStateToPort, readRuntimeIdentity } = require("./server-config");
const { createPidResolver, getPlatformConfig } = require("./shared-process");

// Muse provides the root and thread IDs as environment values. The payload
// may contain project and conversation content, so consume stdin without
// parsing it. Only send an opaque local alias and fixed lifecycle labels.
const states = Object.freeze({
  SessionStart: "idle", UserPromptSubmit: "thinking", PreLLMCall: "thinking",
  PostLLMCall: "thinking", PreToolUse: "working", PermissionRequest: "notification",
  Notification: "notification", ToolUseStart: "working", PostToolUse: "working",
  PostToolUseFailure: "working", PostToolBatch: "thinking", SubagentStart: "juggling",
  SubagentStop: "idle", Stop: "attention", StopFailure: "idle", SessionEnd: "sleeping",
});
const validId = (value) => /^[a-zA-Z0-9_-]{1,128}$/.test(value || "");

function buildState(event, env, resolvePid) {
  const { MUSE_SESSION_ID: session, MUSE_THREAD_ID: thread } = env;
  if (!Object.hasOwn(states, event) || !validId(session) || !validId(thread)) return null;
  const isSubagentBoundary = event === "SubagentStart" || event === "SubagentStop";
  if ((session !== thread) !== isSubagentBoundary) return null;
  const id = crypto.createHash("sha256").update(JSON.stringify([session, thread])).digest("hex").slice(0, 32);
  const { stablePid, agentPid } = resolvePid();
  return { agent_id: "muse-code", event, state: states[event], session_id: `muse-code:${id}`,
    source_pid: stablePid || undefined, agent_pid: agentPid || undefined };
}

function main() {
  process.stdin.once("end", () => {
    try {
      const runtime = readRuntimeIdentity();
      if (!runtime.ok) return;
      process.kill(runtime.ownerPid, 0);
      const resolve = createPidResolver({
        agentNames: { mac: new Set(["muse-bin-1.4.28-R10562.1"]) },
        platformConfig: getPlatformConfig(),
      });
      const body = buildState(process.argv[3], process.env, resolve);
      if (!body) return;
      postStateToPort(runtime.port, JSON.stringify(body), 150, () => {}, { remote: false });
    } catch {}
  });
  process.stdin.resume();
  // Empty stdout and successful exit carry no decision on any event.
}

if (require.main === module) main();
module.exports = { states, buildState };
