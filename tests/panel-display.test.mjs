import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const orcaSource = `
export const env = { locale: "zh-CN" };
export const __state = {
  changeHandlers: [],
  requests: [],
  reply: () => ({ data: null }),
};
export function atom(initial) {
  return { value: initial };
}
export function read(a) {
  return a.value;
}
export function set(a, value) {
  a.value = value;
}
export const plugin = {
  on(name, handler) {
    if (name === "change") __state.changeHandlers.push(handler);
    return { off() {} };
  },
  request(name, req) {
    __state.requests.push({ name, ...req });
    return Promise.resolve(__state.reply(req));
  },
};
export const Stack = "Stack";
export const Row = "Row";
export const Heading = "Heading";
export const Text = "Text";
export const Badge = "Badge";
export const Button = "Button";
export const IconButton = "IconButton";
export const Card = "Card";
export const Callout = "Callout";
export const Code = "Code";
export const CodeView = "CodeView";
export const RelativeTime = "RelativeTime";
export const Select = "Select";
export const Separator = "Separator";
export const Spinner = "Spinner";
export const KeyValue = "KeyValue";
export const Table = "Table";
export const Collapsible = "Collapsible";
`;

const jsxSource = `
export const Fragment = "__Fragment__";
export function jsx(type, props, key) {
  return { type, props: props || {}, key };
}
export const jsxs = jsx;
`;

const mockOrca = {
  name: "mock-orca",
  setup(b) {
    b.onResolve({ filter: /^orca$/ }, () => ({ path: "orca", namespace: "mock" }));
    b.onResolve({ filter: /^orca\/jsx-runtime$/ }, () => ({ path: "jsx", namespace: "mock" }));
    b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
      contents: args.path === "orca" ? orcaSource : jsxSource,
      loader: "js",
    }));
  },
};

