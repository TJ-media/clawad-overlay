import { recordNative } from "../native-activity.mjs";
import { createRequire } from "node:module";

const boundaries = new Map([
  ["session.execution.started", ["UserPromptSubmit", "thinking"]],
  ["session.execution.succeeded", ["Stop", "attention"]],
  ["session.execution.failed", ["StopFailure", "error"]],
  ["session.execution.cancelled", ["Interrupt", "idle"]],
]);

export default {
  id: "clawad-opencode",
  setup(ctx) {
    const controller = new AbortController();
    const { signal } = controller;
    const stream = ctx.event.subscribe({ signal });
    const submitted = new Set();
    async function consume() {
      for await (const item of stream) {
        if (signal.aborted) return;
        const session = item.data?.sessionID;
        if (!session || item.data.parentSessionID) continue;
        if (item.type === "session.inbox.enqueued") {
          submitted.add(session);
          continue;
        }
        const pair = boundaries.get(item.type);
        if (!pair || !submitted.has(session)) continue;
        const [event, state] = pair;
        if (event !== "UserPromptSubmit") submitted.delete(session);
        recordNative("opencode", event, session, process.pid);
        try {
          const { postStateToRunningServer } = createRequire(import.meta.url)("../server-config.js");
          postStateToRunningServer(JSON.stringify({agent_id:"opencode", event, state,
            session_id:"opencode:" + session, agent_pid:process.pid}), {timeoutMs:100}, () => {});
        } catch { /* A missing overlay must not affect the CLI. */ }
      }
    }
    consume().catch(() => {});
    return () => controller.abort();
  },
};
