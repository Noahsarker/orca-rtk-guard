import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";

const bundle = await build({
  stdin: {
    contents:
      'export * from "./src/interception"; export {buildPlan} from "./src/repair"; export {detectAll} from "./src/detect";',
    resolveDir: process.cwd(),
  },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
  mainFields: ["module", "main"],
  plugins: [
    {
      name: "offline",
      setup(build) {
        build.onResolve({ filter: /^node:net$/ }, () => ({
          path: "net",
          namespace: "offline",
        }));
        build.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
          contents: `
     export function connect(){
       return {destroy(){},setTimeout(){},once(type,fn){if(type==="error")queueMicrotask(fn)}}
     }`,
        }));
      },
    },
  ],
});
const { checkHooks, checkPlugins, interception, buildPlan, detectAll } =
  await import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
let env, claude, codex, config, oc, plugins;
beforeEach(() => {
  const home = mkdtempSync(join(tmpdir(), "tokenpilot-test-"));
  env = {
    home,
    pathDirs: [],
    claudeDir: join(home, ".claude"),
    codexDir: join(home, ".codex"),
    opencodeDir: join(home, ".config/opencode"),
    rtkSupportDir: join(home, "support"),
    ccSwitchDir: join(home, "cc"),
  };
  plugins = join(env.opencodeDir, "plugins");
  for (const d of [env.claudeDir, env.codexDir, plugins])
    mkdirSync(d, { recursive: true });
  claude = join(env.claudeDir, "settings.json");
  codex = join(env.codexDir, "hooks.json");
  config = join(env.codexDir, "config.toml");
  oc = join(env.opencodeDir, "opencode.json");
});
afterEach(() => rmSync(env.home, { recursive: true, force: true }));
const put = (p, d) => writeFileSync(p, JSON.stringify(d));
const group = (command, opts = {}) => ({
  matcher: "Bash",
  hooks: [{ command, type: "command", ...opts }],
});
const hooks = (pre, post = []) => ({
  hooks: { PreToolUse: pre, PostToolUse: post },
});
const state = (id) =>
  interception(
    id,
    id === "opencode" ? checkPlugins(env) : checkHooks(env, id),
    0,
  );
const plan = (id, extra = {}, backups = {}) =>
  buildPlan(
    { id, mode: "apply", target: "hook", ...extra },
    { env, rtkPath: "/mock/rtk", backups, proxyPort: 8080 },
  );
