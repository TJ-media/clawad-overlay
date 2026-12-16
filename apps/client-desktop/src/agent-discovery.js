"use strict";

(function (root) {
  // Version evidence is scoped to the macOS integration smoke in CLAW-292.
  // "observed" covers lifecycle delivery with a local model or partial run.
  const profiles = {
    "claude-code":     ["2.1.346", "observed", ["claude"], null, "claude"],
    codex:            ["0.177.4", "observed", ["codex"], null, "codex"],
    "copilot-cli":    ["1.0.125", "observed", ["copilot"], null, "copilot"],
    "gemini-cli":     ["0.73.0", "observed", ["gemini"], null, "gemini"],
    "antigravity-cli":["1.5.30", "observed", ["agy"], null, "antigravity"],
    "cursor-agent":   ["2026.12.10-bbb5732", "unverified", ["cursor-agent"]],
    codebuddy:        ["2.191.1", "partial", ["codebuddy"], null, "codebuddy"],
    workbuddy:        ["5.7.7", "unverified", ["workbuddy"], ["WorkBuddy AI", "WorkBuddy"]],
    "kiro-cli":       ["3.10.2", "unverified", ["kiro-cli"], null, "kiro"],
    "kimi-cli":       ["2.9.1 / 1.52.0", "partial", ["kimi", "kimi-cli", "kimi-code"], null, "kimi"],
    "qwen-code":      ["0.30.0", "observed", ["qwen"]],
    codewhale:        ["0.10.5", "unverified", ["codewhale"], null, "codewhale"],
    opencode:         ["2.5.1 / 1.19.6", "unverified", ["opencode"], null, "opencode"],
    mimocode:         ["0.1.18", "observed", ["mimo", "mimocode"]],
    pi:               ["1.10.0", "observed", ["pi"], null, "pi"],
    openclaw:         ["2026.12.10", "unverified", ["openclaw"]],
    hermes:           ["1.0.3", "unverified", ["hermes"]],
    qoder:            ["1.1.111", "unverified", ["qodercli", "qoder-cli"]],
    reasonix:         ["2.61.0", "unverified", ["reasonix"]],
    qoderwork:        ["0.9.18", "unverified", ["qoderwork"], ["QoderWork"]],
    "muse-code":      ["1.4.28", "observed", ["muse"], null, "muse"],
  };

  function isCandidate(entry) {
    return !!(entry && entry.detectedInstalled && ["high", "medium"].includes(entry.confidence));
  }

  function classifyAgent({ connected, detection }) {
    if (connected) return "connected";
    return isCandidate(detection) ? "recommended" : "unavailable";
  }

  function shouldSuggestCleanup(entry) {
    return entry?.detectedInstalled === false && entry.discoveryReason !== "trace";
  }

  function matchesAgentName(name, id, query) {
    return `${name || ""} ${id || ""}`.toLowerCase().includes(String(query || "").trim().toLowerCase());
  }

  function connectionStatus({ installed, enabled, lastStateAt }) {
    if (!installed) return "discoveryUnregistered";
    if (!enabled) return "discoveryDisabled";
    return Number.isFinite(lastStateAt) ? "discoveryReceived" : "discoveryWaiting";
  }

  function describeAgent(id, caps, detection, t, prefs = {}) {
    const [version, evidence, , , guide = "default"] = profiles[id] || [];
    if (!version) return null;
    const method = id === "pi" ? "extension" : ["opencode", "mimocode", "hermes", "openclaw"].includes(id)
      ? "plugin" : id === "kiro-cli" ? "profile" : id === "codex" ? "codex"
        : caps.httpHook && ["claude-code", "codebuddy"].includes(id) ? "mixed" : "hooks";
    const notify = id === "qwen-code" || id === "codewhale" ? "none"
      : ["kimi-cli", "workbuddy", "qoder"].includes(id) ? "passive"
        : caps.notificationHook ? "configured" : "none";
    const approval = detection?.discoveryIssue === "permissionConflict" || detection?.permissionConflict
      ? "conflict"
      : id === "codex" && prefs.permissionMode === "native" ? "native"
        : id === "codebuddy" && prefs.customPermissionUrl ? "external"
          : id !== "kimi-cli" && caps.permissionApproval ? "conditional" : "native";
    const issue = detection?.discoveryIssue;
    const trace = detection?.discoveryReason;
    const hasTechnicalNote = ["claude", "copilot", "gemini", "antigravity", "pi", "kimi",
      "codebuddy", "codewhale", "opencode", "muse"].includes(guide);
    const warnings = [
      ...(trace === "trace" ? [t("discoveryTrace")] : []),
      ...(issue ? [t(`discoveryIssue_${issue}`)] : []),
      ...(detection?.permissionConflict && issue !== "permissionConflict" ? [t("discoveryIssue_permissionConflict")] : []),
      ...(["codewhale", "opencode"].includes(guide) ? [t(`discoveryWarning_${guide}`)] : []),
    ];
    const approvalDetail = t(`discoveryApproval_${approval}`);
    const technical = [
      ...(detection?.connectionPaths?.length ? [t("discoveryFiles").replace("{paths}", detection.connectionPaths.join("\n"))] : []),
      ...(detection?.managedEntry ? [t("discoveryEntry").replace("{entry}", detection.managedEntry)] : []),
      t(`discoveryMethod_${method}`),
      t("discoveryMacEvidence").replace("{version}", version).replace("{evidence}", t(`discoveryEvidence_${evidence}`)),
      t(["hermes", "kiro-cli", "muse-code"].includes(id) ? "discoveryWindowsUnknown" : "discoveryWindows"),
      t(evidence === "unverified" ? "discoveryStateUnverified" : "discoveryStateObserved"),
      t(`discoveryNotifications_${notify}`),
      approvalDetail,
      t(["claude-code", "codex"].includes(id) ? "discoveryAdsConditional" : "discoveryAdsNone"),
      ...(detection?.adPrerequisites ? [t(`discoveryAds_${detection.adPrerequisites}`)] : []),
      ...(detection?.matches?.length > 1 ? detection.matches : []),
      ...(hasTechnicalNote ? [t(`discoveryTechnical_${guide}`)] : []),
      t("discoveryRemoveHelp"),
    ];
    return {
      nextStep: t(`discoveryNext_${["codewhale", "opencode"].includes(guide) ? "default" : guide}`),
      warnings,
      approvalNotice: approval === "native" ? t("discoveryApprovalInTool")
        : approval === "conflict" ? "" : approvalDetail,
      technical,
    };
  }

  function shouldShowNextStep({ installed, enabled, lastStateAt }) {
    return !installed || (enabled && !Number.isFinite(lastStateAt));
  }

  function buildTechnicalDetails(document, t, lines) {
    const details = document.createElement("details");
    details.className = "agent-technical-details";
    const summary = document.createElement("summary");
    summary.textContent = t("discoveryTechnicalDetails");
    details.appendChild(summary);
    const body = document.createElement("div");
    body.className = "agent-technical-body";
    for (const line of lines) {
      const paragraph = document.createElement("p");
      paragraph.textContent = line;
      body.appendChild(paragraph);
    }
    details.appendChild(body);
    return details;
  }

  function operationError(result, t) {
    const message = result?.message || "";
    const issue = result?.issue || (/EACCES|EPERM|EROFS|read.only|permission denied/i.test(message) ? "readOnly"
      : /JSON|TOML|parse|corrupt|invalid config/i.test(message) ? "corrupt"
        : /ENOENT|ENOTDIR|missing|not (?:installed|found)|skipped/i.test(message) || result?.status === "skipped" ? "initialize" : "");
    return [issue && t(`discoveryIssue_${issue}`), message].filter(Boolean).join(" ");
  }

  const api = { profiles, isCandidate, classifyAgent, shouldSuggestCleanup, matchesAgentName, connectionStatus,
    describeAgent, shouldShowNextStep, buildTechnicalDetails, operationError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.ClawadAgentDiscovery = api;
})(typeof window === "undefined" ? null : window);
