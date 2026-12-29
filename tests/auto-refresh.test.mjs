import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const workerBundle = await build({
  entryPoints: ["src/worker.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  mainFields: ["module", "main"],
  logLevel: "silent",
  plugins: [
    {
      name: "virtual-orca-test-runtime",
      setup(b) {
        b.onResolve({ filter: /^\.\/(detect|env|stats|repair)$/ }, (args) => ({
          path: args.path.slice(2),
          namespace: "tp-mock",
        }));
        b.onLoad({ filter: /.*/, namespace: "tp-mock" }, (args) => {
          const sources = {
            env: `
              export function resolveEnv() { return globalThis.__tpTest.env; }
              export function exec(...args) { return globalThis.__tpTest.exec(...args); }
              export function firstLine(s) { return String(s ?? "").split(/\\r?\\n/)[0]; }
            `,
            detect: `
              export async function detectAll(...args) { return globalThis.__tpTest.detectAll(...args); }
              export function rtkState() { return { state: "configured" }; }
            `,
            stats: `
              export const RTK_RANGES = [{ value: "all", label: { zh: "累计", en: "All" } }];
              export const ECO_RANGES = [{ value: "all", label: { zh: "累计", en: "All" } }];
              export function rtkStats(...args) { return globalThis.__tpTest.rtkStats(...args); }
              export function ecoStats(...args) { return globalThis.__tpTest.ecoStats(...args); }
              export function rtkCounter(...args) { return globalThis.__tpTest.rtkCounter(...args); }
              export function ecoCounter(...args) { return globalThis.__tpTest.ecoCounter(...args); }
              export function resetStats(...args) { return globalThis.__tpTest.resetStats(...args); }
            `,
            repair: `
              export class PlanError extends Error {
                constructor(code, detail) { super(code); this.code = code; this.detail = detail; }
              }
              export async function buildPlan() { throw new PlanError("unsupported"); }
            `,
          };
          return { contents: sources[args.path], loader: "js" };
        });
      },
    },
  ],
});
const worker = await import(
  "data:text/javascript;base64," + Buffer.from(workerBundle.outputFiles[0].text).toString("base64")
);

const AUTO_MS = 30000;
const BASE = 1_800_000_000_000;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush() {
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await new Promise((r) => setImmediate(r));
  }
}

const CLOCK_REAL = Symbol.for("tokenpilot.test.real-clock");

function installClock() {
  if (!globalThis[CLOCK_REAL]) {
    globalThis[CLOCK_REAL] = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      now: Date.now,
    };
  }
  const real = globalThis[CLOCK_REAL];
  let now = BASE;
  let seq = 0;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms = 0, ...args) => {
    const id = ++seq;
    timers.set(id, { id, at: now + Math.max(0, Number(ms) || 0), fn, args });
    return id;
  };
  const fakeClearTimeout = (id) => {
    timers.delete(id);
  };
  const fakeNow = () => now;
  globalThis.setTimeout = fakeSetTimeout;
  globalThis.clearTimeout = fakeClearTimeout;
  Date.now = fakeNow;
  return {
    now: () => now,
    timerCount: () => timers.size,
    pending: () => [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id),
    advance: async (ms) => {
      const target = now + ms;
      while (true) {
        const due = [...timers.values()]
          .filter((t) => t.at <= target)
          .sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        timers.delete(due.id);
        now = due.at;
        due.fn(...due.args);
        await flush();
      }
      now = target;
      await flush();
    },
    restore: () => {
      if (globalThis.setTimeout === fakeSetTimeout) globalThis.setTimeout = real.setTimeout;
      if (globalThis.clearTimeout === fakeClearTimeout) globalThis.clearTimeout = real.clearTimeout;
      if (Date.now === fakeNow) Date.now = real.now;
    },
  };
}

