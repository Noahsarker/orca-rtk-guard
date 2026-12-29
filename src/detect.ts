import { checkHooks, checkPlugins, interception, type Check } from "./interception";
import * as fs from "node:fs";
import { join, dirname } from "node:path";
import type {
  AgentId,
  AgentReport,
  L,
  Segment,
  SegmentAction,
  State,
} from "./protocol";
import {
  cmpSemver,
  displayPath,
  exec,
  findExecutable,
  firstLine,
  httpGetJson,
  minSemver,
  parseJsonc,
  parseLocalUrl,
  parseVersion,
  probeTcp,
  readSafe,
  sha256,
  toolInfo,
  type EnvPaths,
  type FileRead,
  type ToolInfo,
} from "./env";
import { backupKey, backupLabel, type BackupRecord } from "./repair";
import type { JsonParse } from "./env";

export type Tools = {
  rtk: ToolInfo;
  rtkProxy: ToolInfo;
  ecotokens: ToolInfo;
  claude: ToolInfo;
  codex: ToolInfo;
  opencode: ToolInfo;
};

export type LiveApp = { mode: string; attached: boolean | null } | null;

export type NetworkCtx = {
  proxyPort: number;
  proxyTcp: boolean;
  proxyHealthy: boolean;
  proxyHealthStatus: number;
  proxyHealthVersion: string;
  adminRead: boolean;
  adminUpstream: string;
  ccPort: number;
  ccTcp: boolean;
  ccLive: { claude: LiveApp; codex: LiveApp };
};

export type Detection = {
  env: EnvPaths;
  tools: Tools;
  net: NetworkCtx;
  agents: AgentReport[];
  fingerprints: Record<AgentId, string>;
  checkedAt: number;
};

const zh = (s: string) => s;

function Lof(zhText: string, enText: string): L {
  return { zh: zhText, en: enText };
}

const toolCache = new Map<string, { at: number; info: ToolInfo }>();

async function cachedInfo(name: string, path: string, fresh: boolean): Promise<ToolInfo> {
  if (!path) return { name, path: "", version: "", semver: null };
  const hit = toolCache.get(path);
  if (!fresh && hit && Date.now() - hit.at < 12000) return hit.info;
  const info = await toolInfo(name, path);
  toolCache.set(path, { at: Date.now(), info });
  return info;
}

