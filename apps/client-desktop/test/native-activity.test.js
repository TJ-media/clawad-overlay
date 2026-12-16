"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const agents = ["cursor-agent","codebuddy","workbuddy","kiro-cli","kimi-cli","codewhale","opencode",
  "mimocode","pi","openclaw","qoder","qoderwork","reasonix"];
function writePrefs(dir, ids) {
  const prefs = path.join(dir, "Library/Application Support/Claw-Ad/clawd-prefs.json");
  fs.mkdirSync(path.dirname(prefs), {recursive:true});
  const agents = Object.fromEntries(ids.map(id => [id, {enabled:true, integrationInstalled:true}]));
  fs.writeFileSync(prefs, JSON.stringify({agents}));
}

test("native lifecycle refuses unsolicited, remote, duplicate, paused and unmatched events", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "native-activity-"));
  t.after(() => fs.rmSync(dir,{recursive:true, force:true}));
  const api = require("../hooks/native-activity.mjs");
  const env = { HOME: dir, CLAWAD_DATA: dir };
  writePrefs(dir, agents);
  fs.mkdirSync(path.join(dir, "activity-agents"));
  fs.writeFileSync(path.join(dir,"overlay-policy.json"), JSON.stringify({activity:{staleActiveMs:10000}}));
  const files = () => fs.existsSync(path.join(dir, "work-state")) ? fs.readdirSync(path.join(dir,"work-state")).filter(n=>n.endsWith(".json")) : [];
  const send = (id, event, time, extra = {}) => api.recordNative(id, event, "sensitive", process.pid, { env, now: time, platform:"darwin", arch:"arm64", ...extra });
  for(const id of [...agents, "custom-fixture"]) {
    send(id,"UserPromptSubmit",100);
    const file=path.join(dir, "activity-agents", id+".json");
    fs.writeFileSync(file, JSON.stringify({ version:1, mode:"native",verifiedForAds:true,enabled:true }));
    send(id,"UserPromptSubmit",110,{env:{...env,CLAWD_REMOTE:"1"}});
    send(id,"UserPromptSubmit",120,{platform:"win32"});
    fs.writeFileSync(path.join(dir,"paused"),"");
    send(id,"UserPromptSubmit",130);
    fs.unlinkSync(path.join(dir,"paused"));
    send(id,"Stop",140);
    send(id,"SubagentStart",150);
  }
  assert.deepEqual(files(),[]);
  for (const id of [...agents,"custom-fixture"]) {
    send(id,"UserPromptSubmit",200);
    send(id,"UserPromptSubmit",200);
    send(id,"StopFailure",7500);
    send(id,"Stop",7600);
  }
  assert.equal(files().length,agents.length);
  for(const name of files()) {
    const bytes=fs.readFileSync(path.join(dir,"work-state",name),"utf8");
    assert.doesNotMatch(bytes,/sensitive/);
    const state=JSON.parse(bytes);
    assert.equal(state.active,false);
    assert.deepEqual(state.intervals,[{startedAt:200,endedAt:7500}]);
  }
});
test("OpenCode v2 resolves a subscribable plugin and preserves third-party plugins", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"open-v2-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const configPath = path.join(dir,"opencode.json");
  const existing = {providers:{}, plugins:[{package:"unrelated",options:{a:1}}]};
  fs.writeFileSync(configPath,JSON.stringify(existing));
  const api = require("../hooks/opencode-install");
  const options={configPath,silent:true};
  api.registerOpencodePlugin(options);
  api.registerOpencodePlugin(options);
  const settings=JSON.parse(fs.readFileSync(configPath));
  assert.equal(settings.plugins.length,2);
  const plugin=(await import(path.join(settings.plugins[1],"index.mjs"))).default;
  assert.equal(typeof plugin.setup,"function");
  let signal;
  const shutdown=plugin.setup({event:{subscribe(options){signal=options.signal;return []}}});
  shutdown();
  assert.equal(signal.aborted,true);
  api.unregisterOpencodePlugin(options);
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath)),existing);
});
test("Hermes model calls close once on errors without leaking session text", {skip:process.platform!=="darwin" || process.arch!=="arm64"}, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"hermes-activity-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,"activity-agents"));
  fs.writeFileSync(path.join(dir,"activity-agents","hermes.json"),JSON.stringify({version:1,mode:"native",verifiedForAds:true,enabled:true}));
  fs.writeFileSync(path.join(dir,"overlay-policy.json"),JSON.stringify({activity:{staleActiveMs:60000}}));
  writePrefs(dir, ["hermes"]);
  const code = [
    'import runpy, sys',
    'record = runpy.run_path(sys.argv[1])["_record_activity"]',
    'for event in ["UserPromptSubmit","StopFailure","SessionEnd"]:',
    '    record(event, "sensitive-session")',
  ].join("\n");
  const run = require("child_process").spawnSync("python3",["-B","-c",code,path.resolve(__dirname,"../hooks/hermes-plugin/__init__.py")],
    {env:{PATH:process.env.PATH,HOME:dir,CLAWAD_DATA:dir},encoding:"utf8"});
  assert.equal(run.status,0,run.stderr);
  const work=path.join(dir,"work-state");
  const bytes=fs.readFileSync(path.join(work,fs.readdirSync(work)[0]),"utf8");
  assert.doesNotMatch(bytes,/sensitive-session/);
  assert.equal(JSON.parse(bytes).intervals.length,1);
});
test("CodeWhale ends work when a turn ends even if the TUI remains open", async () => {
  const {__test} = require("../hooks/codewhale-hook");
  const {payload} = await __test.run("turn_end", {env:{DEEPSEEK_SESSION_ID:"turn-fixture"},
    writeCachedSessionId:()=>{}, postState:(_body,_options,done)=>done(true)});
  assert.equal(payload?.event,"Stop");
});
test("lost policy and dead writer never carry a local session into another exposure",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"native-stale-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {recordNative}=require("../hooks/native-activity.mjs");
  const {isWorkRunning}=require("../src/clawad-ad-runtime");
  const config=path.join(dir,"activity-agents","pi.json");
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config,JSON.stringify({version:1,mode:"native",verifiedForAds:true,enabled:true}));
  fs.writeFileSync(config+".lock",JSON.stringify({pid:2147483647}));
  writePrefs(dir, ["pi"]);
  const send=(event,now)=>recordNative("pi",event,"s",process.pid,{now,env:{HOME:dir,CLAWAD_DATA:dir},platform:"darwin",arch:"arm64"});
  fs.writeFileSync(path.join(dir,"overlay-policy.json"),JSON.stringify({activity:{staleActiveMs:9000}}));
  assert.equal(send("UserPromptSubmit",100),true);
  assert.equal(isWorkRunning(dir,200,9000,()=>false),false);
  fs.writeFileSync(path.join(dir,"overlay-policy.json"),"{");
  send("Stop",500);
  assert.equal(isWorkRunning(dir,600,9000),false);
  const work=path.join(dir,"work-state");
  const state=JSON.parse(fs.readFileSync(path.join(work,fs.readdirSync(work)[0])));
  assert.deepEqual(state.intervals,[]);
});
test("MiMo busy repeats preserve the first start and disabled integrations cannot qualify other displays", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mimo-busy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { recordNative } = require("../hooks/native-activity.mjs");
  const config = path.join(dir, "activity-agents", "mimocode.json");
  const prefs = path.join(dir, "Library/Application Support/Claw-Ad/clawd-prefs.json");
  fs.mkdirSync(path.dirname(prefs), { recursive: true });
  const enable = enabled => fs.writeFileSync(prefs, JSON.stringify({ agents: { mimocode: { enabled, integrationInstalled: true } } }));
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config, JSON.stringify({version:1, mode:"native", enabled:true, verifiedForAds:true}));
  fs.writeFileSync(path.join(dir, "overlay-policy.json"), JSON.stringify({activity:{staleActiveMs:30000}}));
  const send = (event, now) => recordNative("mimocode", event, "s", process.pid,
    {now, env:{HOME:dir, CLAWAD_DATA:dir}, platform:"darwin", arch:"arm64"});
  enable(false);
  assert.equal(send("UserPromptSubmit", 10), false);
  enable(true);
  send("UserPromptSubmit", 100);
  send("UserPromptSubmit", 7000);
  send("Stop", 7100);
  send("UserPromptSubmit", 7200);
  enable(false);
  send("Stop", 15000);
  const work = path.join(dir, "work-state");
  const state = JSON.parse(fs.readFileSync(path.join(work, fs.readdirSync(work)[0])));
  assert.equal(state.active, false);
  assert.deepEqual(state.intervals, [{startedAt:100, endedAt:7100}]);
});
test("OpenClaw only accepts the local CLI invocation for activity", async () => {
  const { isLocalAgent } = await import("../hooks/openclaw-plugin/index.js");
  assert.equal(isLocalAgent(["node", "openclaw", "agent", "--local", "--message", "x"]), true);
  assert.equal(isLocalAgent(["node", "openclaw", "agent", "--message", "--local"]), false);
  assert.equal(isLocalAgent(["node", "openclaw", "gateway", "--local"]), false);
});
test("switching an integration off and back on revokes only its unfinished interval", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "native-revoke-"));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const {recordNative, discardNative} = require("../hooks/native-activity.mjs");
  const ids = ["pi", "kimi-cli"];
  writePrefs(dir, ids);
  fs.mkdirSync(path.join(dir, "activity-agents"));
  fs.writeFileSync(path.join(dir, "overlay-policy.json"), JSON.stringify({activity:{staleActiveMs:60000}}));
  const send = (id, event, now) => recordNative(id, event, "s", process.pid,
    {now, env:{HOME:dir, CLAWAD_DATA:dir}, platform:"darwin", arch:"arm64"});
  for (const id of ids) {
    fs.writeFileSync(path.join(dir,"activity-agents", id+".json"),
      JSON.stringify({version:1, mode:"native", verifiedForAds:true, enabled:true}));
    send(id, "UserPromptSubmit", 100);
    send(id, "Stop", 200);
    send(id, "UserPromptSubmit", 300);
  }
  writePrefs(dir, ["kimi-cli"]);
  discardNative(dir, "pi", 1000);
  writePrefs(dir, ids);
  assert.equal(send("pi", "Stop", 12000), false);
  assert.equal(send("kimi-cli", "Stop", 12000), true);
  const work = path.join(dir, "work-state");
  const counts = fs.readdirSync(work).map(f=>JSON.parse(fs.readFileSync(path.join(work,f))).intervals.length);
  assert.deepEqual(counts.sort(), [1,2]);
});

