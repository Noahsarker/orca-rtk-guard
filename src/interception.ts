import { readdirSync } from "node:fs";
import { join } from "node:path";
import { parse as toml } from "smol-toml";
import {
  displayPath,
  parseJsonc,
  readSafe,
  sha256,
  type EnvPaths,
} from "./env";
import type { AgentId, Segment } from "./protocol";

type HookAgent = Exclude<AgentId, "opencode">;
type Backend = "RTK" | "EcoTokens";
type Entry = {
  backend: Backend;
  event: string;
  token: string;
  matcher?: string;
  observer?: boolean;
  shim?: boolean;
  source: string;
};
export type Check = { entries: Entry[]; problem?: string; disabled?: boolean };
const object = (v: any) => v && typeof v === "object" && !Array.isArray(v);
function off(v: any) {
  if (
    !object(v) ||
    ["disabled", "enabled"].some(
      (k) => v[k] !== undefined && typeof v[k] !== "boolean",
    )
  )
    throw Error();
  return v.disabled === true || v.enabled === false;
}

// Match the invoked executable, never arbitrary arguments, comments or status text.
export function hookCommand(cmd: string, id: HookAgent) {
  const match = cmd
    .trim()
    .match(
      /^(?:exec\s+)?(?:env\s+)?(?:\w+=\S+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s'"]+))\s+(.+)$/,
    );
  if (!match) return;
  const token = match[1] || match[2] || match[3];
  const name = token.split("/").pop();
  // RTK Manager's Perl observer forwards stdin to "$bin hook $agent".
  // Count it as RTK evidence, but never claim ownership of the wrapper.
  if (name === "perl") {
    const observer = match[4].match(
      /^["']?[^"']*\/RTK Manager\/observe-[a-f0-9]+\.pl["']?\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+(claude|codex)\s+[a-f0-9]{32}$/,
    );
    if (observer && observer[4] === id) {
      const binary = observer[1] || observer[2] || observer[3];
      if (/(?:^|\/)rtk$/.test(binary))
        return { backend: "RTK" as const, token: binary, observer: true };
    }
  }
  const args = match[4].trim().split(/\s+/);
  if (name === "rtk" && args[0] === "hook" && args[1] === id)
    return { backend: "RTK" as const, token };
  const suffix = id === "codex" ? "-codex" : "";
  if (
    name === "ecotokens" &&
    ["hook" + suffix, "hook-post" + suffix].includes(args[0])
  )
    return { backend: "EcoTokens" as const, token };
}

export function checkHooks(env: EnvPaths, id: HookAgent, raw?: string): Check {
  const path =
    id === "claude"
      ? join(env.claudeDir, "settings.json")
      : join(env.codexDir, "hooks.json");
  let source = displayPath(env, path);
  const entries: Entry[] = [];
  try {
    if (raw === undefined) {
      const file = readSafe(path);
      if (file.problem) throw Error();
      raw = file.exists ? file.raw : "{}";
    }
    const parsed = parseJsonc(raw);
    if (!parsed.ok || !object(parsed.value)) throw Error();
    const doc = parsed.value;
    if (
      doc.disableAllHooks !== undefined &&
      typeof doc.disableAllHooks !== "boolean"
    )
      throw Error();
    if (doc.disableAllHooks || (doc.hooks !== undefined && off(doc.hooks)))
      return { entries, disabled: true };
    let states: any = {};
    if (id === "codex") {
      const cfg = readSafe(join(env.codexDir, "config.toml"));
      source = displayPath(env, cfg.path);
      if (cfg.problem) throw Error();
      const config: any = toml(cfg.raw);
      if (
        config.features?.hooks === false ||
        config.features?.codex_hooks === false
      )
        return { entries, disabled: true };
      states = config.hooks?.state ?? {};
      if (!object(states)) throw Error();
      source = displayPath(env, path);
    }
    for (const event of ["PreToolUse", "PostToolUse"]) {
      const groups = doc.hooks?.[event];
      if (groups === undefined) continue;
      source = displayPath(env, path) + " · " + event;
      if (!Array.isArray(groups)) throw Error();
      for (const [gi, g] of groups.entries()) {
        if (off(g)) continue;
        if (
          !Array.isArray(g.hooks) ||
          (g.matcher !== undefined && typeof g.matcher !== "string")
        )
          throw Error();
        for (const [hi, h] of g.hooks.entries()) {
          const key =
            path +
            ":" +
            event.toLowerCase().replace("tooluse", "_tool_use") +
            ":" +
            gi +
            ":" +
            hi;
          if (off(h) || (Object.hasOwn(states, key) && off(states[key])))
            continue;
          if (h.type !== undefined && h.type !== "command") continue;
          if (typeof h.command !== "string" || !h.command.trim()) throw Error();
          const command = hookCommand(h.command, id);
          if (command)
            entries.push({
              ...command,
              event,
              matcher: g.matcher,
              source: source + "[" + gi + "].hooks[" + hi + "]",
            });
        }
      }
    }
    return { entries };
  } catch {
    return { entries, problem: source };
  }
}

function pluginBackend(name: string): Backend | undefined {
  const leaf = name
    .split("/")
    .pop()!
    .replace(/@.*$/, "")
    .replace(/\.(ts|js)$/i, "");
  if (/^(?:opencode[-_])?rtk(?:[-_]opencode)?(?:[-_]plugin)?$/i.test(leaf))
    return "RTK";
  if (
    /^(?:opencode[-_])?ecotokens(?:[-_]opencode)?(?:[-_]plugin)?$/i.test(leaf)
  )
    return "EcoTokens";
}

export function checkPlugins(env: EnvPaths) {
  const entries: Entry[] = [];
  const plugins: string[] = [];
  const hashes: string[] = [];
  let path = join(env.opencodeDir, "opencode.json"),
    configPathExists = false;
  let source = "";
  const add = (name: string) => {
    plugins.push(name);
    const backend = pluginBackend(name);
    if (backend)
      entries.push({ backend, event: "plugin", token: name, source });
  };
  let problem: string | undefined;
  try {
    for (const file of ["opencode.json", "opencode.jsonc"]) {
      const candidate = join(env.opencodeDir, file);
      source = displayPath(env, candidate);
      const read = readSafe(candidate);
      if (read.problem) throw Error();
      if (!read.exists) continue;
      if (!configPathExists) path = candidate;
      configPathExists = true;
      hashes.push(sha256(read.raw));
      const parsed = parseJsonc(read.raw);
      if (!parsed.ok || !object(parsed.value)) throw Error();
      for (const key of ["plugin", "plugins"]) {
        const list = parsed.value[key];
        if (list === undefined) continue;
        if (!Array.isArray(list)) throw Error();
        for (const [i, item] of list.entries()) {
          source = displayPath(env, candidate) + " · " + key + "[" + i + "]";
          if (
            Array.isArray(item) &&
            (item[1] === false || (item[1] !== undefined && off(item[1])))
          )
            continue;
          if (object(item) && off(item)) continue;
          const name = Array.isArray(item)
            ? item[0]
            : object(item)
              ? item.name
              : item;
          if (typeof name !== "string" || !name.trim()) throw Error();
          add(name);
        }
      }
    }
    for (const folder of ["plugins", "plugin"]) {
      const dir = join(env.opencodeDir, folder);
      source = displayPath(env, dir);
      let names: string[];
      try {
        names = readdirSync(dir).sort();
      } catch (e: any) {
        if (e.code === "ENOENT") continue;
        throw e;
      }
      for (const name of names) {
        if (!/\.(ts|js)$/.test(name) || !pluginBackend(name)) continue;
        const file = join(dir, name);
        source = displayPath(env, file);
        const read = readSafe(file);
        if (read.problem || !read.raw.trim()) throw Error();
        hashes.push(name, sha256(read.raw));
        const before = entries.length;
        add(name);
        if (entries.length > before && read.raw.includes("ecotokens-v2-shim"))
          entries[entries.length - 1].shim = true;
      }
    }
  } catch {
    problem = source;
  }
  return {
    entries,
    problem,
    plugins,
    path,
    configPathExists,
    hash: sha256(JSON.stringify([hashes, problem])),
  };
}

export function interception(
  id: AgentId,
  check: Check,
  checkedAt: number,
): Segment {
  const expected = id === "opencode" ? "EcoTokens" : "RTK";
  const other = expected === "RTK" ? "EcoTokens" : "RTK";
  const active = new Set(check.entries.map((e) => e.backend));
  const conflict = active.size > 1;
  const unexpected = active.has(other);
  const evidence = check.entries
    .map(
      (e) =>
        e.backend +
        (e.observer ? " (RTK Manager)" : "") +
        (e.shim ? " (V2 shim)" : "") +
        " · " +
        e.source,
    )
    .join(" / ");
  const base = { key: "interception", checkedAt };
  if (check.problem)
    return {
      ...base,
      state: "unknown",
      title: { zh: "重复接管检查", en: "Duplicate interception check" },
      evidence: {
        zh: "无法读取或解析 " + check.problem,
        en: "Cannot read or parse " + check.problem,
      },
      next: {
        zh: "核对权限和格式，刷新后再修复。",
        en: "Check permissions and format, then refresh before repairing.",
      },
    };
  return {
    ...base,
    state: conflict
      ? "failed"
      : unexpected
        ? "missing"
        : active.size
          ? "configured"
          : "missing",
    title: conflict
      ? {
          zh: "重复接管警告 · RTK 与 EcoTokens 同时配置",
          en: "Duplicate interception · RTK and EcoTokens configured",
        }
      : { zh: "压缩接管配置", en: "Compression configuration" },
    evidence: evidence
      ? { zh: evidence, en: evidence }
      : {
          zh: "未发现启用的压缩 Hook 或插件。",
          en: "No enabled compression hook or plugin found.",
        },
    next: unexpected
      ? {
          zh:
            "请手动停用此智能体的 " +
            other +
            " 接管，仅保留 " +
            expected +
            "，重启智能体后刷新。",
          en:
            "Manually disable " +
            other +
            " for this agent. Keep only " +
            expected +
            ", restart the agent and refresh.",
        }
      : !active.size && id === "opencode"
        ? {
            zh: "确认没有 RTK 插件后，可手动运行 ecotokens install --target opencode 并重启 OpenCode。",
            en: "After confirming RTK is absent, run ecotokens install --target opencode manually and restart OpenCode.",
          }
        : undefined,
  };
}