function firstExecutable(paths: string[]): string {
  for (const p of paths) {
    if (!p) continue;
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return "";
}

function safeReal(p: string) {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

function isPlainObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function rtkState(tool: ToolInfo): { state: State; note: L } {
  if (!tool.path)
    return {
      state: "missing",
      note: Lof("未找到 rtk 可执行文件（PATH 及常见目录）。", "rtk executable not found (PATH and common directories)."),
    };
  if (!tool.semver)
    return {
      state: "failed",
      note: Lof(
        `无法读取 rtk 版本：${versionErrText(tool, "zh")}`,
        `Could not read rtk version: ${versionErrText(tool, "en")}`,
      ),
    };
  if (cmpSemver(tool.semver, minSemver("1.4.0")) < 0)
    return {
      state: "outdated",
      note: Lof(
        `rtk ${tool.version} 低于最低要求 1.4.0。`,
        `rtk ${tool.version} is older than the required 1.4.0.`,
      ),
    };
  return { state: "configured", note: Lof("", "") };
}

function versionErrText(tool: ToolInfo, lang: "zh" | "en"): string {
  switch (tool.error) {
    case "timeout":
      return lang === "zh" ? "--version 超时" : "--version timed out";
    case "spawn":
      return lang === "zh" ? "无法执行 --version" : "could not run --version";
    default:
      return lang === "zh" ? "--version 未返回可读版本" : "--version returned no readable version";
  }
}

function aggregate(segments: Segment[]): State {
  const st = segments.map((s) => s.state);
  if (st.includes("failed")) return "failed";
  if (st.includes("outdated")) return "outdated";
  if (st.includes("missing")) return "missing";
  if (st.includes("unknown")) return "unknown";
  return "configured";
}

function statusLine(segments: Segment[]): L {
  const ok = segments.filter((s) => s.state === "configured" || s.state === "verified").length;
  const rest = segments.length - ok;
  return {
    zh: `${ok}/${segments.length} 段就绪${rest ? `，${rest} 段待处理` : ""}`,
    en: `${ok}/${segments.length} segments ready${rest ? `, ${rest} need attention` : ""}`,
  };
}

function runtimeSegment(
  key: string,
  title: L,
  tool: ToolInfo,
  env: EnvPaths,
  now: number,
  opts: { name: string; missingNext: L; missingState?: State; missingEvidence?: L },
): Segment {
  if (!tool.path)
    return {
      key,
      title,
      state: opts.missingState ?? "missing",
      evidence:
        opts.missingEvidence ??
        Lof(`未找到 ${opts.name} 可执行文件。`, `${opts.name} executable not found.`),
      next: opts.missingNext,
      checkedAt: now,
    };
  if (!tool.semver)
    return {
      key,
      title,
      state: "failed",
      evidence: Lof(
        `${opts.name} --version 无法读取：${versionErrText(tool, "zh")}。`,
        `${opts.name} --version could not be read: ${versionErrText(tool, "en")}.`,
      ),
      next: Lof("检查可执行文件并手动运行 --version 后刷新。", "Check the executable and run --version manually, then refresh."),
      checkedAt: now,
    };
  return {
    key,
    title,
    state: "configured",
    evidence: Lof(
      `${opts.name} ${tool.version} · ${displayPath(env, tool.path)}`,
      `${opts.name} ${tool.version} · ${displayPath(env, tool.path)}`,
    ),
    checkedAt: now,
  };
}

// ---------- config parsing ----------

type ClaudeCtx = {
  path: string;
  read: FileRead;
  parsed: JsonParse | null;
  doc: any;
  problem?: L;
  parsedOk: boolean;
};

function loadClaude(env: EnvPaths): ClaudeCtx {
  const path = join(env.claudeDir, "settings.json");
  const read = readSafe(path);
  if (read.problem)
    return {
      path,
      read,
      parsed: null,
      doc: null,
      parsedOk: false,
      problem: Lof(
        `无法安全读取 ${displayPath(env, path)}：${read.detail ?? read.problem}。`,
        `Cannot safely read ${displayPath(env, path)}: ${read.detail ?? read.problem}.`,
      ),
    };
  if (!read.exists)
    return { path, read, parsed: null, doc: null, parsedOk: false };
  const parsed = parseJsonc(read.raw);
  if (!parsed.ok)
    return {
      path,
      read,
      parsed,
      doc: null,
      parsedOk: false,
      problem: Lof(
        `${displayPath(env, path)} JSON 解析失败：${parsed.error}。`,
        `Failed to parse ${displayPath(env, path)}: ${parsed.error}.`,
      ),
    };
  if (!isPlainObject(parsed.value))
    return {
      path,
      read,
      parsed,
      doc: null,
      parsedOk: false,
      problem: Lof(
        `${displayPath(env, path)} 根节点不是 JSON 对象。`,
        `${displayPath(env, path)} root is not a JSON object.`,
      ),
    };
  return { path, read, parsed, doc: parsed.value, parsedOk: true };
}

type CodexRoute = {
  source: string;
  baseUrl: string;
  localPort: number | null;
};

type TomlParsed = {
  top: Record<string, string>;
  providers: Record<string, Record<string, string>>;
};

function stripTomlComment(line: string) {
  let quote = "";
  let esc = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (quote === '"' && esc) {
        esc = false;
        continue;
      }
      if (quote === '"' && c === "\\") {
        esc = true;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}

function tomlStringValue(raw: string): string | null {
  const s = raw.trim();
  if (s.startsWith('"')) {
    for (let i = 1; i < s.length; i++) {
      if (s[i] === "\\") {
        i++;
        continue;
      }
      if (s[i] === '"') {
        try {
          return JSON.parse(s.slice(0, i + 1));
        } catch {
          return s.slice(1, i);
        }
      }
    }
    return null;
  }
  if (s.startsWith("'")) {
    const end = s.indexOf("'", 1);
    return end > 0 ? s.slice(1, end) : null;
  }
  return null;
}

function unquoteKey(k: string) {
  const s = k.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
    return s.slice(1, -1);
  return s;
}

function parseToml(raw: string): TomlParsed {
  const top: Record<string, string> = {};
  const providers: Record<string, Record<string, string>> = {};
  let section = "";
  for (const original of raw.split(/\r?\n/)) {
    const line = stripTomlComment(original).trim();
    if (!line) continue;
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      section = sec[1].trim();
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_.\-"']+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const key = unquoteKey(kv[1]);
    const val = tomlStringValue(kv[2]);
    if (val === null) continue;
    if (!section) {
      top[key] = val;
      continue;
    }
    const mp = section.match(/^model_providers\.(.+)$/);
    if (mp) {
      const id = unquoteKey(mp[1]);
      const row = (providers[id] ??= {});
      row[key] = val;
    }
  }
  return { top, providers };
}

function loadCodexConfig(env: EnvPaths) {
  const path = join(env.codexDir, "config.toml");
  const read = readSafe(path);
  if (read.problem || !read.exists)
    return { path, read, toml: null as TomlParsed | null, problem: read.problem };
  return { path, read, toml: parseToml(read.raw), problem: undefined };
}

function codexRouteOf(env: EnvPaths): { route: CodexRoute | null; read: FileRead; problem?: string } {
  const path = join(env.codexDir, "config.toml");
  const read = readSafe(path);
  if (read.problem) return { route: null, read, problem: read.problem };
  if (!read.exists) return { route: null, read };
  const t = parseToml(read.raw);
  const mp = t.top.model_provider ?? "";
  let source = "";
  let baseUrl = "";
  if (mp && t.providers[mp]?.base_url) {
    source = `model_providers.${mp}.base_url`;
    baseUrl = t.providers[mp].base_url;
  } else if (t.top.openai_base_url) {
    source = "openai_base_url";
    baseUrl = t.top.openai_base_url;
  } else {
    const withBase = Object.entries(t.providers).filter(([, v]) => v.base_url);
    if (withBase.length === 1) {
      source = `model_providers.${withBase[0][0]}.base_url`;
      baseUrl = withBase[0][1].base_url;
    }
  }
  if (!baseUrl) return { route: null, read };
  const local = parseLocalUrl(baseUrl);
  return { route: { source, baseUrl, localPort: local ? local.port : null }, read };
}

function loadLiveState(env: EnvPaths): { claude: LiveApp; codex: LiveApp } {
  const path = join(env.ccSwitchDir, "live-state.json");
  const read = readSafe(path);
  if (!read.exists || read.problem) return { claude: null, codex: null };
  const parsed = parseJsonc(read.raw);
  if (!parsed.ok || !isPlainObject(parsed.value)) return { claude: null, codex: null };
  const apps = parsed.value.apps;
  if (!isPlainObject(apps)) return { claude: null, codex: null };
  const get = (key: string): LiveApp => {
    const a = apps[key];
    if (!isPlainObject(a)) return null;
    return {
      mode: typeof a.mode === "string" ? a.mode : "",
      attached: typeof a.attached === "boolean" ? a.attached : null,
    };
  };
  return { claude: get("claude"), codex: get("codex") };
}

// ---------- main detection ----------

export async function detectAll(
  env: EnvPaths,
  backups: Record<string, BackupRecord>,
  opts: { fresh?: boolean } = {},
): Promise<Detection> {
  const fresh = !!opts.fresh;
  const now = Date.now();

  // paths
  const rtkPath = findExecutable(env, "rtk");
  const ecotokensPath = findExecutable(env, "ecotokens");
  const claudePath = findExecutable(env, "claude", [
    join(env.claudeDir, "local", "claude"),
    join(env.home, ".local/bin/claude"),
  ]);
  const codexPath = findExecutable(env, "codex", [
    join(env.codexDir, "packages/standalone/current/bin/codex"),
    join(env.codexDir, "bin/codex"),
    join(env.home, ".local/bin/codex"),
  ]);
  const opencodePath = findExecutable(env, "opencode", [join(env.home, ".opencode/bin/opencode")]);
  const proxyCandidates = [
    rtkPath ? join(dirname(safeReal(rtkPath)), "rtk-proxy") : "",
    join(env.rtkSupportDir, "bin/rtk-proxy"),
    join(env.home, ".local/bin/rtk-proxy"),
    ...env.pathDirs.map((d) => join(d, "rtk-proxy")),
  ];
  const rtkProxyPath = firstExecutable(proxyCandidates);

  const [rtk, rtkProxy, ecotokens, claude, codex, opencode] = await Promise.all([
    cachedInfo("rtk", rtkPath, fresh),
    cachedInfo("rtk-proxy", rtkProxyPath, fresh),
    cachedInfo("ecotokens", ecotokensPath, fresh),
    cachedInfo("claude", claudePath, fresh),
    cachedInfo("codex", codexPath, fresh),
    cachedInfo("opencode", opencodePath, fresh),
  ]);
  const tools: Tools = { rtk, rtkProxy, ecotokens, claude, codex, opencode };

  const claudeCtx = loadClaude(env);
  const codexConfig = loadCodexConfig(env);
  const codexRoute = codexRouteOf(env);
  const codexHooksPath = join(env.codexDir, "hooks.json");
  const codexHooksRead = readSafe(codexHooksPath);
  const codexHooksParsed: JsonParse | null =
    codexHooksRead.exists && !codexHooksRead.problem ? parseJsonc(codexHooksRead.raw) : null;
  const opencodeCtx = checkPlugins(env);
  const checks = {
    claude: checkHooks(env, "claude", claudeCtx.read.problem ? undefined : claudeCtx.read.exists ? claudeCtx.read.raw : "{}"),
    codex: checkHooks(env, "codex", codexHooksRead.problem ? undefined : codexHooksRead.exists ? codexHooksRead.raw : "{}"),
  };
  const ccLive = loadLiveState(env);

  // Claude base url
  let claudeBaseVal: string | null = null;
  let claudeBaseErr: L | undefined;
  if (claudeCtx.parsedOk) {
    const doc = claudeCtx.doc;
    if (doc.env !== undefined && !isPlainObject(doc.env)) {
      claudeBaseErr = Lof("env 字段不是对象，无法确认 ANTHROPIC_BASE_URL。", "The env field is not an object; ANTHROPIC_BASE_URL cannot be checked.");
    } else {
      const v = doc.env?.ANTHROPIC_BASE_URL;
      if (v !== undefined && typeof v !== "string")
        claudeBaseErr = Lof("env.ANTHROPIC_BASE_URL 不是字符串。", "env.ANTHROPIC_BASE_URL is not a string.");
      else if (typeof v === "string") claudeBaseVal = v;
    }
  }
  const claudeLocalPort = claudeBaseVal ? parseLocalUrl(claudeBaseVal)?.port ?? null : null;
  const codexLocalPort = codexRoute.route?.localPort ?? null;

  let proxyPort = 8080;
  if (claudeLocalPort && claudeLocalPort !== 15721 && claudeLocalPort !== codexLocalPort)
    proxyPort = claudeLocalPort;

  const proxyTcp = await probeTcp(proxyPort);
  let proxyHealthy = false;
  let proxyHealthStatus = 0;
  let proxyHealthVersion = "";
  let adminRead = false;
  let adminUpstream = "";
  if (proxyTcp) {
    const health = await httpGetJson(proxyPort, "/health");
    proxyHealthStatus = health.status;
    if (
      health.status === 200 &&
      isPlainObject(health.json) &&
      health.json.status === "ok" &&
      health.json.service === "rtk-proxy"
    ) {
      proxyHealthy = true;
      if (typeof health.json.version === "string") proxyHealthVersion = health.json.version;
      const admin = await httpGetJson(proxyPort, "/admin/settings");
      if (admin.status === 200 && isPlainObject(admin.json)) {
        adminRead = true;
        if (typeof admin.json.anthropic_upstream === "string")
          adminUpstream = admin.json.anthropic_upstream;
      }
    }
  }

  let ccPort = 15721;
  const upLocal = adminUpstream ? parseLocalUrl(adminUpstream) : null;
  if (proxyHealthy && upLocal) ccPort = upLocal.port;
  else if (codexLocalPort && codexLocalPort !== proxyPort) ccPort = codexLocalPort;
  else if (claudeLocalPort && claudeLocalPort !== proxyPort) ccPort = claudeLocalPort;
  const ccTcp = await probeTcp(ccPort);

  const net: NetworkCtx = {
    proxyPort,
    proxyTcp,
    proxyHealthy,
    proxyHealthStatus,
    proxyHealthVersion,
    adminRead,
    adminUpstream,
    ccPort,
    ccTcp,
    ccLive,
  };

  const readHash = (r: FileRead) => (r.exists && !r.problem ? sha256(r.raw) : "none");
  const fingerprints: Record<AgentId, string> = {
    claude: sha256(
      ["claude", claude.version, rtk.version, rtkProxy.version, readHash(claudeCtx.read), `${proxyPort}:${ccPort}`].join("|"),
    ),
    codex: sha256(
      [
        "codex",
        codex.version,
        rtk.version,
        readHash(codexHooksRead),
        readHash(codexConfig.read),
        String(ccPort),
      ].join("|"),
    ),
    opencode: sha256(
      [
        "opencode",
        opencode.version,
        ecotokens.version,
        opencodeCtx.hash,
      ].join("|"),
    ),
  };

  // ---------- shared segment helpers ----------

  const mkAction = (repair: SegmentAction["repair"], label: L, tone?: SegmentAction["tone"]): SegmentAction => ({
    repair,
    label,
    ...(tone ? { tone } : {}),
  });

  function applyHookAction(id: "claude" | "codex", event: "pre" | "post" | undefined, exists: boolean): SegmentAction {
    const label: L =
      id === "claude"
        ? event === "post"
          ? exists
            ? Lof("修复 PostToolUse 注册", "Repair PostToolUse registration")
            : Lof("注册 PostToolUse Hook", "Register PostToolUse hook")
          : exists
            ? Lof("修复 PreToolUse 注册", "Repair PreToolUse registration")
            : Lof("注册 PreToolUse Hook", "Register PreToolUse hook")
        : exists
          ? Lof("修复 Codex Hook 注册", "Repair Codex hook registration")
          : Lof("注册 Codex Hook", "Register Codex hook registration");
    return mkAction({ id, target: "hook", ...(event ? { event } : {}), mode: "apply" }, label);
  }

  function restoreHookAction(id: "claude" | "codex", event: "pre" | "post" | undefined): SegmentAction | null {
    const key = backupKey(id, "hook", event);
    if (!backups[key]) return null;
    return mkAction({ id, target: "hook", ...(event ? { event } : {}), mode: "restore" }, Lof("恢复上次备份", "Restore last backup"));
  }

  function rtkCliSegment(nowAt: number): Segment {
    const s = rtkState(tools.rtk);
    return {
      key: "rtkCli",
      title: Lof("RTK CLI（最低 1.4.0）", "RTK CLI (min 1.4.0)"),
      state: s.state,
      evidence:
        s.note.zh
          ? s.note
          : Lof(
              `rtk ${tools.rtk.version} · ${displayPath(env, tools.rtk.path)}`,
              `rtk ${tools.rtk.version} · ${displayPath(env, tools.rtk.path)}`,
            ),
      next:
        s.state === "configured"
          ? undefined
          : s.state === "missing"
            ? Lof("安装 RTK 1.4.0 或更高版本并确保 rtk 在 PATH 中。", "Install RTK 1.4.0 or newer and make sure rtk is on PATH.")
            : s.state === "outdated"
              ? Lof("升级 RTK 到 1.4.0 或更高版本后刷新。", "Upgrade RTK to 1.4.0 or newer, then refresh.")
              : Lof("手动运行 rtk --version 检查可执行文件后刷新。", "Run rtk --version manually to check the executable, then refresh."),
      checkedAt: nowAt,
    };
  }

  function hookCommandInfo(token: string, rtkPath2: string): { ok: boolean; state?: State; note: L } {
    if (!token) return { ok: false, state: "unknown", note: Lof("无法识别 Hook 命令中的 rtk 路径。", "Could not parse the rtk path in the hook command.") };
    if (token === "rtk")
      return { ok: true, note: Lof("命令为 rtk hook（依赖 PATH 中的 rtk）", "Command is rtk hook (relies on rtk in PATH)") };
    try {
      fs.accessSync(token, fs.constants.X_OK);
      if (!fs.statSync(token).isFile())
        return { ok: false, state: "missing", note: Lof(`Hook 指向的 rtk 不可执行：${displayPath(env, token)}`, `Hook points to a non-executable rtk: ${displayPath(env, token)}`) };
    } catch {
      return { ok: false, state: "missing", note: Lof(`Hook 指向的 rtk 不存在或不可执行：${displayPath(env, token)}`, `Hook rtk path is missing or not executable: ${displayPath(env, token)}`) };
    }
    if (!rtkPath2 || safeReal(token) !== safeReal(rtkPath2))
      return { ok: false, state: "unknown", note: Lof(`Hook 指向另一份 rtk：${displayPath(env, token)}`, `Hook points to another rtk: ${displayPath(env, token)}`) };
    return { ok: true, note: Lof("", "") };
  }

  function coverBash(matcher?: string) {
    if (matcher === undefined) return { ok: true, note: "" };
    if (matcher.trim() === "*") return { ok: true, note: "" };
    const parts = matcher.split("|").map((s) => s.trim());
    return { ok: parts.includes("Bash"), note: matcher };
  }

  function scanRtkHooks(event: string, agent: "claude" | "codex") {
    const check = checks[agent];
    return {
      error: check.problem ? Lof("无法检查 " + check.problem, "Cannot inspect " + check.problem) : undefined,
      entries: check.entries.filter(e => e.backend === "RTK" && e.event === event).map(e => ({
        ...e, matcherOk: coverBash(e.matcher).ok, command: (e.observer ? "RTK Manager → " : "") + e.token + " hook " + agent,
      })),
    };
  }

  function guardActions(segments: Segment[], check: Check) {
    const blocked = check.problem || check.disabled || check.entries.some(e => e.backend === "EcoTokens");
    for (const seg of segments) {
      if (!seg.actions?.some(a => a.repair.target === "hook" && a.repair.mode === "apply")) continue;
      if (!blocked) {
        const event = seg.key === "preHook" ? "PreToolUse" : "PostToolUse";
        if (!check.entries.some(e => e.observer && e.event === event)) continue;
        seg.actions = seg.actions.filter(a => a.repair.mode !== "apply");
        seg.next = Lof("RTK Manager 观察脚本也调用 RTK，请手动核对同一事件是否重复注册。", "The RTK Manager observer also invokes RTK. Check this event for duplicate registrations manually.");
        continue;
      }
      seg.actions = seg.actions.filter(a => a.repair.target !== "hook" || a.repair.mode !== "apply");
      seg.next = Lof("请先核对上方接管配置，已暂停 RTK Hook 修复。", "Review interception settings above before repairing RTK hooks.");
    }
  }

  function claudeHookSegment(event: "pre" | "post", nowAt: number): Segment {
    const eventName = event === "post" ? "PostToolUse" : "PreToolUse";
    const key = event === "post" ? "postHook" : "preHook";
    const title: L =
      event === "post"
        ? Lof("PostToolUse 输出压缩 Hook", "PostToolUse output hook")
        : Lof("PreToolUse 命令改写 Hook", "PreToolUse rewrite hook");
    const base: Segment = { key, title, state: "missing", evidence: Lof("", ""), checkedAt: nowAt };
    const restore = restoreHookAction("claude", event);
    const withRestore = (seg: Segment): Segment => {
      if (!restore) return seg;
      return { ...seg, actions: [...(seg.actions ?? []), restore] };
    };
    if (claudeCtx.problem)
      return withRestore({
        ...base,
        state: "failed",
        evidence: claudeCtx.problem,
        next: Lof("先手动修正 settings.json 格式或权限，再刷新。", "Fix settings.json format or permissions manually, then refresh."),
      });
    if (!claudeCtx.read.exists)
      return withRestore({
        ...base,
        state: "missing",
        evidence: Lof("未找到 ~/.claude/settings.json。", "~/.claude/settings.json was not found."),
        next: Lof("通过修复入口注册 Hook，然后重启 Claude Code。", "Register the hook from the repair action, then restart Claude Code."),
        actions: [applyHookAction("claude", event, false)],
      });
    if (checks.claude.disabled)
      return withRestore({
        ...base,
        state: "missing",
        evidence: Lof(
          "配置中 disableAllHooks=true 或 hooks.enabled=false，已全局停用所有 Hook。",
          "disableAllHooks=true or hooks.enabled=false disables all hooks.",
        ),
        next: Lof("手动移除停用标志后重启 Claude Code；插件不自动改这两个标志。", "Remove the disable flag manually and restart Claude Code; the plugin never changes these flags."),
      });
    const scan = scanRtkHooks(eventName, "claude");
    if (scan.error)
      return withRestore({
        ...base,
        state: "failed",
        evidence: scan.error,
        next: Lof("先手动修正该事件段的结构，再刷新。", "Fix this event section manually, then refresh."),
      });
    if (!scan.entries.length)
      return withRestore({
        ...base,
        state: "missing",
        evidence: Lof(
          `hooks.${eventName} 未启用 rtk hook claude。`,
          `hooks.${eventName} has no enabled rtk hook claude registration.`,
        ),
        next: Lof("通过修复入口注册，然后重启 Claude Code。", "Register from the repair action, then restart Claude Code."),
        actions: [applyHookAction("claude", event, false)],
      });
    const first = scan.entries[0];
    const pathInfo = hookCommandInfo(first.token, tools.rtk.path);
    const notes: string[] = [];
    const notesEn: string[] = [];
    if (!pathInfo.ok) {
      notes.push(pathInfo.note.zh);
      notesEn.push(pathInfo.note.en);
    } else if (pathInfo.note.zh) {
      notes.push(pathInfo.note.zh);
      notesEn.push(pathInfo.note.en);
    }
    if (!first.matcherOk) {
      notes.push(`matcher=${first.matcher ?? "(未设置)"} 未覆盖 Bash`);
      notesEn.push(`matcher=${first.matcher ?? "(unset)"} does not cover Bash`);
    }
    if (scan.entries.length > 1) {
      notes.push(`检测到 ${scan.entries.length} 条重复注册`);
      notesEn.push(`${scan.entries.length} duplicate registrations detected`);
    }
    if (!pathInfo.ok || !first.matcherOk)
      return withRestore({
        ...base,
        state: pathInfo.state ?? "unknown",
        evidence: Lof(
          `hooks.${eventName} 已发现 RTK 条目，但：${notes.join("；")}。`,
          `An RTK entry exists in hooks.${eventName}, but: ${notesEn.join("; ")}.`,
        ),
        next: Lof("用修复入口替换为规范条目（matcher 与可执行路径），然后重启 Claude Code。", "Replace it with the canonical entry (matcher and executable path) from the repair action, then restart Claude Code."),
        actions: [applyHookAction("claude", event, true)],
      });
    return withRestore({
      ...base,
      state: "configured",
      evidence: Lof(
        `hooks.${eventName} · matcher=${first.matcher ?? "(未设置)"} · ${first.command}${notes.length ? "；" + notes.join("；") : ""}`,
        `hooks.${eventName} · matcher=${first.matcher ?? "(unset)"} · ${first.command}${notesEn.length ? "; " + notesEn.join("; ") : ""}`,
      ),
      ...(scan.entries.length > 1
        ? { next: Lof("存在重复注册，可用修复入口归一化后重启 Claude Code。", "Duplicates exist; normalize them from the repair action and restart Claude Code.") }
        : {}),
      ...(scan.entries.length > 1 ? { actions: [applyHookAction("claude", event, true)] } : {}),
    });
  }

  function claudeBaseSegment(nowAt: number): Segment {
    const base: Segment = {
      key: "baseUrl",
      title: Lof("Claude Base URL 指向", "Claude Base URL target"),
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: nowAt,
    };
    const restoreKey = backups["claude.baseUrl"]
      ? mkAction({ id: "claude", target: "baseUrl", mode: "restore" }, Lof("恢复 Base URL 备份", "Restore Base URL backup"))
      : null;
    const add = (seg: Segment, apply: boolean): Segment => {
      const acts: SegmentAction[] = [];
      if (apply)
        acts.push(
          mkAction(
            { id: "claude", target: "baseUrl", mode: "apply" },
            Lof(`将 Base URL 指向 127.0.0.1:${proxyPort}`, `Point Base URL to 127.0.0.1:${proxyPort}`),
          ),
        );
      if (restoreKey) acts.push(restoreKey);
      return acts.length ? { ...seg, actions: acts } : seg;
    };
    if (claudeCtx.problem) return add({ ...base, state: "failed", evidence: claudeCtx.problem }, false);
    if (!claudeCtx.read.exists)
      return add(
        {
          ...base,
          state: "missing",
          evidence: Lof("未找到 ~/.claude/settings.json，未设置 ANTHROPIC_BASE_URL。", "~/.claude/settings.json was not found; ANTHROPIC_BASE_URL is unset."),
          next: Lof(`将 Base URL 指向 http://127.0.0.1:${proxyPort}（需先让 RTK Proxy 监听该端口）。`, `Point Base URL to http://127.0.0.1:${proxyPort} (RTK Proxy must listen there first).`),
        },
        true,
      );
    if (claudeBaseErr) return add({ ...base, state: "failed", evidence: claudeBaseErr }, false);
    const procBase = (process.env.ANTHROPIC_BASE_URL || "").trim();
    if (procBase && procBase !== claudeBaseVal)
      return add(
        {
          ...base,
          state: "unknown",
          evidence: Lof(
            `进程环境变量 ANTHROPIC_BASE_URL=${procBase} 覆盖了文件设置（文件值：${claudeBaseVal ?? "未设置"}）；插件无法修改进程环境。`,
            `Process env ANTHROPIC_BASE_URL=${procBase} overrides the file setting (file value: ${claudeBaseVal ?? "unset"}); the plugin cannot change the process environment.`,
          ),
          next: Lof("在启动 Claude/Orca 的环境中调整该变量后重启。", "Adjust that variable in the environment that starts Claude/Orca, then restart."),
        },
        false,
      );
    if (!claudeBaseVal)
      return add(
        {
          ...base,
          state: "missing",
          evidence: Lof("env.ANTHROPIC_BASE_URL 未设置。", "env.ANTHROPIC_BASE_URL is unset."),
          next: Lof(`通过修复入口指向 http://127.0.0.1:${proxyPort}。`, `Point it to http://127.0.0.1:${proxyPort} from the repair action.`),
        },
        true,
      );
    const local = parseLocalUrl(claudeBaseVal);
    if (local && local.port === proxyPort)
      return add(
        {
          ...base,
          state: "configured",
          evidence: Lof(
            `env.ANTHROPIC_BASE_URL = ${claudeBaseVal}（指向本地 RTK Proxy 端口 ${proxyPort}）`,
            `env.ANTHROPIC_BASE_URL = ${claudeBaseVal} (points to local RTK Proxy port ${proxyPort})`,
          ),
        },
        false,
      );
    return add(
      {
        ...base,
        state: "missing",
        evidence: Lof(
          `env.ANTHROPIC_BASE_URL = ${claudeBaseVal}${local ? `（本地端口 ${local.port}，不是 RTK Proxy 端口 ${proxyPort}）` : `（未指向本地 RTK Proxy 端口 ${proxyPort}）`}`,
          `env.ANTHROPIC_BASE_URL = ${claudeBaseVal}${local ? ` (local port ${local.port}, not RTK Proxy port ${proxyPort})` : ` (does not point to local RTK Proxy port ${proxyPort})`}`,
        ),
        next: Lof(`通过修复入口指向 http://127.0.0.1:${proxyPort}；需先确保代理监听该端口。`, `Point it to http://127.0.0.1:${proxyPort} from the repair action; make sure the proxy listens there first.`),
      },
      true,
    );
  }

  function proxyListenSegment(nowAt: number): Segment {
    const base: Segment = {
      key: "proxyListen",
      title: Lof("RTK Proxy 监听与健康", "RTK Proxy listener & health"),
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: nowAt,
    };
    if (proxyHealthy)
      return {
        ...base,
        state: "configured",
        evidence: Lof(
          `GET http://127.0.0.1:${proxyPort}/health → service=rtk-proxy, status=ok${proxyHealthVersion ? `, version=${proxyHealthVersion}` : ""}${tools.rtkProxy.version ? `；二进制 rtk-proxy ${tools.rtkProxy.version}` : ""}`,
          `GET http://127.0.0.1:${proxyPort}/health → service=rtk-proxy, status=ok${proxyHealthVersion ? `, version=${proxyHealthVersion}` : ""}${tools.rtkProxy.version ? `; binary rtk-proxy ${tools.rtkProxy.version}` : ""}`,
        ),
      };
    if (!proxyTcp)
      return {
        ...base,
        state: "missing",
        evidence: tools.rtkProxy.path
          ? Lof(
              `127.0.0.1:${proxyPort} 未监听（连接被拒绝或超时）；已找到 rtk-proxy ${tools.rtkProxy.version || ""}。`,
              `127.0.0.1:${proxyPort} is not listening (refused or timed out); rtk-proxy ${tools.rtkProxy.version || ""} was found.`,
            )
          : Lof(
              `未找到 rtk-proxy 可执行文件，且 127.0.0.1:${proxyPort} 未监听。`,
              `rtk-proxy executable was not found and 127.0.0.1:${proxyPort} is not listening.`,
            ),
        next: Lof(
          `手动安装/启动 rtk-proxy 监听 127.0.0.1:${proxyPort} 后刷新；插件不安装、不启停服务。`,
          `Install/start rtk-proxy on 127.0.0.1:${proxyPort} manually, then refresh; the plugin never installs or toggles services.`,
        ),
      };
    return {
      ...base,
      state: "unknown",
      evidence: Lof(
        `127.0.0.1:${proxyPort} 已监听，但 GET /health 未确认为 rtk-proxy（HTTP ${proxyHealthStatus}）。`,
        `127.0.0.1:${proxyPort} is listening, but GET /health did not identify rtk-proxy (HTTP ${proxyHealthStatus}).`,
      ),
      next: Lof("确认该端口未被其他程序占用后刷新。", "Make sure no other program occupies this port, then refresh."),
    };
  }

  function proxyUpstreamSegment(nowAt: number): Segment {
    const base: Segment = {
      key: "proxyUpstream",
      title: Lof("Anthropic 上游 → CC Switch", "Anthropic upstream → CC Switch"),
      state: "unknown",
      evidence: Lof("", ""),
      checkedAt: nowAt,
    };
    if (!proxyHealthy)
      return {
        ...base,
        evidence: Lof("RTK Proxy 未健康运行，无法读取 /admin/settings 的 anthropic_upstream。", "RTK Proxy is not healthy; cannot read anthropic_upstream from /admin/settings."),
        next: Lof("启动/修复 RTK Proxy 后刷新。", "Start/fix RTK Proxy, then refresh."),
      };
    if (!adminRead)
      return {
        ...base,
        evidence: Lof("GET /admin/settings 未返回可解析的 JSON，无法确认上游。", "GET /admin/settings returned no parseable JSON; upstream is unconfirmed."),
        next: Lof("手动核对 RTK Proxy 设置后刷新。", "Check the RTK Proxy settings manually, then refresh."),
      };
    const up = adminUpstream.trim();
    if (!up)
      return {
        ...base,
        state: "missing",
        evidence: Lof("RTK Proxy 未设置 anthropic_upstream。", "RTK Proxy has no anthropic_upstream."),
        next: Lof(`在 RTK Proxy 设置中指向 CC Switch 本地端口 ${ccPort}；插件不修改代理配置。`, `Point it to the local CC Switch port ${ccPort} in RTK Proxy settings; the plugin does not change proxy config.`),
      };
    const local = parseLocalUrl(up);
    if (local)
      return {
        ...base,
        state: "configured",
        evidence: Lof(
          `anthropic_upstream = ${up}（本地端口 ${local.port}${local.port === 15721 ? "，CC Switch 默认" : ""}）`,
          `anthropic_upstream = ${up} (local port ${local.port}${local.port === 15721 ? ", CC Switch default" : ""})`,
        ),
      };
    return {
      ...base,
      state: "missing",
      evidence: Lof(
        `anthropic_upstream = ${up}（不是本地 CC Switch 端口 ${ccPort}）`,
        `anthropic_upstream = ${up} (not local CC Switch port ${ccPort})`,
      ),
      next: Lof(`在 RTK Proxy 设置中将 Anthropic 上游指向 CC Switch 本地端口 ${ccPort}。`, `Point the RTK Proxy Anthropic upstream to local CC Switch port ${ccPort}.`),
    };
  }

  function ccListenSegment(liveKey: "claude" | "codex", nowAt: number, label: L): Segment {
    const base: Segment = {
      key: "ccListen",
      title: label,
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: nowAt,
    };
    if (!ccTcp)
      return {
        ...base,
        evidence: Lof(
          `TCP 127.0.0.1:${ccPort} 未监听${ccPort === 15721 ? "（CC Switch 默认 15721）" : `（推导的 CC Switch 端口 ${ccPort}）`}。`,
          `TCP 127.0.0.1:${ccPort} is not listening${ccPort === 15721 ? " (CC Switch default 15721)" : ` (derived CC Switch port ${ccPort})`}.`,
        ),
        next: Lof(
          `启动 CC Switch 并确认其本地代理端口为 ${ccPort}；插件不启停服务、不改端口。`,
          `Start CC Switch and confirm its local proxy port is ${ccPort}; the plugin never toggles services or changes ports.`,
        ),
      };
    const live = ccLive[liveKey];
    if (live && (live.mode !== "proxy" || live.attached === false))
      return {
        ...base,
        state: "unknown",
        evidence: Lof(
          `TCP 127.0.0.1:${ccPort} 可连接；但 CC Switch live-state 显示 ${liveKey} mode=${live.mode}${live.attached === false ? "、attached=false" : ""}，与代理链路不符。`,
          `TCP 127.0.0.1:${ccPort} is reachable; but CC Switch live-state shows ${liveKey} mode=${live.mode}${live.attached === false ? ", attached=false" : ""}, inconsistent with the proxy chain.`,
        ),
        next: Lof(`在 CC Switch 中为 ${liveKey} 启用代理路由后刷新。`, `Enable proxy routing for ${liveKey} in CC Switch, then refresh.`),
      };
    const liveNote = live && live.mode === "proxy" && live.attached === true
      ? Lof(`；live-state: ${liveKey} mode=proxy、attached=true`, `; live-state: ${liveKey} mode=proxy, attached=true`)
      : Lof("", "");
    return {
      ...base,
      state: "configured",
      evidence: Lof(
        `TCP 127.0.0.1:${ccPort} 可连接${ccPort === 15721 ? "（默认端口）" : ""}${liveNote.zh}`,
        `TCP 127.0.0.1:${ccPort} is reachable${ccPort === 15721 ? " (default port)" : ""}${liveNote.en}`,
      ),
    };
  }

  // ---------- Claude ----------
  const claudeSegments: Segment[] = [
    interception("claude", checks.claude, now),
    runtimeSegment("runtime", Lof("Claude Code CLI", "Claude Code CLI"), tools.claude, env, now, {
      name: "claude",
      missingNext: Lof("安装 Claude Code 并确保 claude 在 PATH 中。", "Install Claude Code and make sure claude is on PATH."),
    }),
    rtkCliSegment(now),
    claudeHookSegment("pre", now),
    claudeHookSegment("post", now),
    claudeBaseSegment(now),
    proxyListenSegment(now),
    proxyUpstreamSegment(now),
    ccListenSegment("claude", now, Lof("CC Switch 监听（Claude 路由）", "CC Switch listener (Claude route)")),
  ];
  guardActions(claudeSegments, checks.claude);
  const claudeReport: AgentReport = {
    id: "claude",
    name: "Claude Code",
    state: aggregate(claudeSegments),
    version: tools.claude.version,
    bin: displayPath(env, tools.claude.path),
    configPath: displayPath(env, claudeCtx.path),
    statusLine: statusLine(claudeSegments),
    segments: claudeSegments,
    checkedAt: now,
  };

  // ---------- Codex ----------
  const codexHookSegments: Segment[] = [];
  {
    const key = "preHook";
    const title = Lof("PreToolUse 命令改写 Hook", "PreToolUse rewrite hook");
    const restore = restoreHookAction("codex", undefined);
    const withRestore = (seg: Segment): Segment => {
      if (!restore) return seg;
      return { ...seg, actions: [...(seg.actions ?? []), restore] };
    };
    const base: Segment = { key, title, state: "missing", evidence: Lof("", ""), checkedAt: now };
    if (codexConfig.problem)
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "failed",
          evidence: Lof(`无法安全读取 ~/.codex 配置：${codexConfig.problem}。`, `Cannot safely read ~/.codex config: ${codexConfig.problem}.`),
          next: Lof("先手动修正文件权限或类型后刷新。", "Fix file permissions or type manually, then refresh."),
        }),
      );
    else if (!codexHooksRead.exists)
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "missing",
          evidence: Lof("未找到 ~/.codex/hooks.json。", "~/.codex/hooks.json was not found."),
          next: Lof("通过修复入口注册 PreToolUse，然后重启 Codex 并确认信任提示。", "Register PreToolUse from the repair action, then restart Codex and confirm any trust prompt."),
          actions: [applyHookAction("codex", undefined, false)],
        }),
      );
    else if (codexHooksRead.problem)
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "failed",
          evidence: Lof(`无法安全读取 ~/.codex/hooks.json：${codexHooksRead.detail ?? codexHooksRead.problem}。`, `Cannot safely read ~/.codex/hooks.json: ${codexHooksRead.detail ?? codexHooksRead.problem}.`),
        }),
      );
    else if (!codexHooksParsed || !codexHooksParsed.ok || !isPlainObject(codexHooksParsed.value))
      codexHookSegments.push(
        withRestore({
          ...base,
          state: "failed",
          evidence: Lof(
            `hooks.json 解析失败：${codexHooksParsed && !codexHooksParsed.ok ? codexHooksParsed.error : "根节点不是对象"}。`,
            `hooks.json failed to parse: ${codexHooksParsed && !codexHooksParsed.ok ? codexHooksParsed.error : "root is not an object"}.`,
          ),
          next: Lof("先手动修正 hooks.json 后刷新。", "Fix hooks.json manually, then refresh."),
        }),
      );
    else {
      if (checks.codex.disabled)
        codexHookSegments.push(
          withRestore({
            ...base,
            state: "missing",
            evidence: Lof("hooks.json 或 config.toml 已全局停用 Hook。", "Hooks are disabled in hooks.json or config.toml."),
            next: Lof("手动移除停用标志后重启 Codex；插件不改这两个标志。", "Remove the disable flag manually and restart Codex; the plugin never changes these flags."),
          }),
        );
      else {
        const scan = scanRtkHooks("PreToolUse", "codex");
        const trustNote =
          codexConfig.read.exists && !codexConfig.read.problem && /hooks\.state/i.test(codexConfig.read.raw) && /pre_tool_use/i.test(codexConfig.read.raw)
            ? ""
            : codexConfig.read.exists
              ? "；config.toml 未见 pre_tool_use 的 hooks.state 信任记录，首次运行可能要求确认"
              : "";
        const trustNoteEn =
          codexConfig.read.exists && !codexConfig.read.problem && /hooks\.state/i.test(codexConfig.read.raw) && /pre_tool_use/i.test(codexConfig.read.raw)
            ? ""
            : codexConfig.read.exists
              ? "; config.toml has no hooks.state trust record for pre_tool_use; Codex may ask for confirmation on first run"
              : "";
        if (scan.error)
          codexHookSegments.push(
            withRestore({
              ...base,
              state: "failed",
              evidence: scan.error,
              next: Lof("先手动修正 hooks.json 结构后刷新。", "Fix the hooks.json structure manually, then refresh."),
            }),
          );
        else if (!scan.entries.length)
          codexHookSegments.push(
            withRestore({
              ...base,
              state: "missing",
              evidence: Lof(
                `hooks.PreToolUse 未启用 rtk hook codex${trustNote}。`,
                `hooks.PreToolUse has no enabled rtk hook codex registration${trustNoteEn}.`,
              ),
              next: Lof("通过修复入口注册，然后重启 Codex 并确认信任提示。", "Register from the repair action, then restart Codex and confirm trust."),
              actions: [applyHookAction("codex", undefined, false)],
            }),
          );
        else {
          const first = scan.entries[0];
          const pathInfo = hookCommandInfo(first.token, tools.rtk.path);
          const notes: string[] = [];
          const notesEn: string[] = [];
          if (!pathInfo.ok) {
            notes.push(pathInfo.note.zh);
            notesEn.push(pathInfo.note.en);
          }
          if (!first.matcherOk) {
            notes.push(`matcher=${first.matcher ?? "(未设置)"} 未覆盖 Bash`);
            notesEn.push(`matcher=${first.matcher ?? "(unset)"} does not cover Bash`);
          }
          if (scan.entries.length > 1) {
            notes.push(`检测到 ${scan.entries.length} 条重复注册`);
            notesEn.push(`${scan.entries.length} duplicate registrations detected`);
          }
          if (!pathInfo.ok || !first.matcherOk)
            codexHookSegments.push(
              withRestore({
                ...base,
                state: pathInfo.state ?? "unknown",
                evidence: Lof(
                  `hooks.PreToolUse 已发现 RTK 条目，但：${notes.join("；")}${trustNote}。`,
                  `An RTK entry exists in hooks.PreToolUse, but: ${notesEn.join("; ")}${trustNoteEn}.`,
                ),
                next: Lof("用修复入口替换为规范条目后重启 Codex。", "Replace it with the canonical entry from the repair action, then restart Codex."),
                actions: [applyHookAction("codex", undefined, true)],
              }),
            );
          else
            codexHookSegments.push(
              withRestore({
                ...base,
                state: "configured",
                evidence: Lof(
                  `hooks.PreToolUse · matcher=${first.matcher ?? "(未设置)"} · ${first.command}${notes.length ? "；" + notes.join("；") : ""}${trustNote}`,
                  `hooks.PreToolUse · matcher=${first.matcher ?? "(unset)"} · ${first.command}${notesEn.length ? "; " + notesEn.join("; ") : ""}${trustNoteEn}`,
                ),
                ...(scan.entries.length > 1
                  ? {
                      next: Lof("存在重复注册，可用修复入口归一化后重启 Codex。", "Duplicates exist; normalize them from the repair action and restart Codex."),
                      actions: [applyHookAction("codex", undefined, true)],
                    }
                  : {}),
              }),
            );
        }
      }
    }
  }

  // Codex route segment
  let codexRouteSeg: Segment;
  {
    const base: Segment = {
      key: "route",
      title: Lof("CC Switch 路由（config.toml）", "CC Switch route (config.toml)"),
      state: "missing",
      evidence: Lof("", ""),
      checkedAt: now,
    };
    if (codexRoute.problem)
      codexRouteSeg = {
        ...base,
        state: "failed",
        evidence: Lof(`无法安全读取 ~/.codex/config.toml：${codexRoute.problem}。`, `Cannot safely read ~/.codex/config.toml: ${codexRoute.problem}.`),
        next: Lof("先手动修正文件权限或类型后刷新。", "Fix file permissions or type manually, then refresh."),
      };
    else if (!codexRoute.read.exists)
      codexRouteSeg = {
        ...base,
        evidence: Lof("未找到 ~/.codex/config.toml。", "~/.codex/config.toml was not found."),
        next: Lof("在 CC Switch 中为 Codex 启用本地代理路由；插件不改写 Codex 路由。", "Enable local proxy routing for Codex in CC Switch; the plugin does not rewrite Codex routes."),
      };
    else if (!codexRoute.route)
      codexRouteSeg = {
        ...base,
        evidence: Lof(
          "config.toml 未找到 model_provider → base_url、openai_base_url 或唯一的 model_providers.*.base_url。",
          "config.toml has no model_provider → base_url, openai_base_url, or single model_providers.*.base_url.",
        ),
        next: Lof("在 CC Switch 中为 Codex 启用本地代理路由后刷新。", "Enable local proxy routing for Codex in CC Switch, then refresh."),
      };
    else {
      const rt = codexRoute.route;
      if (rt.localPort === null)
        codexRouteSeg = {
          ...base,
          evidence: Lof(
            `${rt.source} = ${rt.baseUrl}（不是本地 CC Switch 路由）`,
            `${rt.source} = ${rt.baseUrl} (not a local CC Switch route)`,
          ),
          next: Lof(`在 CC Switch 中为 Codex 启用本地代理路由（默认端口 ${ccPort}）；插件不改写。`, `Enable local proxy routing for Codex in CC Switch (default port ${ccPort}); the plugin does not rewrite it.`),
        };
      else if (rt.localPort === proxyPort && proxyPort !== ccPort)
        codexRouteSeg = {
          ...base,
          evidence: Lof(
            `${rt.source} = ${rt.baseUrl}（指向 RTK Proxy 端口 ${proxyPort}，Codex 应直连 CC Switch）`,
            `${rt.source} = ${rt.baseUrl} (points to RTK Proxy port ${proxyPort}; Codex should use CC Switch directly)`,
          ),
          next: Lof(`改为 CC Switch 本地端口 ${ccPort}（如通过 CC Switch 启用路由）；插件不改写 Codex 路由。`, `Change it to local CC Switch port ${ccPort} (e.g. enable routing in CC Switch); the plugin does not rewrite Codex routes.`),
        };
      else if (rt.localPort !== ccPort)
        codexRouteSeg = {
          ...base,
          evidence: Lof(
            `${rt.source} = ${rt.baseUrl}（本地端口 ${rt.localPort}，与 CC Switch 端口 ${ccPort} 不一致）`,
            `${rt.source} = ${rt.baseUrl} (local port ${rt.localPort}, differs from CC Switch port ${ccPort})`,
          ),
          next: Lof("核对 CC Switch 实际端口后刷新。", "Check the actual CC Switch port, then refresh."),
        };
      else {
        const live = ccLive.codex;
        if (live && (live.mode !== "proxy" || live.attached === false))
          codexRouteSeg = {
            ...base,
            state: "unknown",
            evidence: Lof(
              `${rt.source} = ${rt.baseUrl}；但 CC Switch live-state 显示 codex mode=${live.mode}${live.attached === false ? "、attached=false" : ""}，与代理路由不符。`,
              `${rt.source} = ${rt.baseUrl}; but CC Switch live-state shows codex mode=${live.mode}${live.attached === false ? ", attached=false" : ""}, inconsistent with proxy routing.`,
            ),
            next: Lof("在 CC Switch 中为 Codex 启用代理路由后刷新。", "Enable proxy routing for Codex in CC Switch, then refresh."),
          };
        else
          codexRouteSeg = {
            ...base,
            state: "configured",
            evidence: Lof(
              `${rt.source} = ${rt.baseUrl}（指向本地 CC Switch 端口 ${ccPort}）${live && live.mode === "proxy" ? "；live-state: codex mode=proxy" + (live.attached === true ? "、attached=true" : "") : ""}`,
              `${rt.source} = ${rt.baseUrl} (points to local CC Switch port ${ccPort})${live && live.mode === "proxy" ? "; live-state: codex mode=proxy" + (live.attached === true ? ", attached=true" : "") : ""}`,
            ),
          };
      }
    }
  }

  const codexSegments: Segment[] = [
    interception("codex", checks.codex, now),
    runtimeSegment("runtime", Lof("Codex CLI", "Codex CLI"), tools.codex, env, now, {
      name: "codex",
      missingState: codexConfig.read.exists ? "unknown" : "missing",
      missingEvidence: codexConfig.read.exists
        ? Lof(
            "未在 PATH 或常见目录找到 codex 可执行文件（可能由 Orca 内置提供），无法读取版本。",
            "codex executable not found in PATH or common directories (it may be bundled with Orca); version unavailable.",
          )
        : Lof("未找到 Codex CLI 可执行文件。", "Codex CLI executable was not found."),
      missingNext: Lof(
        "如需核验版本，将 codex 加入 PATH 后刷新；不影响其余配置段。",
        "To verify the version, put codex on PATH and refresh; other config segments are unaffected.",
      ),
    }),
    rtkCliSegment(now),
    ...codexHookSegments,
    codexRouteSeg,
    ccListenSegment("codex", now, Lof("CC Switch 监听（Codex 路由）", "CC Switch listener (Codex route)")),
  ];
  guardActions(codexSegments, checks.codex);
  const codexReport: AgentReport = {
    id: "codex",
    name: "Codex",
    state: aggregate(codexSegments),
    version: tools.codex.version,
    bin: displayPath(env, tools.codex.path),
    configPath: displayPath(env, codexHooksPath),
    statusLine: statusLine(codexSegments),
    segments: codexSegments,
    checkedAt: now,
  };

  // ---------- OpenCode ----------
  const opencodeSegments: Segment[] = [interception("opencode", opencodeCtx, now)];
  {
    const rt = runtimeSegment("runtime", Lof("OpenCode CLI（v2）", "OpenCode CLI (v2)"), tools.opencode, env, now, {
      name: "opencode",
      missingNext: Lof("安装 OpenCode v2 并确保 opencode 在 PATH 中。", "Install OpenCode v2 and make sure opencode is on PATH."),
    });
    if (tools.opencode.semver && tools.opencode.semver.major < 2)
      opencodeSegments.push({
        ...rt,
        state: "outdated",
        evidence: Lof(
          `OpenCode ${tools.opencode.version}（检测到 v${tools.opencode.semver.major}，目标为 v2）。`,
          `OpenCode ${tools.opencode.version} (detected v${tools.opencode.semver.major}; v2 is required).`,
        ),
        next: Lof("升级到 OpenCode v2 后刷新。", "Upgrade to OpenCode v2, then refresh."),
      });
    else opencodeSegments.push(rt);

    // ecotokens CLI
    if (!tools.ecotokens.path)
      opencodeSegments.push({
        key: "ecotokensCli",
        title: Lof("ecotokens CLI", "ecotokens CLI"),
        state: "missing",
        evidence: Lof("未找到 ecotokens 可执行文件。", "ecotokens executable was not found."),
        next: Lof("安装 ecotokens 并确保其在 PATH 中。", "Install ecotokens and make sure it is on PATH."),
        checkedAt: now,
      });
    else if (!tools.ecotokens.semver)
      opencodeSegments.push({
        key: "ecotokensCli",
        title: Lof("ecotokens CLI", "ecotokens CLI"),
        state: "failed",
        evidence: Lof(
          `ecotokens --version 无法读取：${versionErrText(tools.ecotokens, "zh")}。`,
          `ecotokens --version could not be read: ${versionErrText(tools.ecotokens, "en")}.`,
        ),
        next: Lof("手动运行 ecotokens --version 核对后刷新。", "Run ecotokens --version manually, then refresh."),
        checkedAt: now,
      });
    else
      opencodeSegments.push({
        key: "ecotokensCli",
        title: Lof("ecotokens CLI", "ecotokens CLI"),
        state: "configured",
        evidence: Lof(
          `ecotokens ${tools.ecotokens.version} · ${displayPath(env, tools.ecotokens.path)}`,
          `ecotokens ${tools.ecotokens.version} · ${displayPath(env, tools.ecotokens.path)}`,
        ),
        checkedAt: now,
      });

    // doctor
    {
      const base: Segment = {
        key: "diagnostics",
        title: Lof("ecotokens 原生诊断（doctor --json）", "ecotokens native diagnostics (doctor --json)"),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now,
      };
      if (!tools.ecotokens.path)
        opencodeSegments.push({
          ...base,
          evidence: Lof("未找到 ecotokens，无法运行 doctor --json。", "ecotokens was not found; doctor --json cannot run."),
          next: Lof("安装 ecotokens 后刷新。", "Install ecotokens, then refresh."),
        });
      else {
        const r = await exec(tools.ecotokens.path, ["doctor", "--json"], { timeoutMs: 6000 });
        const parseDoctor = (text: string) => {
          try {
            return JSON.parse(text.trim());
          } catch {
            return null;
          }
        };
        const j = parseDoctor(r.stdout || "");
        if (r.error === "timeout")
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof("ecotokens doctor --json 超时（6000 ms）。", "ecotokens doctor --json timed out after 6000 ms."),
            next: Lof("手动运行 ecotokens doctor --json 核对后刷新。", "Run ecotokens doctor --json manually, then refresh."),
          });
        else if (!j || typeof j !== "object" || Array.isArray(j))
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence:
              r.error === "spawn"
                ? Lof("无法执行 ecotokens doctor。", "Could not execute ecotokens doctor.")
                : r.code !== 0
                  ? Lof(`ecotokens doctor 退出码 ${r.code ?? "未知"}，且输出不是有效 JSON。`, `ecotokens doctor exited with code ${r.code ?? "unknown"} and output is not valid JSON.`)
                  : Lof("ecotokens doctor --json 输出不是有效 JSON。", "ecotokens doctor --json output is not valid JSON."),
            next: Lof("手动运行 ecotokens doctor --json 核对后刷新。", "Run ecotokens doctor --json manually, then refresh."),
          });
        else if (j.ok !== true) {
          const checks = Array.isArray(j.checks) ? j.checks : [];
          const bad = checks.filter(
            (c: any) => c && typeof c === "object" && typeof c.status === "string" && !["ok", "warning"].includes(c.status),
          );
          const badNames = bad
            .map((c: any) => `${typeof c.name === "string" ? c.name : "check"}=${c.status}${typeof c.message === "string" ? " (" + firstLine(c.message, 80) + ")" : ""}`)
            .slice(0, 4);
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof(
              `doctor ok=false${badNames.length ? `；失败项：${badNames.join("；")}` : "；未列出具体失败项"}`,
              `doctor ok=false${badNames.length ? `; failing checks: ${badNames.join("; ")}` : "; no specific failing checks listed"}`,
            ),
            next: Lof("按 ecotokens doctor 提示修复后刷新。", "Fix what ecotokens doctor reports, then refresh."),
          });
        } else {
          const checks: any[] = Array.isArray(j.checks) ? j.checks : [];
          const okN = checks.filter((c) => c?.status === "ok").length;
          const warnN = checks.filter((c) => c?.status === "warning").length;
          const oc = checks.find((c) => c && typeof c.name === "string" && /opencode/i.test(c.name));
          const ocText = oc
            ? `；OpenCode setup: ${oc.status}${typeof oc.message === "string" ? " - " + firstLine(oc.message, 90) : ""}`
            : "；未包含 OpenCode 专项检查";
          const ocTextEn = oc
            ? `; OpenCode setup: ${oc.status}${typeof oc.message === "string" ? " - " + firstLine(oc.message, 90) : ""}`
            : "; no OpenCode-specific check included";
          opencodeSegments.push({
            ...base,
            state: "configured",
            evidence: Lof(
              `doctor ok=true；ok=${okN} · warning=${warnN}${ocText}`,
              `doctor ok=true; ok=${okN} · warning=${warnN}${ocTextEn}`,
            ),
            ...(warnN > 0
              ? { next: Lof(`有 ${warnN} 项 warning，可手动运行 ecotokens doctor 查看详情。`, `${warnN} warning(s); run ecotokens doctor manually for details.`) }
              : {}),
          });
        }
      }
    }

    // auth plugin
    {
      const base: Segment = {
        key: "authPlugin",
        title: Lof("WorkBuddy 授权插件", "WorkBuddy auth plugin"),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now,
      };
      const name = "@magpie-community/opencode-workbuddy-auth";
      const found = opencodeCtx.plugins.some((p) => /@magpie-community\/opencode-workbuddy-auth/.test(p) || /(?:^|\/)opencode-workbuddy-auth(?:$|@|\/)/.test(p));
      if (found)
        opencodeSegments.push({
          ...base,
          state: "configured",
          evidence: Lof(
            `opencode 配置 plugins 包含 ${name}。`,
            `opencode config plugins includes ${name}.`,
          ),
        });
      else if (!opencodeCtx.configPathExists)
        opencodeSegments.push({
          ...base,
          evidence: Lof(
            "未找到 opencode.json / opencode.jsonc，无法确认授权插件。",
            "opencode.json / opencode.jsonc was not found; auth plugin is unconfirmed.",
          ),
          next: Lof(`在 OpenCode 配置的 plugins 中添加 ${name}（插件不自动改配置）。`, `Add ${name} to plugins in the OpenCode config (the plugin never edits config automatically).`),
        });
      else if (opencodeCtx.problem)
        opencodeSegments.push({
          ...base,
          state: "failed",
          evidence: Lof("无法检查 " + opencodeCtx.problem, "Cannot inspect " + opencodeCtx.problem),
          next: Lof("先手动修正 OpenCode 配置后刷新。", "Fix the OpenCode config manually, then refresh."),
        });
      else
        opencodeSegments.push({
          ...base,
          evidence: Lof(
            `opencode 配置 plugins 未包含 ${name}。`,
            `opencode config plugins does not include ${name}.`,
          ),
          next: Lof(`在 OpenCode 配置的 plugins 中添加 ${name}（插件不自动改配置）。`, `Add ${name} to plugins in the OpenCode config (the plugin never edits config automatically).`),
        });
    }

    // auth records
    {
      const base: Segment = {
        key: "authRecords",
        title: Lof("WorkBuddy 授权记录（opencode auth list）", "WorkBuddy auth records (opencode auth list)"),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now,
      };
      if (!tools.opencode.path)
        opencodeSegments.push({
          ...base,
          evidence: Lof("未找到 opencode，无法读取授权记录。", "opencode was not found; auth records cannot be read."),
          next: Lof("安装 OpenCode 并确保 opencode 在 PATH 中。", "Install OpenCode and make sure opencode is on PATH."),
        });
      else {
        const r = await exec(tools.opencode.path, ["auth", "list"], { timeoutMs: 5000 });
        if (r.error === "timeout")
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof("opencode auth list 超时（5000 ms）。", "opencode auth list timed out after 5000 ms."),
            next: Lof("手动运行 opencode auth list 核对后刷新。", "Run opencode auth list manually, then refresh."),
          });
        else if (r.error === "spawn" || r.code !== 0)
          opencodeSegments.push({
            ...base,
            state: "failed",
            evidence: Lof(
              `opencode auth list 执行失败（${r.error === "spawn" ? "无法执行" : "退出码 " + String(r.code)}）。`,
              `opencode auth list failed (${r.error === "spawn" ? "could not execute" : "exit code " + String(r.code)}).`,
            ),
            next: Lof("手动运行 opencode auth list 核对后刷新。", "Run opencode auth list manually, then refresh."),
          });
        else {
          const text = r.stdout || "";
          const lines = text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (!lines.length)
            opencodeSegments.push({
              ...base,
              state: "unknown",
              evidence: Lof("opencode auth list 输出为空，无法识别授权记录。", "opencode auth list output is empty; auth records could not be recognized."),
              next: Lof("手动运行 opencode auth list 核对后刷新。", "Run opencode auth list manually, then refresh."),
            });
          else {
            const storedWb = lines.filter((l) => /workbuddy/i.test(l) && /\bstored\b/i.test(l)).length;
            const anyWb = lines.some((l) => /workbuddy/i.test(l));
            const anyStored = lines.some((l) => /\bstored\b/i.test(l));
            if (storedWb > 0)
              opencodeSegments.push({
                ...base,
                state: "configured",
                evidence: Lof(
                  `open stored 中匹配 WorkBuddy 的记录：${storedWb} 条。仅统计已存记录数，不推断有效账号、额度、签到或轮转。`,
                  `Matching stored WorkBuddy records: ${storedWb}. Only the stored record count is shown; no account validity, quota, check-in or rotation is inferred.`,
                ),
              });
            else if (anyWb)
              opencodeSegments.push({
                ...base,
                state: "unknown",
                evidence: Lof(
                  "输出包含 WorkBuddy 字样，但没有可识别的 stored 记录行，格式无法确认。",
                  "Output mentions WorkBuddy but has no recognizable stored record lines; format unconfirmed.",
                ),
                next: Lof("手动运行 opencode auth list 核对格式后刷新；插件不解析凭据内容。", "Run opencode auth list manually to check the format, then refresh; the plugin never parses credential contents."),
              });
            else if (anyStored)
              opencodeSegments.push({
                ...base,
                evidence: Lof(
                  "匹配 WorkBuddy 的已存记录：0 条（存在其他 provider 的 stored 记录）。",
                  "Matching stored WorkBuddy records: 0 (other providers have stored records).",
                ),
                next: Lof("在 OpenCode 中完成 WorkBuddy 授权后刷新。", "Authorize WorkBuddy in OpenCode, then refresh."),
              });
            else
              opencodeSegments.push({
                ...base,
                evidence: Lof(
                  "匹配 WorkBuddy 的已存记录：0 条。",
                  "Matching stored WorkBuddy records: 0.",
                ),
                next: Lof("在 OpenCode 中完成 WorkBuddy 授权后刷新。", "Authorize WorkBuddy in OpenCode, then refresh."),
              });
          }
        }
      }
    }

    // Plugin runtime load state: a plugin file on disk can exist while OpenCode
    // rejects it at startup (e.g. an API change). `opencode plugin list` prints
    // "-" in the ID column for such plugins, so verify the ecotokens row loads.
    // A V1 file and a V2 shim can coexist briefly after `ecotokens install`
    // rewrites plugins/ecotokens.ts: prefer the loaded real-ID row over the
    // stale "-" row and point at the sync command.
    if (tools.opencode.path && opencodeCtx.entries.some((e) => e.backend === "EcoTokens")) {
      const listBase: Segment = {
        key: "pluginLoad",
        title: Lof(
          "OpenCode 插件加载状态（opencode plugin list）",
          "OpenCode plugin load state (opencode plugin list)",
        ),
        state: "missing",
        evidence: Lof("", ""),
        checkedAt: now,
      };
      const rl = await exec(tools.opencode.path, ["plugin", "list"], { timeoutMs: 8000 });
      if (rl.error === "timeout")
        opencodeSegments.push({
          ...listBase,
          state: "unknown",
          evidence: Lof(
            "opencode plugin list 超时（8000 ms），无法验证插件是否被 OpenCode 加载。",
            "opencode plugin list timed out after 8000 ms; cannot verify that OpenCode loaded the plugin.",
          ),
          next: Lof(
            "手动运行 opencode plugin list，确认 ecotokens 插件的 ID 不是“-”。",
            'Run opencode plugin list manually and confirm the ecotokens plugin ID is not "-".',
          ),
        });
      else if (rl.error === "spawn" || rl.code !== 0)
        opencodeSegments.push({
          ...listBase,
          state: "unknown",
          evidence: Lof(
            `opencode plugin list 执行失败（${rl.error === "spawn" ? "无法执行" : "退出码 " + String(rl.code)}），无法验证插件是否被 OpenCode 加载。`,
            `opencode plugin list failed (${rl.error === "spawn" ? "could not execute" : "exit code " + String(rl.code)}); cannot verify that OpenCode loaded the plugin.`,
          ),
          next: Lof(
            "手动运行 opencode plugin list，确认 ecotokens 插件的 ID 不是“-”。",
            'Run opencode plugin list manually and confirm the ecotokens plugin ID is not "-".',
          ),
        });
      else {
        // Table rows: "<ID> <VERSION> <SOURCE…>"; only the trailing SOURCE
        // column may contain spaces, so the first two tokens are safe.
        type PluginRow = { id: string; version: string; source: string };
        const ecoRows: PluginRow[] = [];
        for (const line of (rl.stdout || "").split(/\r?\n/)) {
          const parts = line.trim().split(/\s+/);
          if (parts.length < 2 || parts[0] === "ID") continue;
          const source = parts.slice(2).join(" ");
          if (/ecotokens/i.test(source) || /ecotokens/i.test(parts[0]))
            ecoRows.push({ id: parts[0], version: parts[1], source });
        }
        const isShimRow = (row: PluginRow) =>
          /(?:^|[\\/])ecotokens-plugin\.(?:ts|js)$/i.test(row.source.trim());
        const shimConfigured = opencodeCtx.entries.some(
          (e) => e.backend === "EcoTokens" && e.shim === true,
        );
        const loadedRow =
          ecoRows.find((r) => r.id !== "-" && isShimRow(r)) ??
          ecoRows.find((r) => r.id !== "-");
        const failedRows = ecoRows.filter((r) => r.id === "-");
        if (!ecoRows.length)
          opencodeSegments.push({
            ...listBase,
            state: "unknown",
            evidence: Lof(
              "opencode plugin list 未列出 ecotokens 插件，无法确认 OpenCode 已加载它。",
              "opencode plugin list does not list the ecotokens plugin; cannot confirm OpenCode loaded it.",
            ),
            next: Lof(
              "运行 ecotokens install --target opencode（若当前 OpenCode 仍拒绝 V1 插件，改用 node ~/.config/opencode/bin/ecotokens-shim.mjs install），重启 OpenCode 后刷新。",
              "Run ecotokens install --target opencode (or node ~/.config/opencode/bin/ecotokens-shim.mjs install if this OpenCode still rejects the V1 plugin), restart OpenCode, then refresh.",
            ),
          });
        else if (!loadedRow) {
          const failed = failedRows[0];
          const failedSource = failed.source ? displayPath(env, failed.source) : failed.version;
          opencodeSegments.push({
            ...listBase,
            state: "failed",
            evidence: Lof(
              `ecotokens 插件被 OpenCode 拒绝加载（opencode plugin list 中 ID 为“-”${failedSource ? "，来源 " + failedSource : ""}）。常见原因：插件仍使用旧版 API（具名导出），而当前 OpenCode 要求 default 导出并带 id 字段。`,
              `OpenCode refused to load the ecotokens plugin (opencode plugin list shows ID "-"${failedSource ? ", source " + failedSource : ""}). Common cause: the plugin still uses the old API (named export) while this OpenCode requires a default export with an id field.`,
            ),
            next: Lof(
              "升级 ecotokens 到适配当前 OpenCode 插件 API 的版本，重新运行 ecotokens install --target opencode，或使用 V2 shim（node ~/.config/opencode/bin/ecotokens-shim.mjs install/sync），重启或重新加载 OpenCode 后刷新。",
              "Upgrade ecotokens to a version matching this OpenCode plugin API, run ecotokens install --target opencode again, or install/sync the V2 shim (node ~/.config/opencode/bin/ecotokens-shim.mjs install/sync), then restart or reload OpenCode and refresh.",
            ),
          });
        } else {
          const loadedShim = isShimRow(loadedRow) || shimConfigured;
          const loadedSource = loadedRow.source ? displayPath(env, loadedRow.source) : "";
          const loadedDetail =
            (loadedRow.version ? " · " + loadedRow.version : "") +
            (loadedSource ? " · " + loadedSource : "");
          const staleZh = failedRows.length
            ? `；另有 ${failedRows.length} 个旧 V1 插件行加载失败（ID 为“-”${failedRows[0].source ? "，来源 " + displayPath(env, failedRows[0].source) : ""}），运行 ecotokens-shim.mjs sync 可归位`
            : "";
          const staleEn = failedRows.length
            ? `; ${failedRows.length} stale V1 plugin row(s) failed to load (ID "-"${failedRows[0].source ? ", source " + displayPath(env, failedRows[0].source) : ""}); run ecotokens-shim.mjs sync to move them back`
            : "";
          opencodeSegments.push({
            ...listBase,
            state: "configured",
            evidence: Lof(
              `ecotokens 插件已由 OpenCode 加载（ID: ${loadedRow.id}${loadedDetail}${loadedShim ? "，V2 shim 适配层" : ""}）${staleZh}。`,
              `OpenCode loaded the ecotokens plugin (ID: ${loadedRow.id}${loadedDetail}${loadedShim ? ", V2 shim adapter" : ""})${staleEn}.`,
            ),
            ...(failedRows.length
              ? {
                  next: Lof(
                    "运行 node ~/.config/opencode/bin/ecotokens-shim.mjs sync 把重装写入的 ecotokens.ts 归位，再重新加载 OpenCode 后刷新。",
                    "Run node ~/.config/opencode/bin/ecotokens-shim.mjs sync to move the reinstalled ecotokens.ts back to the V1 location, reload OpenCode, then refresh.",
                  ),
                }
              : {}),
          });
        }
      }
    }
  }
  const opencodeReport: AgentReport = {
    id: "opencode",
    name: "OpenCode v2",
    state: aggregate(opencodeSegments),
    version: tools.opencode.version,
    bin: displayPath(env, tools.opencode.path),
    configPath: displayPath(env, opencodeCtx.path),
    statusLine: statusLine(opencodeSegments),
    segments: opencodeSegments,
    checkedAt: now,
  };

  return {
    env,
    tools,
    net,
    agents: [claudeReport, codexReport, opencodeReport],
    fingerprints,
    checkedAt: now,
  };
}