test("expected split, same backend pre/post and unrelated entries", async () => {
  put(claude, {
    ...hooks(
      [
        group('"/my path/rtk" hook claude'),
        group("echo ecotokens hook"),
        group("ecotokens session-start"),
        group("ecotokens hook", { enabled: false }),
        { ...group("ecotokens hook"), disabled: true },
      ],
      [group("rtk hook claude")],
    ),
    mcpServers: { ecotokens: { command: "ecotokens" } },
  });
  put(codex, hooks([group("rtk hook codex")]));
  mkdirSync(join(env.codexDir, "plugins/ecotokens"), { recursive: true });
  writeFileSync(config, '[mcp_servers.ecotokens]\ncommand="ecotokens"');
  put(oc, {
    plugins: [
      ["rtk", { enabled: false }],
      { name: "rtk", disabled: true },
      "other-rtk-tools",
    ],
    mcp: { rtk: {} },
  });
  writeFileSync(join(plugins, "ecotokens.ts"), "export default {}");
  writeFileSync(join(plugins, "rtk.ts.bak"), "old");
  const result = await detectAll(env, {});
  for (const a of result.agents)
    assert.equal(a.segments[0].state, "configured", a.id);
  assert.equal(checkHooks(env, "claude").entries.length, 2);
});
test("per-agent conflicts surface both sources and suppress only Hook apply", async () => {
  put(
    claude,
    hooks([group("rtk hook claude")], [group("/bin/ecotokens hook-post")]),
  );
  put(
    codex,
    hooks(
      [group("rtk hook codex"), group("ecotokens hook-codex")],
      [group("ecotokens hook-post-codex")],
    ),
  );
  put(oc, { plugin: ["@scope/opencode-rtk@1.2"] });
  writeFileSync(oc + "c", '{"plugins":[["ecotokens",{}]],}');
  const result = await detectAll(env, {});
  for (const a of result.agents) {
    const s = a.segments[0];
    assert.equal(s.state, "failed");
    assert.match(s.title.zh, /重复接管/);
    assert.match(s.evidence.en, /RTK/);
    assert.match(s.evidence.en, /EcoTokens/);
    assert.ok(
      s.next.zh.includes(
        a.id === "opencode" ? "仅保留 EcoTokens" : "仅保留 RTK",
      ),
    );
    assert.ok(
      !a.segments
        .flatMap((s) => s.actions || [])
        .some((a) => a.repair.target === "hook" && a.repair.mode === "apply"),
    );
  }
  for (const id of ["claude", "codex"])
    await assert.rejects(plan(id), { code: "unsafe" });
});
test("disabled Codex state, global flags and disabled plugin entries", () => {
  put(
    codex,
    hooks([group("rtk hook codex")], [group("ecotokens hook-post-codex")]),
  );
  writeFileSync(
    config,
    '[hooks.state."' + codex + ':post_tool_use:0:0"]\nenabled=false',
  );
  assert.equal(state("codex").state, "configured");
  writeFileSync(config, "[features]\nhooks=false");
  assert.equal(state("codex").state, "missing");
  put(claude, {
    disableAllHooks: true,
    ...hooks([group("rtk hook claude"), group("ecotokens hook")]),
  });
  assert.equal(state("claude").state, "missing");
  put(oc, { plugins: ["ecotokens", ["rtk", false]] });
  assert.equal(state("opencode").state, "configured");
  writeFileSync(join(plugins, "rtk.ts"), "export default {}");
  assert.equal(state("opencode").state, "failed");
});
test("unreadable and malformed inputs show unknown and block repair", async () => {
  writeFileSync(claude, "{");
  writeFileSync(config, "[bad");
  put(oc, { plugins: 42 });
  for (const id of ["claude", "codex", "opencode"])
    assert.equal(state(id).state, "unknown");
  put(claude, { hooks: { PostToolUse: [{ hooks: null }] } });
  await assert.rejects(plan("claude"), { code: "unsafe" });
  put(oc, { plugins: ["ecotokens"] });
  symlinkSync(oc, join(plugins, "rtk.ts"));
  assert.equal(state("opencode").state, "unknown");
});
test("EcoTokens alone blocks RTK, recheck config on confirmation and preserve unrelated entries", async () => {
  put(claude, hooks([group("ecotokens hook")]));
  await assert.rejects(plan("claude"), { code: "unsafe" });
  put(codex, hooks([], [group("ecotokens hook-post-codex")]));
  writeFileSync(
    config,
    '[hooks.state."' + codex + ':post_tool_use:0:0"]\nenabled=false',
  );
  const preview = await plan("codex");
  const before = readFileSync(codex, "utf8");
  writeFileSync(config, "");
  await assert.rejects(preview.commit(), { code: "unsafe" });
  assert.equal(readFileSync(codex, "utf8"), before);
  put(claude, hooks([group("echo rtk hook claude")]));
  const { record } = await (await plan("claude")).commit();
  assert.equal(JSON.parse(readFileSync(claude)).hooks.PreToolUse.length, 2);
  await (
    await plan("claude", { mode: "restore" }, { [record.key]: record })
  ).commit();
  assert.equal(checkHooks(env, "claude").entries.length, 0);
});

test("RTK Manager forwards to RTK and remains outside repair ownership", async () => {
  const adapter =
    "/usr/bin/perl '/mock/RTK Manager/observe-123abc.pl' /mock/bin/rtk claude " +
    "a".repeat(32);
  put(claude, hooks([group(adapter), group("rtk hook claude")]));
  const a = (await detectAll(env, {})).agents[0];
  assert.equal(a.segments[0].state, "configured");
  const pre = a.segments.find((s) => s.key === "preHook");
  assert.match(pre.next.zh, /RTK Manager/);
  assert.ok(!pre.actions.some((a) => a.repair.mode === "apply"));
  await assert.rejects(plan("claude"), { code: "unsafe" });
  put(claude, hooks([group(adapter), group("ecotokens hook")]));
  assert.equal(state("claude").state, "failed");
});
test("restore cannot reinstate a mixed backend section", async () => {
  put(claude, hooks([], [group("rtk hook claude")]));
  const { record } = await (await plan("claude")).commit();
  const mixed = {
    ...record,
    hadSection: true,
    beforeSection: [group("ecotokens hook")],
  };
  await assert.rejects(
    plan("claude", { mode: "restore" }, { [record.key]: mixed }),
    { code: "unsafe" },
  );
  assert.equal(state("claude").state, "configured");
});

// Mock `opencode` CLI: answers --version, `plugin list` (given table) and
// `auth list`. Placed at the extra path detect.ts probes for the binary.
function writeOpencodeBin(home, table) {
  const bin = join(home, ".opencode", "bin");
  mkdirSync(bin, { recursive: true });
  const script = join(bin, "opencode");
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then echo "opencode v2.7.0"; exit 0; fi',
      'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then',
      `cat <<'ENDOFLIST'`,
      table,
      "ENDOFLIST",
      "exit 0",
      "fi",
      'if [ "$1" = "auth" ]; then echo "WorkBuddy stored"; exit 0; fi',
      "exit 0",
    ].join("\n"),
  );
  chmodSync(script, 0o755);
}

async function ocAgent() {
  const r = await detectAll(env, {});
  return r.agents.find((a) => a.id === "opencode");
}

