"use strict";

const { states: eventMap } = require("../hooks/muse-code-hook");

module.exports = {
  id: "muse-code",
  name: "Muse Code",
  eventSource: "hook",
  // The launcher exits into a versioned executable. Identify the live process
  // in the hook rather than treating every process named "muse" as this agent.
  processNames: { mac: [], win: [], linux: [] },
  startupRecoveryProcessNames: { mac: [], win: [], linux: [] },
  eventMap,
  capabilities: {
    httpHook: false,
    permissionApproval: false,
    notificationHook: false,
    interactiveBubble: false,
    sessionEnd: true,
    subagent: true,
  },
};
