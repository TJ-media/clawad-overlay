"use strict";

const assert = require("node:assert");
const { describe, it } = require("node:test");

const { bucketAgentsForTutorial } = require("../src/tutorial-agent-buckets");

const INSTALLABLE = ["claude-code", "codex", "gemini-cli", "kimi-cli"];

function detect(agentId, agentName, detectedInstalled, confidence) {
  return { agentId, agentName, detectedInstalled, confidence };
}

describe("bucketAgentsForTutorial", () => {
  it("buckets active / cleanup / install across the marquee cases", () => {
    const result = bucketAgentsForTutorial({
      installableIds: INSTALLABLE,
      detectionAgents: [
        // integration installed + detected → active
        detect("claude-code", "Claude Code", true, "high"),
        // integration installed (default) + NOT detected → cleanup (stale hook)
        detect("codex", "Codex", false, "low"),
        // not installed + detected high → install
        detect("gemini-cli", "Gemini CLI", true, "high"),
        // not installed + detected low → searchable catalog
        detect("kimi-cli", "Kimi CLI", true, "low"),
      ],
      agentsPref: {
        "claude-code": { integrationInstalled: true },
        codex: { integrationInstalled: true },
        "gemini-cli": { integrationInstalled: false },
        "kimi-cli": { integrationInstalled: false },
      },
    });

    assert.deepStrictEqual(result.active.map((entry) => entry.agentId), ["claude-code"]);
    assert.deepStrictEqual(result.cleanup.map((entry) => entry.agentId), ["codex"]);
    assert.deepStrictEqual(result.install.map((entry) => entry.agentId), ["gemini-cli"]);
    assert.deepStrictEqual(result.unavailable.map((entry) => entry.agentId), ["kimi-cli"]);
  });

  it("offers medium-confidence detections for install but never low", () => {
    const result = bucketAgentsForTutorial({
      installableIds: ["gemini-cli", "kimi-cli"],
      detectionAgents: [
        detect("gemini-cli", "Gemini CLI", true, "medium"),
        detect("kimi-cli", "Kimi CLI", true, "low"),
      ],
      agentsPref: {},
    });
    assert.deepStrictEqual(result.install.map((a) => a.agentId), ["gemini-cli"]);
    assert.strictEqual(result.cleanup.length, 0);
    assert.strictEqual(result.active.length, 0);
  });

  it("uses the registry name when the detector has no name", () => {
    const result = bucketAgentsForTutorial({
      installableIds: ["pi"],
      detectionAgents: [detect("pi", undefined, true, "high")],
      agentsPref: {},
    });
    assert.strictEqual(result.install[0].label, "Pi");
  });

  it("keeps a registered connection out of cleanup when there is no detector result", () => {
    const result = bucketAgentsForTutorial({
      installableIds: ["codex"],
      detectionAgents: [],
      agentsPref: { codex: { integrationInstalled: true } },
    });
    assert.strictEqual(result.cleanup.length, 0);
    assert.strictEqual(result.install.length, 0);
    assert.strictEqual(result.active[0].agentId, "codex");
  });

  it("tolerates missing/empty inputs without throwing", () => {
    assert.deepStrictEqual(
      bucketAgentsForTutorial(),
      { install: [], cleanup: [], active: [], unavailable: [] },
    );
    const result = bucketAgentsForTutorial({ installableIds: ["codex"], detectionAgents: null, agentsPref: null });
    assert.deepStrictEqual(result.unavailable.map((entry) => entry.agentId), ["codex"]);
  });
});