test("turning off an integration invalidates pending work even while its lock is busy", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "native-revoke-busy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const {recordNative, discardNative} = require("../hooks/native-activity.mjs");
  const {isWorkRunning} = require("../src/clawad-ad-runtime");
  const config = path.join(dir, "activity-agents", "pi.json");
  writePrefs(dir, ["pi"]);
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config, JSON.stringify({version:1, mode:"native", verifiedForAds:true, enabled:true}));
  fs.writeFileSync(path.join(dir, "overlay-policy.json"), JSON.stringify({activity:{staleActiveMs:60000}}));
  const send = (event, now) => recordNative("pi", event, "s", process.pid,
    {now, env:{HOME:dir, CLAWAD_DATA:dir}, platform:"darwin", arch:"arm64"});
  assert.equal(send("UserPromptSubmit", 100), true);
  fs.writeFileSync(config + ".lock", JSON.stringify({pid:process.pid}));
  writePrefs(dir, []);
  discardNative(dir, "pi", 200);
  fs.unlinkSync(config + ".lock");
  writePrefs(dir, ["pi"]);
  assert.equal(isWorkRunning(dir, 300, 60000, () => true), false);
  send("Stop", 400);
  assert.equal(send("UserPromptSubmit", 500), true);
  assert.equal(send("Stop", 600), true);
  const work = path.join(dir, "work-state");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(work, fs.readdirSync(work)[0]))).intervals,
    [{startedAt:500, endedAt:600}]);
});