function makeDetection(fingerprints = {}) {
  const now = Date.now();
  const report = (id, name) => ({
    id,
    name,
    state: "configured",
    version: "1.0.0",
    bin: "/mock/" + id,
    configPath: "/mock/" + id + ".json",
    statusLine: { zh: "已配置", en: "Configured" },
    segments: [],
    checkedAt: now,
  });
  return {
    env: {},
    tools: {
      rtk: { name: "rtk", path: "/mock/rtk", version: "1.0.0", semver: [1, 0, 0] },
      ecotokens: { name: "ecotokens", path: "/mock/ecotokens", version: "1.0.0", semver: [1, 0, 0] },
    },
    net: {
      proxyPort: 8080,
      proxyTcp: true,
      proxyHealthy: true,
      proxyHealthStatus: 200,
      proxyHealthVersion: "1.0.0",
      adminRead: true,
      adminUpstream: "",
      ccPort: 15721,
      ccTcp: true,
    },
    agents: [report("claude", "Claude Code"), report("codex", "Codex"), report("opencode", "OpenCode v2")],
    fingerprints: {
      claude: "fp-claude",
      codex: "fp-codex",
      opencode: "fp-opencode",
      ...fingerprints,
    },
    checkedAt: now,
  };
}

function makeStored(autoByAgent) {
  const blank = () => ({
    auto: {
      phase: "idle",
      pending: false,
      startedAt: 0,
      checkedAt: 0,
      note: { zh: "可选项", en: "Optional" },
    },
  });
  const out = {
    claude: blank(),
    codex: blank(),
    opencode: blank(),
  };
  for (const [id, auto] of Object.entries(autoByAgent ?? {})) {
    out[id] = { auto };
  }
  return out;
}

function pendingAuto(id, startedAt = BASE - 1000) {
  const baseline =
    id === "opencode"
      ? { interceptions: 5, savedTokens: 50, opencode: 5 }
      : { commands: 10, saved: 100 };
  const sessions = {
    claude: ["base-claude"],
    codex: ["base-codex"],
    opencode: ["base-opencode"],
  };
  return {
    phase: "pending",
    pending: true,
    startedAt,
    checkedAt: startedAt,
    fp: id === "claude" ? "fp-claude" : id === "codex" ? "fp-codex" : "fp-opencode",
    baseline,
    baselineSessions: sessions,
    note: { zh: "观察中", en: "Watching" },
  };
}

function statsColumn(id, range) {
  return {
    id,
    title: id === "rtk" ? "RTK" : "ecotokens",
    binary: "/mock/" + id,
    range,
    rangeOptions: [{ value: "all", label: { zh: "累计", en: "All" } }],
    command: id + " gain",
    scope: { zh: "全局", en: "All" },
    state: "ok",
    metrics: [],
    checkedAt: Date.now(),
  };
}

