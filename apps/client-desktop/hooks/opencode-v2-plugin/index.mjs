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
    const sessions = new Map();
    async function consume() {
      for await (const item of stream) {
        if (signal.aborted) return;
        const session = item.data?.sessionID;
        if (!session || item.data.parentSessionID) continue;
        let progress = sessions.get(session);
        if (item.type === "session.inbox.enqueued") {
          if (!progress) sessions.set(session, progress = { pending: 0, running: false });
          progress.pending++;
          continue;
        }
        const pair = boundaries.get(item.type);
        if (!pair || !progress) continue;
        const [event, state] = pair;
        if (event === "UserPromptSubmit") {
          if (progress.running || !progress.pending) continue;
          progress.pending--;
          progress.running = true;
        } else {
          if (!progress.running) continue;
          progress.running = false;
          if (!progress.pending) sessions.delete(session);
        }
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