test("OpenCode pluginLoad segment fails when plugin list shows ID '-'", async () => {
  put(oc, { plugins: ["ecotokens"] });
  writeFileSync(join(plugins, "ecotokens.ts"), "export default {}");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      `-                 local    ${join(plugins, "ecotokens.ts")}`,
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.ok(seg, "pluginLoad segment exists");
  assert.equal(seg.state, "failed");
  assert.match(seg.evidence.zh, /ecotokens/);
  assert.ok(seg.next && /升级|install/.test(seg.next.zh + seg.next.en));
});

test("OpenCode pluginLoad segment configured when plugin loads with real ID", async () => {
  put(oc, { plugins: ["ecotokens"] });
  writeFileSync(join(plugins, "ecotokens.ts"), "export default {}");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      `ecotokens        local    ${join(plugins, "ecotokens.ts")}`,
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.ok(seg, "pluginLoad segment exists");
  assert.equal(seg.state, "configured");
  assert.match(seg.evidence.zh, /ecotokens/);
});

test("OpenCode pluginLoad segment unknown when ecotokens row is missing", async () => {
  put(oc, { plugins: ["ecotokens"] });
  writeFileSync(join(plugins, "ecotokens.ts"), "export default {}");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      "@magpie-community/opencode-workbuddy-auth  0.2.92   npm",
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.ok(seg, "pluginLoad segment exists");
  assert.equal(seg.state, "unknown");
});

test("OpenCode detects V2 shim plugin file and labels interception evidence", () => {
  writeFileSync(
    join(plugins, "ecotokens-plugin.ts"),
    "// ecotokens-v2-shim\nimport { EcotokensPlugin } from '../ecotokens/v1/ecotokens.ts'\nexport default {}\n",
  );
  const check = checkPlugins(env);
  const entry = check.entries.find((e) => e.backend === "EcoTokens");
  assert.ok(entry, "EcoTokens entry exists");
  assert.equal(entry.shim, true);
  assert.match(entry.source, /ecotokens-plugin\.ts$/);
  const seg = state("opencode");
  assert.equal(seg.state, "configured");
  assert.match(seg.evidence.zh, /EcoTokens \(V2 shim\)/);
});

test("OpenCode pluginLoad prefers loaded shim row over stale failed V1 row", async () => {
  put(oc, { plugins: [] });
  writeFileSync(join(plugins, "ecotokens-plugin.ts"), "// ecotokens-v2-shim\nexport default {}\n");
  writeFileSync(join(plugins, "ecotokens.ts"), "export const EcotokensPlugin = () => ({})");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      `-                 local    ${join(plugins, "ecotokens.ts")}`,
      `ecotokens         local    ${join(plugins, "ecotokens-plugin.ts")}`,
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.equal(seg.state, "configured");
  assert.match(seg.evidence.zh, /V2 shim/);
  assert.match(seg.evidence.zh, /旧 V1 插件行/);
  assert.match(seg.next.zh, /ecotokens-shim\.mjs sync/);
});

test("OpenCode pluginLoad failed row points at shim install/sync", async () => {
  put(oc, { plugins: [] });
  writeFileSync(join(plugins, "ecotokens.ts"), "export const EcotokensPlugin = () => ({})");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      `-                 local    ${join(plugins, "ecotokens.ts")}`,
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.equal(seg.state, "failed");
  assert.match(seg.next.zh, /ecotokens-shim\.mjs install\/sync/);
});

test("OpenCode pluginLoad does not label an official loaded plugin as shim", async () => {
  put(oc, { plugins: ["ecotokens"] });
  writeFileSync(join(plugins, "ecotokens.ts"), "export default { id: 'ecotokens', setup() {} }\n");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      `ecotokens        local    ${join(plugins, "ecotokens.ts")}`,
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.equal(seg.state, "configured");
  assert.doesNotMatch(seg.evidence.zh, /V2 shim/);
  assert.equal(seg.next, undefined);
});

test("OpenCode pluginLoad missing row suggests shim install", async () => {
  put(oc, { plugins: [] });
  writeFileSync(join(plugins, "ecotokens-plugin.ts"), "// ecotokens-v2-shim\nexport default {}\n");
  writeOpencodeBin(
    env.home,
    [
      "ID                                         VERSION  SOURCE",
      "@magpie-community/opencode-workbuddy-auth  0.2.92   npm",
    ].join("\n"),
  );
  const agent = await ocAgent();
  const seg = agent.segments.find((s) => s.key === "pluginLoad");
  assert.equal(seg.state, "unknown");
  assert.match(seg.next.zh, /ecotokens-shim\.mjs install/);
});

test("OpenCode pluginLoad segment omitted when opencode CLI is absent", async () => {
  put(oc, { plugins: ["ecotokens"] });
  writeFileSync(join(plugins, "ecotokens.ts"), "export default {}");
  const agent = await ocAgent();
  assert.equal(
    agent.segments.some((s) => s.key === "pluginLoad"),
    false,
  );
});