async function boot(t, options = {}) {
  const clock = installClock();
  const events = [];
  const state = {
    events,
    handler: null,
    posts: [],
    logs: [],
    storageMap: new Map(),
    storageSets: [],
    storageGets: [],
    agentListCalls: 0,
    listeners: new Map(),
    agents: [
      { agent: "claude", sessionId: "base-claude", state: "done", stateStartedAt: BASE - 20000 },
      { agent: "codex", sessionId: "base-codex", state: "done", stateStartedAt: BASE - 20000 },
      { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
    ],
  };
  for (const [key, value] of Object.entries(options.storage ?? {})) {
    state.storageMap.set(key, JSON.parse(JSON.stringify(value)));
  }
  const tools = {
    env: { home: "/mock/home" },
    events,
    detectCalls: [],
    rtkCounterCalls: [],
    ecoCounterCalls: [],
    resetCalls: [],
    execCalls: [],
    detection: makeDetection(),
    rtkCounterValue: { ok: true, commands: 10, saved: 100 },
    ecoCounterValue: { ok: true, interceptions: 5, savedTokens: 50, opencodeInterceptions: 5 },
    detectHandler: null,
    rtkCounterHandler: null,
    ecoCounterHandler: null,
    detectAll(env, backups, opts) {
      tools.detectCalls.push({ env, backups, opts: { ...opts }, at: Date.now() });
      events.push("detect:" + (opts?.fresh ? "fresh" : "cached"));
      if (tools.detectHandler) return tools.detectHandler(env, backups, opts);
      return Promise.resolve(tools.detection);
    },
    rtkStats(tool, range) {
      events.push("rtkStats");
      return Promise.resolve(statsColumn("rtk", range));
    },
    ecoStats(tool, range) {
      events.push("ecoStats");
      return Promise.resolve(statsColumn("ecotokens", range));
    },
    rtkCounter(tool) {
      events.push("rtkCounter");
      tools.rtkCounterCalls.push(tool);
      if (tools.rtkCounterHandler) return tools.rtkCounterHandler(tool);
      return Promise.resolve(tools.rtkCounterValue);
    },
    ecoCounter(tool) {
      events.push("ecoCounter");
      tools.ecoCounterCalls.push(tool);
      if (tools.ecoCounterHandler) return tools.ecoCounterHandler(tool);
      return Promise.resolve(tools.ecoCounterValue);
    },
    resetStats(env, id) {
      resetCalls.push(id);
      events.push("resetStats");
      return Promise.resolve({ ok: true, message: { zh: "清空", en: "Cleared" } });
    },
    exec(...args) {
      tools.execCalls.push(args);
      events.push("exec");
      return Promise.resolve({ ok: false, code: null, stdout: "", stderr: "", error: "spawn" });
    },
  };
  globalThis.__tpTest = tools;

  function createOrca() {
    return {
      storage: {
        async get(key) {
          state.storageGets.push(key);
          if (options.getGate) await options.getGate;
          return state.storageMap.has(key) ? JSON.parse(JSON.stringify(state.storageMap.get(key))) : null;
        },
        async set(key, value) {
          const copy = JSON.parse(JSON.stringify(value));
          state.storageSets.push({ key, value: copy });
          state.storageMap.set(key, copy);
        },
      },
      host: {
        async call(name) {
          if (name === "agents.list") {
            events.push("agents.list");
            state.agentListCalls++;
            return { agents: state.agents };
          }
          throw new Error("unexpected host call: " + name);
        },
      },
      events: {
        on(name, fn) {
          state.listeners.set(name, fn);
          return {
            dispose() {
              if (state.listeners.get(name) === fn) state.listeners.delete(name);
            },
          };
        },
      },
      panels: {
        handle(name, handler) {
          state.handler = handler;
          return { dispose() {} };
        },
        post(name, payload) {
          state.posts.push({ name, payload: JSON.parse(JSON.stringify(payload)) });
        },
      },
      log(message) {
        state.logs.push(String(message));
      },
    };
  }

  let orca = createOrca();
  const attach = () => {
    orca = createOrca();
    worker.default(orca);
  };
  attach();
  if (options.awaitReady !== false) await flush();

  t.after(() => {
    try {
      worker.deactivate();
    } catch {}
    clock.restore();
    delete globalThis.__tpTest;
  });

  const request = (input) =>
    state.handler(input, {
      panel: { id: "panel-1", surface: "panel", contributionId: "tokenpilot" },
      signal: new AbortController().signal,
    });

  return {
    clock,
    tools,
    state,
    request,
  };
}

async function startWatch(h, id = "claude") {
  const reply = await h.request({ op: "verify", id, kind: "start" });
  assert.equal(reply.data.verification[id].auto.pending, true, "start should enter pending");
  return reply;
}

function changePosts(h) {
  return h.state.posts.filter((p) => p.name === "change");
}

test("无 pending 时不启动定时器也不轮询", async (t) => {
  const h = await boot(t);
  assert.equal(h.clock.timerCount(), 0);
  const open = await h.request({ op: "open" });
  assert.equal(open.data.verification.claude.auto.pending, false);
  assert.equal(h.clock.timerCount(), 0);
  const detects = h.tools.detectCalls.length;
  const posts = changePosts(h).length;
  await h.clock.advance(90000);
  assert.equal(h.tools.detectCalls.length, detects);
  assert.equal(changePosts(h).length, posts);
  assert.equal(h.clock.timerCount(), 0);
  assert.equal(h.state.storageSets.length, 0);
});

test("恢复 pending 后每 30 秒先 fresh 检测再 autoCheck；暂态继续，成功后通知并停止且自动零写入", async (t) => {
  const h = await boot(t, {
    storage: { "verifications-v1": makeStored({ claude: pendingAuto("claude") }) },
  });
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + AUTO_MS);
  assert.equal(h.tools.detectCalls.length, 0);

  h.state.events.length = 0;
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, 1);
  assert.equal(h.tools.detectCalls[0].opts.fresh, true);
  const ev = h.state.events;
  assert.ok(ev.indexOf("detect:fresh") >= 0);
  assert.ok(ev.indexOf("detect:fresh") < ev.indexOf("agents.list"));
  assert.ok(ev.indexOf("agents.list") < ev.indexOf("rtkCounter"));
  assert.equal(changePosts(h).length, 1);
  let snap = changePosts(h).at(-1).payload;
  assert.equal(snap.verification.claude.auto.pending, true);
  assert.equal(snap.verification.claude.auto.phase, "pending");
  assert.equal(snap.verification.claude.auto.checkedAt, BASE + AUTO_MS);
  assert.equal(h.state.storageSets.length, 0, "auto tick must not write storage");
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + 2 * AUTO_MS);

  h.tools.rtkCounterValue = { ok: true, commands: 15, saved: 150 };
  h.state.agents = [
    { agent: "claude", sessionId: "new-claude", state: "working", stateStartedAt: BASE + 2 * AUTO_MS - 1000 },
    { agent: "codex", sessionId: "base-codex", state: "done", stateStartedAt: BASE - 20000 },
    { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
  ];
  h.state.events.length = 0;
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, 2);
  assert.equal(h.tools.detectCalls[1].opts.fresh, true);
  snap = changePosts(h).at(-1).payload;
  assert.equal(snap.verification.claude.auto.phase, "verified");
  assert.equal(snap.verification.claude.auto.pending, false);
  assert.match(snap.verification.claude.auto.delta, /\+5 cmd.*\+50 tokens/);
  assert.equal(changePosts(h).length, 2);
  assert.equal(h.state.storageSets.length, 0, "auto success must stay in memory only");
  assert.equal(h.tools.execCalls.length, 0, "auto path must not run self/explicit tool actions");
  assert.equal(h.tools.resetCalls.length, 0, "auto path must not reset stats");
  assert.equal(h.state.storageMap.get("verifications-v1").claude.auto.phase, "pending", "saved state remains the last manual start");
  assert.equal(h.clock.timerCount(), 0, "terminal verified stops the timer");

  await h.clock.advance(90000);
  assert.equal(h.tools.detectCalls.length, 2);
  assert.equal(changePosts(h).length, 2);

  const reopened = await h.request({ op: "open" });
  assert.equal(reopened.data.verification.claude.auto.phase, "verified");
  assert.equal(h.state.storageSets.length, 0);
});