test("OpenCode v2 records two queued requests in the same session", {
  skip: process.platform !== "darwin" || process.arch !== "arm64",
}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-v2-queue-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({ HOME: dir, CLAWAD_DATA: dir, CLAWD_REMOTE: undefined })) {
    const before = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  writePrefs(dir, ["opencode"]);
  fs.mkdirSync(path.join(dir, "activity-agents"));
  fs.writeFileSync(path.join(dir, "activity-agents", "opencode.json"),
    JSON.stringify({version:1, mode:"native", verifiedForAds:true, enabled:true}));
  fs.writeFileSync(path.join(dir, "overlay-policy.json"), JSON.stringify({activity:{staleActiveMs:60000}}));
  const plugin = (await import("../hooks/opencode-v2-plugin/index.mjs")).default;
  let done;
  const complete = new Promise(resolve => { done = resolve; });
  const stream = async function* () {
    for (const type of ["inbox.enqueued", "execution.started", "inbox.enqueued", "execution.succeeded",
      "execution.started", "execution.failed"]) {
      yield {type:"session." + type, data:{sessionID:"s"}};
    }
    done();
  };
  t.after(plugin.setup({event:{subscribe: stream}}));
  await complete;
  const work = path.join(dir, "work-state");
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, fs.readdirSync(work)[0]))).intervals.length, 2);
});
