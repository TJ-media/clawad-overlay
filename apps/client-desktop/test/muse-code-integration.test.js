"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { buildState } = require("../hooks/muse-code-hook");
const { EVENTS, resolveMuseCodeExecutable, registerMuseHooks, resolveMuseSettingsPath, unregisterMuseHooks } =
  require("../hooks/muse-code-install");

test("Muse Code discovery uses its isolated XDG profile and rejects arbitrary executables named muse", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clawd-muse-test-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const exe = path.join(root, "muse");
  fs.writeFileSync(exe, "#!/bin/sh\necho 'Muse Code 1.4.28'\n", { mode: 0o700 });
  assert.equal(resolveMuseCodeExecutable(exe, "darwin"), null);
  assert.equal(resolveMuseSettingsPath({ homeDir: root, env: { XDG_CONFIG_HOME: path.join(root, "profile") } }),
    path.join(root, "profile/muse/settings.json"));
  assert.equal(resolveMuseSettingsPath({ homeDir: root, env: {} }), path.join(root, ".config/muse/settings.json"));
});

test("Muse hooks are idempotent and preserve user hooks, settings and independent activity hooks",
  { skip: process.platform !== "darwin" || process.arch !== "arm64" }, (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "clawd-muse-test-"));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const settingsPath = path.join(root, "settings.json");
    const existing = { schema_version: 1, managed_hooks_path: "other.json", hooks: {
      state: { "some-hook": false },
      Stop: [{ matcher: "*", hooks: [
        { type: "command", command: "/usr/bin/true" },
        { type: "command", command: "exec '/node' '/cli/agent-activity-hook.js' 'muse-code' 'Stop' '/data'" },
      ] }],
    } };
    fs.writeFileSync(settingsPath, "\uFEFF" + JSON.stringify(existing), { mode: 0o600 });
    assert.equal(registerMuseHooks({ settingsPath }).added, EVENTS.length);
    const saved = fs.readFileSync(settingsPath, "utf8");
    const entries = JSON.parse(saved).hooks;
    for (const event of EVENTS) {
      assert.equal(entries[event].filter((group) => group.hooks.some((hook) => hook.command.includes("clawad-muse-state"))).length, 1);
    }
    assert.equal(registerMuseHooks({ settingsPath }).skipped, EVENTS.length);
    assert.equal(fs.readFileSync(settingsPath, "utf8"), saved);
    fs.writeFileSync(`${settingsPath}.clawad-muse.lock`, "");
    assert.throws(() => unregisterMuseHooks({ settingsPath }), { code: "EEXIST" });
    assert.equal(fs.readFileSync(settingsPath, "utf8"), saved);
    fs.unlinkSync(`${settingsPath}.clawad-muse.lock`);
    assert.equal(unregisterMuseHooks({ settingsPath }).removed, EVENTS.length);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, "utf8")), existing);
  });

test("Muse sends opaque state aliases, observes approval without decisions and keeps child state separate", () => {
  const root = { MUSE_SESSION_ID: "qa-root-id", MUSE_THREAD_ID: "qa-root-id" };
  const child = { ...root, MUSE_THREAD_ID: "qa-child-id" };
  const processInfo = () => ({ stablePid: 2, agentPid: 3, cwd: "/secret" });
  const prompt = buildState("UserPromptSubmit", root, processInfo);
  assert.equal(prompt.state, "thinking");
  assert.deepEqual(Object.keys(prompt).sort(), ["agent_id", "agent_pid", "event", "session_id", "source_pid", "state"]);
  assert.match(prompt.session_id, /^muse-code:[a-f0-9]{32}$/);
  assert.equal(buildState("PermissionRequest", root, processInfo).state, "notification");
  assert.equal(buildState("StopFailure", root, processInfo).state, "idle");
  assert.equal(buildState("SessionEnd", root, processInfo).state, "sleeping");
  assert.equal(buildState("Stop", child, processInfo), null);
  assert.equal(buildState("PreLLMCall", child, processInfo), null);
  const started = buildState("SubagentStart", child, processInfo);
  assert.equal(started.state, "juggling");
  assert.notEqual(started.session_id, prompt.session_id);
  assert.equal(buildState("SubagentStop", child, processInfo).session_id, started.session_id);
  assert.equal(buildState("SessionStart", {}, processInfo), null);
});