test("开始观察后启动 30 秒定时，重复请求不重置计时", async (t) => {
  const h = await boot(t);
  await startWatch(h, "claude");
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + AUTO_MS);
  assert.equal(h.state.storageSets.length, 1);

  await h.clock.advance(10000);
  await startWatch(h, "claude");
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + AUTO_MS, "repeated sync must not reset timer");
  assert.equal(h.state.storageSets.length, 2);

  await h.clock.advance(20000);
  assert.equal(h.tools.detectCalls.filter((c) => c.opts.fresh).length, 3);
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + 2 * AUTO_MS);
  assert.equal(h.state.storageSets.length, 2, "auto check performs no writes");
});

test("多 agent 仅剩 pending 者继续，共用一次 fresh 检测", async (t) => {
  const h = await boot(t);
  await startWatch(h, "claude");
  await startWatch(h, "codex");
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + AUTO_MS);
  assert.equal(h.state.storageSets.length, 2);

  h.tools.rtkCounterValue = { ok: true, commands: 15, saved: 150 };
  h.state.agents = [
    { agent: "claude", sessionId: "new-claude", state: "working", stateStartedAt: BASE + AUTO_MS - 1000 },
    { agent: "codex", sessionId: "base-codex", state: "done", stateStartedAt: BASE - 20000 },
    { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
  ];
  const startsAt = h.tools.rtkCounterCalls.length;
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.filter((c) => c.opts.fresh).length, 3, "one shared fresh detection per round");
  assert.equal(h.tools.rtkCounterCalls.length - startsAt, 2, "both pending agents checked");
  let snap = changePosts(h).at(-1).payload;
  assert.equal(snap.verification.claude.auto.phase, "verified");
  assert.equal(snap.verification.codex.auto.pending, true);
  assert.equal(h.state.storageSets.length, 2);
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + 2 * AUTO_MS);

  h.tools.rtkCounterValue = { ok: true, commands: 20, saved: 200 };
  h.state.agents = [
    { agent: "claude", sessionId: "base-claude", state: "done", stateStartedAt: BASE - 20000 },
    { agent: "codex", sessionId: "new-codex", state: "working", stateStartedAt: BASE + 2 * AUTO_MS - 1000 },
    { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
  ];
  const rtkBefore = h.tools.rtkCounterCalls.length;
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.filter((c) => c.opts.fresh).length, 4);
  assert.equal(h.tools.rtkCounterCalls.length - rtkBefore, 1, "only remaining pending agent checked");
  snap = changePosts(h).at(-1).payload;
  assert.equal(snap.verification.claude.auto.phase, "verified");
  assert.equal(snap.verification.codex.auto.phase, "verified");
  assert.equal(h.clock.timerCount(), 0);
  assert.equal(h.state.storageSets.length, 2);
  await h.clock.advance(90000);
  assert.equal(h.tools.detectCalls.filter((c) => c.opts.fresh).length, 4);
});