const { outputFiles } = await build({
  stdin: {
    contents: `
      import Panel, { setup } from "./src/panel.tsx";
      import { __state } from "orca";
      export { Panel, setup, __state };
    `,
    resolveDir: process.cwd(),
    loader: "js",
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  jsx: "automatic",
  jsxImportSource: "orca",
  plugins: [mockOrca],
  logLevel: "silent",
});
const panelCode = outputFiles[0].text;
let instance = 0;

const verifyBundle = await build({
  entryPoints: ["src/verify.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  mainFields: ["module", "main"],
  logLevel: "silent",
});
const verify = await import(
  "data:text/javascript;base64," + Buffer.from(verifyBundle.outputFiles[0].text).toString("base64")
);

const L = (zh, en = zh) => ({ zh, en });
const now = 1_800_000_000_000;

function segment(key, state) {
  return {
    key,
    title: L(key),
    state,
    evidence: L("证据 " + key),
    checkedAt: now,
  };
}

function auto(overrides = {}) {
  return {
    phase: "idle",
    pending: false,
    startedAt: 0,
    checkedAt: 0,
    note: L("真实改写验证为可选项，仅在你点击“开始观察”后运行；观察期插件运行期间每 30 秒自动复检，也可随时手动复检或取消。"),
    ...overrides,
  };
}

function snapshot({
  state = "configured",
  segmentState = state,
  auto: autoOverrides = {},
  self,
  explicit,
  lang = "zh",
} = {}) {
  return {
    pluginVersion: "1.0.0",
    checkedAt: now,
    lang,
    agents: [
      {
        id: "claude",
        name: "Claude Code",
        state,
        version: "1.4.0",
        bin: "/bin/rtk",
        configPath: "/tmp/settings.json",
        statusLine: L("1/1 段就绪"),
        segments: [segment("cli", segmentState)],
        checkedAt: now,
      },
    ],
    stats: {
      rtk: {
        id: "rtk",
        title: "RTK",
        binary: "rtk",
        range: "all",
        rangeOptions: [],
        command: "rtk gain",
        scope: L("全部"),
        state: "ok",
        metrics: [],
        checkedAt: now,
      },
      ecotokens: {
        id: "ecotokens",
        title: "EcoTokens",
        binary: "ecotokens",
        range: "today",
        rangeOptions: [],
        command: "ecotokens gain",
        scope: L("今日"),
        state: "ok",
        metrics: [],
        checkedAt: now,
      },
    },
    verification: {
      claude: {
        ...(self ? { self } : {}),
        ...(explicit ? { explicit } : {}),
        auto: auto(autoOverrides),
      },
    },
    backups: [],
    watch: { events: [] },
  };
}

function normalize(value) {
  const items = (Array.isArray(value) ? value.flat(Infinity) : [value]).filter(
    (item) => item !== null && item !== undefined && typeof item !== "boolean",
  );
  const out = [];
  for (const item of items) {
    if (typeof item === "string" || typeof item === "number") {
      out.push({ kind: "text", text: String(item) });
      continue;
    }
    if (item.type === "__Fragment__") {
      out.push(...normalize(item.props?.children));
      continue;
    }
    out.push({
      kind: "node",
      type: item.type,
      props: item.props ?? {},
      children: normalize(item.props?.children),
    });
  }
  return out;
}

function textOf(node) {
  if (!node) return "";
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node.kind === "text") return node.text;
  return node.children.map(textOf).join("");
}

function collect(nodes, type) {
  const out = [];
  for (const node of nodes) {
    if (node.kind === "node" && node.type === type) out.push(node);
    if (node.kind === "node") out.push(...collect(node.children, type));
  }
  return out;
}

function viewInfo(view) {
  return {
    text: textOf({ kind: "node", children: view }),
    badges: collect(view, "Badge").map((node) => ({
      text: textOf(node).trim(),
      tone: node.props.tone,
    })),
    buttons: collect(view, "Button").map((node) => ({
      text: textOf(node).trim(),
      disabled: !!node.props.disabled,
      press: node.props.onPress,
    })),
    callouts: collect(view, "Callout").map((node) => ({
      title: typeof node.props.title === "string" ? node.props.title : "",
      tone: node.props.tone,
      text: textOf(node).trim(),
    })),
    cards: collect(view, "Card").map((node) =>
      typeof node.props.title === "string" ? node.props.title : "",
    ),
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function mount(data, reply) {
  const mod = await import(
    "data:text/javascript;base64," + Buffer.from(panelCode).toString("base64") + "#" + ++instance
  );
  let current = data;
  mod.__state.reply = (req) => {
    if (reply) {
      const custom = reply(req);
      if (custom) return custom;
    }
    return { data: current };
  };
  mod.setup({ subscriptions: [] });
  await flush();
  return {
    state: mod.__state,
    render() {
      return normalize(mod.Panel());
    },
    update(next) {
      current = next;
      for (const handler of mod.__state.changeHandlers) handler(next);
    },
  };
}

async function openDetail(app, detailsLabel = "详情与操作") {
  let info = viewInfo(app.render());
  const expand = info.buttons.find((b) => b.text.includes("Claude Code"));
  assert.ok(expand, "overview should include agent expand button");
  await expand.press();
  info = viewInfo(app.render());
  const details = info.buttons.find((b) => b.text === detailsLabel);
  assert.ok(details, "expanded overview should include details button");
  await details.press();
  return viewInfo(app.render());
}

function badge(info, text) {
  return info.badges.find((b) => b.text === text);
}

function button(info, text) {
  return info.buttons.find((b) => b.text === text);
}

test("configured 显示为已配置成功态且不会升级为已验证", async () => {
  const app = await mount(snapshot({ state: "configured", auto: { phase: "idle" } }));
  const overview = viewInfo(app.render());
  assert.deepEqual(badge(overview, "已配置"), { text: "已配置", tone: "success" });
  assert.equal(badge(overview, "已配置未验证"), undefined);
  assert.equal(badge(overview, "已验证"), undefined);
  assert.doesNotMatch(overview.text, /已配置未验证|尚未开始自动改写验证/);

  const detail = await openDetail(app);
  assert.equal(detail.badges.filter((b) => b.text === "已配置" && b.tone === "success").length >= 2, true);
  assert.equal(badge(detail, "已验证"), undefined);
  for (const todo of ["可选，未验证", "可选，未运行", "未运行", "未开始"]) {
    assert.equal(badge(detail, todo), undefined, todo);
  }
  assert.equal(detail.badges.some((b) => b.text.startsWith("可选") || b.text.startsWith("Optional")), false);
  assert.doesNotMatch(detail.text, /尚未运行|尚未开始|未运行|未开始|未验证/);
  assert.ok(detail.cards.includes("动态验证（可选）"));
  assert.match(detail.text, /配置齐全即已完成/);
  assert.match(detail.text, /验证真实改写（可选）/);
  assert.match(detail.text, /真实改写验证为可选项，仅在你点击“开始观察”后运行/);
  assert.match(detail.text, /每 30 秒自动复检/);
  assert.match(detail.text, /满足条件自动完成/);
  assert.doesNotMatch(detail.text, /不会自动触发或轮询|回面板复检|动态验证也只在你点击时运行|动态验证均为可选，只在你点击时运行/);
  assert.doesNotMatch(detail.text, /[①②③]/);
  assert.equal(button(detail, "运行后端自检").disabled, false);
  assert.equal(button(detail, "显式运行 RTK").disabled, false);
  assert.equal(button(detail, "开始观察").disabled, false);
  assert.equal(button(detail, "开始观察").text, "开始观察");

  const enApp = await mount(
    snapshot({
      state: "configured",
      lang: "en",
      auto: { note: L("Real-rewrite verification is optional and runs only after you press Start watching; while the plugin runs it re-checks every 30 seconds during observation, and you can re-check manually or cancel at any time.", "Real-rewrite verification is optional and runs only after you press Start watching; while the plugin runs it re-checks every 30 seconds during observation, and you can re-check manually or cancel at any time.") },
    }),
  );
  const enOverview = viewInfo(enApp.render());
  assert.deepEqual(badge(enOverview, "Configured"), { text: "Configured", tone: "success" });
  const enDetail = await openDetail(enApp, "Details & actions");
  assert.equal(enDetail.badges.filter((b) => b.text === "Configured" && b.tone === "success").length >= 2, true);
  assert.equal(enDetail.badges.some((b) => /Optional|Not run|Not verified|Not started/i.test(b.text)), false);
  assert.doesNotMatch(enDetail.text, /not run|not started|unverified|has not been run/i);
  assert.ok(enDetail.cards.includes("Dynamic verification (optional)"));
  assert.match(enDetail.text, /A fully configured chain is already complete/);
  assert.match(enDetail.text, /Real-rewrite verification is optional and runs only after you press Start watching/);
  assert.match(enDetail.text, /re-checks every 30 seconds/);
  assert.equal(button(enDetail, "Run backend self-check").disabled, false);
  assert.equal(button(enDetail, "Run explicit RTK check").disabled, false);
  assert.equal(button(enDetail, "Start watching").disabled, false);
});

test("可选验证保留全部原操作并发送对应 verify 请求", async () => {
  const app = await mount(snapshot({ state: "configured", auto: { phase: "idle" } }));
  let detail = await openDetail(app);

  await button(detail, "运行后端自检").press();
  await flush();
  assert.deepEqual(app.state.requests.at(-1), { name: "tokenpilot", op: "verify", id: "claude", kind: "self" });

  await button(detail, "显式运行 RTK").press();
  await flush();
  assert.deepEqual(app.state.requests.at(-1), { name: "tokenpilot", op: "verify", id: "claude", kind: "explicit" });

  await button(detail, "开始观察").press();
  await flush();
  assert.deepEqual(app.state.requests.at(-1), { name: "tokenpilot", op: "verify", id: "claude", kind: "start" });
});

test("观察中提供复检与取消观察并按原操作发送请求", async () => {
  const pending = snapshot({
    state: "configured",
    auto: {
      phase: "pending",
      pending: true,
      startedAt: now - 1000,
      checkedAt: now,
      note: L("已记录 RTK 原生统计基线。"),
    },
  });
  const app = await mount(pending);
  const detail = await openDetail(app);
  assert.deepEqual(badge(detail, "观察中"), { text: "观察中", tone: "accent" });
  const watching = detail.callouts.find((c) => c.title === "正在观察");
  assert.ok(watching);
  assert.equal(watching.tone, "accent");
  assert.match(watching.text, /正常使用工具/);
  assert.match(watching.text, /每 30 秒自动复检/);
  assert.match(watching.text, /满足条件后自动完成/);
  assert.match(watching.text, /手动/);
  assert.match(detail.text, /插件运行期间每 30 秒自动复检/);
  assert.ok(button(detail, "复检"));
  assert.ok(button(detail, "取消观察"));
  assert.equal(button(detail, "开始观察"), undefined);

  await button(detail, "复检").press();
  await flush();
  assert.deepEqual(app.state.requests.at(-1), { name: "tokenpilot", op: "verify", id: "claude", kind: "check" });

  await button(detail, "取消观察").press();
  await flush();
  assert.deepEqual(app.state.requests.at(-1), { name: "tokenpilot", op: "verify", id: "claude", kind: "cancel" });
});

test("verified 保留已验证档并在分段与自动验证徽标中一致显示", async () => {
  const verified = snapshot({
    state: "verified",
    segmentState: "configured",
    auto: {
      phase: "verified",
      pending: false,
      startedAt: now - 2000,
      checkedAt: now,
      delta: "+3 cmd · +120 tokens",
      note: L("已关联会话活动与原生统计增长。"),
    },
  });
  const app = await mount(verified);
  const overview = viewInfo(app.render());
  assert.deepEqual(badge(overview, "已验证"), { text: "已验证", tone: "success" });
  assert.equal(badge(overview, "已配置"), undefined);

  const detail = await openDetail(app);
  assert.equal(detail.badges.filter((b) => b.text === "已验证" && b.tone === "success").length >= 3, true);
  assert.equal(badge(detail, "已配置"), undefined);
  assert.match(detail.text, /\+3 cmd · \+120 tokens/);
});

test("异常状态保持原级别提示且验证区未就绪时提示先修复链路", async () => {
  const cases = [
    ["missing", "配置缺失", "warning"],
    ["outdated", "版本过旧", "warning"],
    ["failed", "检测失败", "danger"],
    ["unknown", "未知", "neutral"],
    ["unsupported", "不支持", "neutral"],
  ];
  for (const [state, label, tone] of cases) {
    const app = await mount(snapshot({ state, segmentState: state }));
    const overview = viewInfo(app.render());
    assert.deepEqual(badge(overview, label), { text: label, tone }, state);
    assert.equal(badge(overview, "已配置"), undefined);
    const detail = await openDetail(app);
    assert.equal(
      detail.badges.filter((b) => b.text === label && b.tone === tone).length >= 2,
      true,
      state,
    );
    const notReady = detail.callouts.find((c) => c.title === "链路未全部就绪");
    assert.ok(notReady, state);
    assert.equal(notReady.tone, "warning", state);
    assert.match(notReady.text, /先修复上方未就绪的段/, state);
    assert.equal(button(detail, "开始观察").disabled, true, state);
  }
});

test("证据不足与验证失败仅在验证区提示，不把配置标成失败", async () => {
  const inconclusive = snapshot({
    state: "configured",
    auto: {
      phase: "inconclusive",
      pending: true,
      startedAt: now - 5000,
      checkedAt: now,
      note: L("本次验证证据不足，不影响上方配置状态。"),
    },
  });
  const app = await mount(inconclusive);
  let detail = await openDetail(app);
  assert.equal(detail.badges.filter((b) => b.text === "已配置" && b.tone === "success").length >= 2, true);
  assert.deepEqual(badge(detail, "证据不足"), { text: "证据不足", tone: "warning" });
  assert.equal(detail.badges.some((b) => b.tone === "danger"), false);
  const evidence = detail.callouts.find((c) => c.title === "证据不足，继续观察");
  assert.ok(evidence);
  assert.equal(evidence.tone, "warning");
  assert.match(evidence.text, /不代表链路配置失败/);
  assert.ok(button(detail, "复检"));
  assert.ok(button(detail, "取消观察"));

  const failed = snapshot({
    state: "configured",
    auto: {
      phase: "failed",
      pending: false,
      startedAt: now - 5000,
      checkedAt: now,
      note: L("配置或版本在验证期间发生变化，本次验证已中止；请重新开始。"),
    },
  });
  app.update(failed);
  detail = viewInfo(app.render());
  assert.equal(detail.badges.filter((b) => b.text === "已配置" && b.tone === "success").length >= 2, true);
  assert.deepEqual(badge(detail, "验证失败"), { text: "验证失败", tone: "danger" });
  assert.equal(detail.callouts.some((c) => c.title === "链路未全部就绪"), false);
  assert.equal(button(detail, "重新观察").disabled, false);
  assert.equal(button(detail, "复检"), undefined);
});

test("verify 默认文案强调可选且动态判定与失效边界保持不变", async () => {
  const idle = verify.blankAuto();
  assert.match(idle.note.zh, /可选/);
  assert.match(idle.note.zh, /30 秒自动复检/);
  assert.match(idle.note.zh, /手动复检或取消/);
  assert.doesNotMatch(idle.note.zh, /尚未开始|尚未运行|未运行|未开始|未验证|已配置未验证/);
  assert.match(idle.note.en, /optional/i);
  assert.match(idle.note.en, /every 30 seconds/);
  assert.match(idle.note.en, /re-check manually or cancel/);
  assert.doesNotMatch(idle.note.en, /not run|not started|has not|unverified/i);

  const detection = (state = "configured", fp = "fp-1") => ({
    agents: [{ id: "claude", state }],
    fingerprints: { claude: fp, codex: "fp-x", opencode: "fp-y" },
  });
  const stored = (auto) => ({
    claude: { auto },
    codex: { auto: verify.blankAuto() },
    opencode: { auto: verify.blankAuto() },
  });
  const verifiedAuto = {
    phase: "verified",
    pending: false,
    startedAt: 1,
    checkedAt: 2,
    note: { zh: "ok", en: "ok" },
    fp: "fp-1",
    delta: "+1 cmd · +2 tokens",
  };

  const kept = verify.buildViews(detection(), stored(verifiedAuto)).claude.auto;
  assert.equal(kept.phase, "verified");
  assert.equal(kept.delta, "+1 cmd · +2 tokens");

  const changedConfig = verify.buildViews(detection("configured", "fp-2"), stored(verifiedAuto)).claude.auto;
  assert.equal(changedConfig.phase, "inconclusive");
  assert.equal(changedConfig.pending, false);

  const chainGone = verify.buildViews(detection("missing", "fp-1"), stored(verifiedAuto)).claude.auto;
  assert.equal(chainGone.phase, "inconclusive");

  const pendingAuto = { ...verifiedAuto, phase: "pending", pending: true };
  const changedDuringWatch = verify.buildViews(detection("configured", "fp-2"), stored(pendingAuto)).claude.auto;
  assert.equal(changedDuringWatch.phase, "failed");
  assert.equal(changedDuringWatch.pending, false);

  const stillWatching = verify.buildViews(detection("configured", "fp-1"), stored(pendingAuto)).claude.auto;
  assert.equal(stillWatching.phase, "pending");
  assert.equal(stillWatching.pending, true);

  const notReady = await verify.autoStart(
    { agents: [{ id: "claude", state: "missing" }], fingerprints: { claude: "fp-1" }, tools: {} },
    "claude",
    async () => ({ agents: [] }),
  );
  assert.equal(notReady.phase, "failed");
  assert.match(notReady.note.zh, /未全部就绪/);
  assert.match(notReady.note.zh, /先修复/);
});
