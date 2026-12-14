"use strict";

const { classifyAgent, shouldSuggestCleanup } = require("./agent-discovery");
const { getAgent } = require("../agents/registry");

function bucketAgentsForTutorial({ detectionAgents, agentsPref, installableIds, lastLocalAgentStateAt } = {}) {
  const byId = new Map();
  for (const entry of detectionAgents || []) {
    if (entry && typeof entry.agentId === "string") byId.set(entry.agentId, entry);
  }
  const prefs = agentsPref && typeof agentsPref === "object" ? agentsPref : {};
  const buckets = { install: [], cleanup: [], active: [], unavailable: [] };
  for (const agentId of installableIds || []) {
    const entry = byId.get(agentId);
    const agent = getAgent(agentId);
    const pref = prefs[agentId] || {};
    const installed = pref.integrationInstalled === true;
    const item = {
      agentId,
      label: agent?.name || entry?.agentName || agentId,
      detection: entry || null,
      capabilities: agent?.capabilities || {},
      installed,
      enabled: pref.enabled !== false,
      permissionMode: pref.permissionMode,
      customPermissionUrl: pref.customPermissionUrl,
      lastStateAt: lastLocalAgentStateAt?.get(agentId) ?? null,
    };
    const category = classifyAgent({ connected: installed, detection: entry });
    if (category === "connected") {
      buckets[shouldSuggestCleanup(entry) ? "cleanup" : "active"].push(item);
    } else {
      buckets[category === "recommended" ? "install" : "unavailable"].push(item);
    }
  }
  return buckets;
}

module.exports = { bucketAgentsForTutorial };