test("终态失败停止，取消立即停止，手动复检仍可用并停止计时", async (t) => {
  const h = await boot(t, {
    storage: { "verifications-v1": makeStored({ claude: pendingAuto("claude") }) },
  });
  h.tools.detection = makeDetection({ claude: "fp-changed" });
  await h.clock.advance(AUTO_MS);
  let snap = changePosts(h).at(-1).payload;
  assert.equal(snap.verification.claude.auto.phase, "failed");
  assert.equal(snap.verification.claude.auto.pending, false);
  assert.equal(h.clock.timerCount(), 0);
  assert.equal(h.state.storageSets.length, 0);
  await h.clock.advance(90000);
  assert.equal(h.tools.detectCalls.length, 1);

  const c = await boot(t);
  await startWatch(c, "claude");
  assert.equal(c.clock.timerCount(), 1);
  const cancel = await c.request({ op: "verify", id: "claude", kind: "cancel" });
  assert.equal(cancel.data.verification.claude.auto.pending, false);
  assert.equal(cancel.data.verification.claude.auto.phase, "idle");
  assert.equal(c.clock.timerCount(), 0, "cancel stops timer immediately");
  assert.equal(c.state.storageSets.length, 2, "manual cancel remains persistent");
  const detects = c.tools.detectCalls.length;
  await c.clock.advance(90000);
  assert.equal(c.tools.detectCalls.length, detects);

  const m = await boot(t);
  await startWatch(m, "claude");
  await m.clock.advance(10000);
  m.tools.rtkCounterValue = { ok: true, commands: 11, saved: 100 };
  await m.clock.advance(1000);
  const stillPending = await m.request({ op: "verify", id: "claude", kind: "check" });
  assert.equal(stillPending.data.verification.claude.auto.pending, true);
  assert.equal(m.clock.timerCount(), 1);
  assert.equal(m.clock.pending()[0].at, BASE + AUTO_MS, "manual pending check does not reset timer");
  assert.equal(m.state.storageSets.length, 2, "manual check still persists");

  m.tools.rtkCounterValue = { ok: true, commands: 15, saved: 150 };
  m.state.agents = [
    { agent: "claude", sessionId: "new-claude", state: "working", stateStartedAt: m.clock.now() - 1000 },
    { agent: "codex", sessionId: "base-codex", state: "done", stateStartedAt: BASE - 20000 },
    { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
  ];
  const manual = await m.request({ op: "verify", id: "claude", kind: "check" });
  assert.equal(manual.data.verification.claude.auto.phase, "verified");
  assert.equal(manual.data.verification.claude.auto.pending, false);
  assert.equal(m.clock.timerCount(), 0, "manual terminal check stops timer");
  assert.equal(m.state.storageSets.length, 3, "manual success persists");
  const afterManual = m.tools.detectCalls.length;
  await m.clock.advance(90000);
  assert.equal(m.tools.detectCalls.length, afterManual);
});

test("取消排队中的旧轮次 tick 不改状态不发通知，重开按新周期计时", async (t) => {
  const h = await boot(t);
  await startWatch(h, "claude");
  const slowCancelDetect = deferred();
  let held = false;
  h.tools.detectHandler = (_env, _b, opts) => {
    if (!opts.autoPoll && !held) {
      held = true;
      return slowCancelDetect.promise;
    }
    return Promise.resolve(h.tools.detection);
  };
  const cancelReq = h.request({ op: "verify", id: "claude", kind: "cancel" });
  await flush();
  assert.equal(h.tools.detectCalls.length, 2, "manual cancel holds the queue while detecting");
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, 2, "auto tick is queued behind manual cancel");
  slowCancelDetect.resolve(h.tools.detection);
  await cancelReq;
  await flush();
  assert.equal(changePosts(h).length, 2, "only start and cancel notify; stale queued tick stays silent");
  assert.equal(changePosts(h).at(-1).payload.verification.claude.auto.phase, "idle");
  assert.equal(h.state.storageSets.length, 2);
  assert.equal(h.clock.timerCount(), 0);
  await h.clock.advance(2 * AUTO_MS);
  assert.equal(h.tools.detectCalls.length, 2);

  h.tools.detectHandler = null;
  await startWatch(h, "claude");
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, h.clock.now() + AUTO_MS, "reopen starts a fresh 30s cycle");
  const before = h.tools.detectCalls.length;
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, before + 1);
  assert.equal(h.state.storageSets.length, 3, "new manual start persists once; auto tick adds none");
});

test("慢检查排队或执行中跳过 tick，不重叠不积压；结束后按新 tick 继续", async (t) => {
  const h = await boot(t);
  await startWatch(h, "claude");
  const startDetects = h.tools.detectCalls.length;
  const slow = deferred();
  let slowUsed = false;
  h.tools.detectHandler = () => {
    if (!slowUsed) {
      slowUsed = true;
      return slow.promise;
    }
    return Promise.resolve(h.tools.detection);
  };
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, startDetects + 1);
  assert.equal(changePosts(h).length, 1);
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + 2 * AUTO_MS);

  await h.clock.advance(AUTO_MS);
  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, startDetects + 1, "ticks while busy must be skipped without queueing");
  assert.equal(changePosts(h).length, 1);
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + 4 * AUTO_MS);

  slow.resolve(h.tools.detection);
  await flush();
  assert.equal(h.tools.detectCalls.length, startDetects + 1);
  assert.equal(changePosts(h).length, 2);
  assert.equal(h.clock.timerCount(), 1);
  assert.equal(h.clock.pending()[0].at, BASE + 4 * AUTO_MS);

  await h.clock.advance(AUTO_MS);
  assert.equal(h.tools.detectCalls.length, startDetects + 2);
  assert.equal(changePosts(h).length, 3);
  assert.equal(h.clock.timerCount(), 1);
});

test("检测异常不误判并在 finally 恢复调度；单个 agent 检查异常不阻塞其他 agent", async (t) => {
  const h = await boot(t);
  await startWatch(h, "claude");
  let failedOnce = false;
  h.tools.detectHandler = () => {
    if (!failedOnce) {
      failedOnce = true;
      return Promise.reject(new Error("mock detect failure"));
    }
    return Promise.resolve(h.tools.detection);
  };
  await h.clock.advance(AUTO_MS);
  assert.equal(h.state.storageSets.length, 1);
  assert.equal(changePosts(h).length, 1, "detection exception must not notify or change state");
  assert.ok(h.state.logs.some((l) => /detection error/.test(l)));
  assert.equal(h.clock.timerCount(), 1, "detection failure must restore scheduling");
  assert.equal(h.clock.pending()[0].at, BASE + 2 * AUTO_MS);
  await h.clock.advance(AUTO_MS);
  assert.equal(changePosts(h).length, 2);
  assert.equal(changePosts(h).at(-1).payload.verification.claude.auto.pending, true);

  const m = await boot(t);
  await startWatch(m, "claude");
  await startWatch(m, "codex");
  let rejectFirst = true;
  m.tools.rtkCounterHandler = () => {
    if (rejectFirst) {
      rejectFirst = false;
      return Promise.reject(new Error("mock check boom"));
    }
    return Promise.resolve(m.tools.rtkCounterValue);
  };
  m.tools.rtkCounterValue = { ok: true, commands: 15, saved: 150 };
  m.state.agents = [
    { agent: "claude", sessionId: "base-claude", state: "done", stateStartedAt: BASE - 20000 },
    { agent: "codex", sessionId: "new-codex", state: "working", stateStartedAt: BASE + AUTO_MS - 1000 },
    { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
  ];
  await m.clock.advance(AUTO_MS);
  const snap = changePosts(m).at(-1).payload;
  assert.equal(snap.verification.claude.auto.pending, true, "throwing agent stays pending without misjudge");
  assert.equal(snap.verification.codex.auto.phase, "verified", "other agent still checked");
  assert.ok(m.state.logs.some((l) => /auto-check error/.test(l)));
  assert.equal(m.clock.timerCount(), 1, "exception still reschedules remaining work");
  assert.equal(m.state.storageSets.length, 2);
});

test("cleanup 在 ready 未完成、检测等待、检查等待或排队时失效，迟到返回不通知不改状态不重启", async (t) => {
  // ready 尚未完成
  const gate = deferred();
  const readyWait = await boot(t, {
    storage: { "verifications-v1": makeStored({ claude: pendingAuto("claude") }) },
    getGate: gate.promise,
    awaitReady: false,
  });
  worker.deactivate();
  gate.resolve();
  await flush();
  assert.equal(readyWait.clock.timerCount(), 0);
  assert.equal(readyWait.tools.detectCalls.length, 0);
  assert.equal(changePosts(readyWait).length, 0);
  await readyWait.clock.advance(90000);
  assert.equal(readyWait.tools.detectCalls.length, 0);

  // 检测尚未返回
  const detectCase = await boot(t);
  await startWatch(detectCase, "claude");
  const slowDetect = deferred();
  detectCase.tools.detectHandler = () => slowDetect.promise;
  await detectCase.clock.advance(AUTO_MS);
  assert.equal(detectCase.tools.detectCalls.length, 2);
  const postsBefore = changePosts(detectCase).length;
  worker.deactivate();
  slowDetect.resolve(detectCase.tools.detection);
  await flush();
  assert.equal(detectCase.clock.timerCount(), 0);
  assert.equal(changePosts(detectCase).length, postsBefore);
  assert.equal(detectCase.state.storageSets.length, 1);
  await detectCase.clock.advance(90000);
  assert.equal(detectCase.tools.detectCalls.length, 2);

  // 自动检查尚未返回
  const checkCase = await boot(t);
  await startWatch(checkCase, "claude");
  const slowCounter = deferred();
  checkCase.tools.rtkCounterHandler = () => slowCounter.promise;
  checkCase.tools.rtkCounterValue = { ok: true, commands: 15, saved: 150 };
  checkCase.state.agents = [
    { agent: "claude", sessionId: "new-claude", state: "working", stateStartedAt: BASE + AUTO_MS - 1000 },
    { agent: "codex", sessionId: "base-codex", state: "done", stateStartedAt: BASE - 20000 },
    { agent: "opencode", sessionId: "base-opencode", state: "done", stateStartedAt: BASE - 20000 },
  ];
  await checkCase.clock.advance(AUTO_MS);
  assert.equal(checkCase.tools.rtkCounterCalls.length, 2, "start baseline + auto check");
  const checkPosts = changePosts(checkCase).length;
  worker.deactivate();
  slowCounter.resolve({ ok: true, commands: 15, saved: 150 });
  await flush();
  assert.equal(checkCase.clock.timerCount(), 0);
  assert.equal(changePosts(checkCase).length, checkPosts, "late autoCheck must not notify");
  assert.equal(checkCase.state.storageSets.length, 1);
  await checkCase.clock.advance(90000);
  assert.equal(checkCase.tools.detectCalls.length, 2);

  // 任务已排队但尚未执行
  const queued = await boot(t);
  await startWatch(queued, "claude");
  const slowManual = deferred();
  let manualStarted = false;
  queued.tools.detectHandler = (_env, _b, opts) => {
    if (!opts.autoPoll && !manualStarted) {
      manualStarted = true;
      return slowManual.promise;
    }
    return Promise.resolve(queued.tools.detection);
  };
  const manualReq = queued.request({ op: "open" });
  await flush();
  await queued.clock.advance(AUTO_MS - 1000);
  assert.equal(queued.tools.detectCalls.length, 2, "manual detection is pending");
  await queued.clock.advance(1000);
  assert.equal(queued.tools.detectCalls.length, 2, "auto task is queued behind manual");
  worker.deactivate();
  slowManual.resolve(queued.tools.detection);
  await manualReq;
  await flush();
  assert.equal(queued.tools.detectCalls.length, 2, "queued auto task must not run after cleanup");
  assert.equal(queued.clock.timerCount(), 0);
  assert.equal(queued.state.storageSets.length, 1);
  await queued.clock.advance(90000);
  assert.equal(queued.tools.detectCalls.length, 2);
});
