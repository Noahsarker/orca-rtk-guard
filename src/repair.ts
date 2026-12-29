import { checkHooks, hookCommand } from "./interception";
import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { AgentId, ErrorCode, L, PlanPreview, RepairSpec } from "./protocol";
import {
  displayPath,
  editJson,
  parseJsonc,
  readSafe,
  sha256,
  shellQuote,
  writeAtomic,
  type EnvPaths,
} from "./env";

export class PlanError extends Error {
  constructor(
    public code: ErrorCode,
    public detail?: L,
  ) {
    super(code);
  }
}

export type BackupRecord =
  | {
      kind: "hooks";
      key: string;
      path: string;
      at: number;
      label: L;
      beforeHash: string;
      afterHash: string;
      hadFile: boolean;
      eventName: string;
      hadSection: boolean;
      beforeSection: unknown;
    }
  | {
      kind: "baseUrl";
      key: string;
      path: string;
      at: number;
      label: L;
      beforeHash: string;
      afterHash: string;
      hadFile: boolean;
      hadEnv: boolean;
      hadKey: boolean;
      previous: string | null;
    };

export type PendingPlan = {
  preview: PlanPreview;
  spec: RepairSpec;
  expiresAt: number;
  commit: () => Promise<{ record?: BackupRecord; removeKey?: string }>;
};

export function backupKey(
  id: "claude" | "codex",
  target: "hook" | "baseUrl",
  event?: "pre" | "post",
) {
  if (id === "claude" && target === "hook") return `claude.hook.${event ?? "pre"}`;
  if (id === "claude" && target === "baseUrl") return "claude.baseUrl";
  return "codex.hook.pre";
}

export function backupLabel(id: "claude" | "codex", target: "hook" | "baseUrl", event?: "pre" | "post"): L {
  if (id === "claude" && target === "hook")
    return event === "post"
      ? { zh: "Claude · PostToolUse Hook 备份", en: "Claude · PostToolUse hook backup" }
      : { zh: "Claude · PreToolUse Hook 备份", en: "Claude · PreToolUse hook backup" };
  if (id === "claude") return { zh: "Claude · Base URL 备份", en: "Claude · Base URL backup" };
  return { zh: "Codex · PreToolUse Hook 备份", en: "Codex · PreToolUse hook backup" };
}

function hashState(file: { exists: boolean; raw: string }) {
  return file.exists ? sha256(file.raw) : "absent";
}

function vanish(): L {
  return { zh: "（文件不存在）", en: "(file absent)" };
}

function guardDetail() {
  return {
    zh: "文件在预览后已变化，请重新生成预览。",
    en: "The file changed after the preview was generated; generate a new preview.",
  };
}

function expiredDetail() {
  return {
    zh: "预览已超过两分钟有效期，请重新生成。",
    en: "The preview is older than two minutes; generate a new one.",
  };
}

async function restoreFile(path: string, file: { exists: boolean; raw: string }) {
  if (file.exists) writeAtomic(path, file.raw);
  else {
    try {
      fs.unlinkSync(path);
    } catch {}
  }
}

export async function buildPlan(
  spec: RepairSpec,
  ctx: { env: EnvPaths; rtkPath: string; proxyPort: number; backups: Record<string, BackupRecord> },
): Promise<PendingPlan> {
  const { env } = ctx;
  if (spec.id !== "claude" && spec.id !== "codex")
    throw new PlanError("unsupported", {
      zh: "该智能体不支持自动修复写入。",
      en: "This agent has no automated repair.",
    });
  if (spec.target === "baseUrl" && spec.id !== "claude")
    throw new PlanError("unsupported", {
      zh: "仅 Claude Code 支持 Base URL 修复。",
      en: "Only Claude Code has a Base URL repair.",
    });
  if (spec.target === "hook") {
    if (spec.id === "claude") return planHook(spec, spec.event ?? "pre", ctx);
    return planHook(spec, "pre", ctx);
  }
  if (spec.mode === "apply") return planBaseUrlApply(spec, ctx);
  return planBaseUrlRestore(spec, ctx);
}

async function planHook(
  spec: RepairSpec,
  event: "pre" | "post",
  ctx: { env: EnvPaths; rtkPath: string; backups: Record<string, BackupRecord> },
): Promise<PendingPlan> {
  const { env } = ctx;
  const id = spec.id as "claude" | "codex";
  const key = backupKey(id, "hook", id === "claude" ? event : undefined);
  const path =
    id === "claude" ? join(env.claudeDir, "settings.json") : join(env.codexDir, "hooks.json");
  const eventName = id === "claude" ? (event === "post" ? "PostToolUse" : "PreToolUse") : "PreToolUse";
  function guardHook(raw: string, restoring = false) {
    const check = checkHooks(env, id, raw);
    if (check.problem || (!restoring && check.disabled))
      throw new PlanError("unsafe", {
        zh: "无法确认 Hook 启用状态，已暂停写入。请核对 " + (check.problem ?? path),
        en: "Hook status unavailable or disabled. Check " + (check.problem ?? path),
      });
    if (!restoring && check.entries.some(e => e.observer && e.event === eventName))
      throw new PlanError("unsafe", {
        zh: "RTK Manager 已在此事件调用 RTK，请手动核对观察脚本。",
        en: "RTK Manager already invokes RTK for this event. Review the observer manually.",
      });
    if (check.entries.some(e => e.backend === "EcoTokens") &&
        (!restoring || check.entries.some(e => e.backend === "RTK")))
      throw new PlanError("unsafe", {
        zh: "此智能体已启用 EcoTokens。请手动核对接管配置，已阻止重复接管。",
        en: "EcoTokens is enabled for this agent. Review its hooks before enabling RTK.",
      });
  }
  const hookLabel: L =
    id === "claude"
      ? event === "post"
        ? { zh: "Claude · PostToolUse Hook", en: "Claude · PostToolUse hook" }
        : { zh: "Claude · PreToolUse Hook", en: "Claude · PreToolUse hook" }
      : { zh: "Codex · PreToolUse Hook", en: "Codex · PreToolUse hook" };

  if (spec.mode === "restore") {
    const record = ctx.backups[key];
    if (!record || record.kind !== "hooks" || record.path !== path || record.eventName !== eventName)
      throw new PlanError("notfound", {
        zh: "没有可用的 Hook 备份。",
        en: "No hook backup is available.",
      });
    const cur = readSafe(path);
    if (cur.problem)
      throw new PlanError("unsafe", {
        zh: `无法安全读取 ${displayPath(env, path)}：${cur.detail ?? cur.problem}`,
        en: `Cannot safely read ${displayPath(env, path)}: ${cur.detail ?? cur.problem}`,
      });
    if (!cur.exists || hashState(cur) !== record.afterHash)
      throw new PlanError("stale", {
        zh: "当前文件与上次写入结果不一致，已拒绝回滚；请手动核对。",
        en: "The current file does not match the last write; rollback refused. Review it manually.",
      });
    const parsed = parseJsonc(cur.raw);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
      throw new PlanError("format", {
        zh: `${displayPath(env, path)} 解析失败：${parsed.ok ? "根节点不是对象" : parsed.error}`,
        en: `Failed to parse ${displayPath(env, path)}: ${parsed.ok ? "root is not an object" : parsed.error}`,
      });

    let resRaw = cur.raw;
    if (!record.hadFile) {
      // The file did not exist before our write.
    } else if (record.hadSection) {
      resRaw = editJson(resRaw, ["hooks", eventName], record.beforeSection);
    } else {
      resRaw = editJson(resRaw, ["hooks", eventName], undefined);
      const after = parseJsonc(resRaw);
      if (after.ok) {
        const h = after.value?.hooks;
        if (h && typeof h === "object" && !Array.isArray(h) && Object.keys(h).length === 0)
          resRaw = editJson(resRaw, ["hooks"], undefined);
      }
    }
    if (record.hadFile) {
      const check = parseJsonc(resRaw);
      if (!check.ok)
        throw new PlanError("integrity", {
          zh: "无法构造备份对应的配置内容，已取消回滚。",
          en: "Could not construct the backed-up content; rollback cancelled.",
        });
    }
    if (record.hadFile) guardHook(resRaw, true);
    const token = randomUUID();
    const expiresAt = Date.now() + 120000;
    const preview: PlanPreview = {
      token,
      title: { zh: `恢复 ${hookLabel.zh} 上次备份`, en: `Restore last backup of ${hookLabel.en}` },
      files: [displayPath(env, path)],
      changes: [
        {
          target: { zh: `hooks.${eventName}`, en: `hooks.${eventName}` },
          before: {
            zh: `当前文件（本次写入的 ${hookLabel.zh} 条目）`,
            en: `Current file (the ${hookLabel.en} entry written by TokenPilot)`,
          },
          after: record.hadFile
            ? record.hadSection
              ? {
                  zh: `恢复为备份中的 hooks.${eventName} 内容`,
                  en: `Restore the backed-up hooks.${eventName} content`,
                }
              : {
                  zh: `移除本次注册的 hooks.${eventName} 条目`,
                  en: `Remove the hooks.${eventName} entry added by TokenPilot`,
                }
            : {
                zh: "删除本次新建的配置文件",
                en: "Delete the config file created by TokenPilot",
              },
        },
      ],
      notes: [
        {
          zh: "仅在当前文件仍等于上次写入结果时执行回滚；仅影响上述事件段。",
          en: "Rolls back only when the current file still matches the last write; only the event section above is affected.",
        },
        {
          zh: "确认后原子写入并自动复检；两分钟内有效。",
          en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes.",
        },
      ],
      expiresAt,
    };
    return {
      preview,
      spec,
      expiresAt,
      async commit() {
        if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
        const now = readSafe(path);
        if (now.problem) throw new PlanError("unsafe", undefined);
        if (!now.exists || now.raw !== cur.raw) throw new PlanError("stale", guardDetail());
        if (hashState(now) !== record.afterHash)
          throw new PlanError("stale", {
            zh: "当前文件与上次写入结果不一致，已拒绝回滚。",
            en: "The file no longer matches the last write; rollback refused.",
          });
        try {
          if (record.hadFile) {
            guardHook(resRaw, true);
            writeAtomic(path, resRaw);
            const back = readSafe(path);
            if (!back.exists || back.raw !== resRaw) {
              await restoreFile(path, cur);
              throw new PlanError("integrity", {
                zh: "回滚写入后复检不一致，已尝试恢复回滚前内容。",
                en: "Post-write check failed after rollback; restored the pre-rollback content.",
              });
            }
            const p = parseJsonc(back.raw);
            if (!p.ok) {
              await restoreFile(path, cur);
              throw new PlanError("integrity", {
                zh: "回滚后的配置无法解析，已尝试恢复回滚前内容。",
                en: "Rolled-back config failed to parse; restored the pre-rollback content.",
              });
            }
          } else {
            await restoreFile(path, { exists: false, raw: "" });
          }
        } catch (e) {
          if (e instanceof PlanError) throw e;
          throw new PlanError("write", {
            zh: `写入失败：${displayPath(env, path)}`,
            en: `Write failed: ${displayPath(env, path)}`,
          });
        }
        return { removeKey: key };
      },
    };
  }

  // apply / repair hook registration
  if (!ctx.rtkPath)
    throw new PlanError("missing", {
      zh: "未找到 rtk 可执行文件，无法写入 Hook 命令。",
      en: "rtk executable not found; cannot write a hook command.",
    });
  const file = readSafe(path);
  if (file.problem)
    throw new PlanError("unsafe", {
      zh: `无法安全读取 ${displayPath(env, path)}：${file.detail ?? file.problem}`,
      en: `Cannot safely read ${displayPath(env, path)}: ${file.detail ?? file.problem}`,
    });
  const raw = file.exists ? file.raw : "{}";
  const parsed = parseJsonc(raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
    throw new PlanError("format", {
      zh: `${displayPath(env, path)} ${file.exists ? "解析失败" : "无法初始化"}：${parsed.ok ? "根节点不是对象" : parsed.error}`,
      en: `${displayPath(env, path)} ${file.exists ? "failed to parse" : "could not be initialized"}: ${parsed.ok ? "root is not an object" : parsed.error}`,
    });
  const doc = parsed.value;
  if (doc.hooks !== undefined && (typeof doc.hooks !== "object" || doc.hooks === null || Array.isArray(doc.hooks)))
    throw new PlanError("format", {
      zh: "配置中的 hooks 字段不是对象，未修改。",
      en: "The hooks field is not an object; nothing was changed.",
    });
  const existing = doc.hooks?.[eventName];
  if (existing !== undefined && !Array.isArray(existing))
    throw new PlanError("format", {
      zh: `hooks.${eventName} 不是数组，未修改。`,
      en: `hooks.${eventName} is not an array; nothing was changed.`,
    });
  guardHook(raw);
  const groups: any[] = Array.isArray(existing) ? existing : [];
  const nextGroups: any[] = [];
  let removed = 0;
  for (const g of groups) {
    if (!g || typeof g !== "object" || Array.isArray(g)) {
      nextGroups.push(g);
      continue;
    }
    const hs = Array.isArray(g.hooks) ? g.hooks : [];
    const kept = hs.filter((h: any) => {
      const cmd = h?.command;
      const entry = typeof cmd === "string" && (h.type === undefined || h.type === "command")
        ? hookCommand(cmd, id) : undefined;
      if (entry?.backend === "RTK" && !entry.observer && !g.disabled && g.enabled !== false && !h.disabled && h.enabled !== false) {
        removed++;
        return false;
      }
      return true;
    });
    if (kept.length !== hs.length) {
      if (kept.length > 0) nextGroups.push({ ...g, hooks: kept });
    } else nextGroups.push(g);
  }
  const command = shellQuote(ctx.rtkPath) + " hook " + id;
  const matcher = id === "claude" ? (event === "post" ? "Bash|Read|Grep|Glob|WebFetch|WebSearch" : "Bash") : "Bash";
  nextGroups.push({ matcher, hooks: [{ type: "command", command }] });

  let nextRaw = raw;
  if (!doc.hooks || typeof doc.hooks !== "object") nextRaw = editJson(nextRaw, ["hooks"], {});
  nextRaw = editJson(nextRaw, ["hooks", eventName], nextGroups);
  if (file.exists && nextRaw === raw)
    throw new PlanError("same", {
      zh: "Hook 已是规范注册，没有需要修改的内容。",
      en: "The hook is already registered canonically; nothing to change.",
    });
  const afterParse = parseJsonc(nextRaw);
  if (!afterParse.ok)
    throw new PlanError("integrity", {
      zh: "生成的配置无法解析，已取消写入。",
      en: "The generated config failed to parse; write cancelled.",
    });
  guardHook(nextRaw);
  const placed = afterParse.value?.hooks?.[eventName];
  if (!Array.isArray(placed))
    throw new PlanError("integrity", {
      zh: "复检未找到生成的 Hook 段，已取消写入。",
      en: "The generated hook section was not found on re-check; write cancelled.",
    });
  const last = placed[placed.length - 1];
  if (!last?.hooks?.some((h: any) => h?.command === command))
    throw new PlanError("integrity", {
      zh: "复检未找到生成的 Hook 命令，已取消写入。",
      en: "The generated hook command was not found on re-check; write cancelled.",
    });

  const beforeHash = hashState(file);
  const afterHash = hashState({ exists: true, raw: nextRaw });
  const record: BackupRecord = {
    kind: "hooks",
    key,
    path,
    at: Date.now(),
    label: backupLabel(id, "hook", id === "claude" ? event : undefined),
    beforeHash,
    afterHash,
    hadFile: file.exists,
    eventName,
    hadSection: !!doc.hooks && Object.hasOwn(doc.hooks, eventName),
    beforeSection: doc.hooks && Object.hasOwn(doc.hooks, eventName) ? JSON.parse(JSON.stringify(doc.hooks[eventName])) : null,
  };
  const token = randomUUID();
  const expiresAt = Date.now() + 120000;
  const notes: L[] = [
    {
      zh: "仅修改 hooks 中对应的事件段，保留其他 Hook 与全部其他配置；备份只保存该事件段，不包含密钥。",
      en: "Only the matching hooks event section changes; other hooks and all other settings are preserved; the backup stores only that event section, never secrets.",
    },
    {
      zh: "确认后原子写入并自动复检；两分钟内有效。",
      en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes.",
    },
  ];
  if (id === "claude")
    notes.unshift({
      zh: "Claude Code 需要重启后重新加载 hooks；插件不会重启或安装任何程序。",
      en: "Claude Code must be restarted to reload hooks; the plugin never restarts or installs anything.",
    });
  else
    notes.unshift({
      zh: "Codex 首次运行新 Hook 时可能要求信任确认；插件不会自动写入信任哈希。",
      en: "Codex may ask to trust the new hook on first run; the plugin does not write trust hashes.",
    });
  const preview: PlanPreview = {
    token,
    title: {
      zh: `注册 / 修复 ${hookLabel.zh}`,
      en: `Register / repair ${hookLabel.en}`,
    },
    files: [file.exists ? displayPath(env, path) : displayPath(env, path) + "（新建 / create）"],
    changes: [
      {
        target: { zh: `hooks.${eventName}`, en: `hooks.${eventName}` },
        before: removed
          ? {
              zh: `现有 RTK 条目 ${removed} 条（将替换为规范条目）`,
              en: `${removed} existing RTK entry(ies) will be replaced by the canonical entry`,
            }
          : {
              zh: `未注册 rtk hook ${id}`,
              en: `rtk hook ${id} is not registered`,
            },
        after: {
          zh: `matcher=${matcher} · ${command}`,
          en: `matcher=${matcher} · ${command}`,
        },
      },
    ],
    notes,
    expiresAt,
  };
  return {
    preview,
    spec,
    expiresAt,
    async commit() {
      if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
      const now = readSafe(path);
      if (now.problem) throw new PlanError("unsafe", undefined);
      if (now.exists !== file.exists || now.raw !== file.raw) throw new PlanError("stale", guardDetail());
      guardHook(raw);
      guardHook(nextRaw);
      try {
        writeAtomic(path, nextRaw);
      } catch {
        throw new PlanError("write", {
          zh: `写入失败：${displayPath(env, path)}`,
          en: `Write failed: ${displayPath(env, path)}`,
        });
      }
      const back = readSafe(path);
      if (!back.exists || back.raw !== nextRaw) {
        await restoreFile(path, file);
        throw new PlanError("integrity", {
          zh: "写入后复检不一致，已恢复原内容。",
          en: "Post-write check differed; original content restored.",
        });
      }
      const recheck = parseJsonc(back.raw);
      if (!recheck.ok) {
        await restoreFile(path, file);
        throw new PlanError("integrity", {
          zh: "写入后配置无法解析，已恢复原内容。",
          en: "Written config failed to parse; original content restored.",
        });
      }
      record.at = Date.now();
      return { record };
    },
  };
}

async function planBaseUrlApply(
  spec: RepairSpec,
  ctx: { env: EnvPaths; proxyPort: number },
): Promise<PendingPlan> {
  const { env } = ctx;
  const path = join(env.claudeDir, "settings.json");
  const key = "claude.baseUrl";
  const port = ctx.proxyPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new PlanError("unknown", {
      zh: "RTK Proxy 端口无效，无法生成目标地址。",
      en: "The RTK Proxy port is invalid; cannot build the target URL.",
    });
  const target = "http://127.0.0.1:" + port;
  const file = readSafe(path);
  if (file.problem)
    throw new PlanError("unsafe", {
      zh: `无法安全读取 ${displayPath(env, path)}：${file.detail ?? file.problem}`,
      en: `Cannot safely read ${displayPath(env, path)}: ${file.detail ?? file.problem}`,
    });
  const raw = file.exists ? file.raw : "{}";
  const parsed = parseJsonc(raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
    throw new PlanError("format", {
      zh: `${displayPath(env, path)} ${file.exists ? "解析失败" : "无法初始化"}：${parsed.ok ? "根节点不是对象" : parsed.error}`,
      en: `${displayPath(env, path)} ${file.exists ? "failed to parse" : "could not be initialized"}: ${parsed.ok ? "root is not an object" : parsed.error}`,
    });
  const doc = parsed.value;
  if (doc.env !== undefined && (typeof doc.env !== "object" || doc.env === null || Array.isArray(doc.env)))
    throw new PlanError("format", {
      zh: "配置中的 env 字段不是对象，未修改。",
      en: "The env field is not an object; nothing was changed.",
    });
  const curVal = doc.env?.ANTHROPIC_BASE_URL;
  if (curVal !== undefined && typeof curVal !== "string")
    throw new PlanError("format", {
      zh: "env.ANTHROPIC_BASE_URL 不是字符串，未修改。",
      en: "env.ANTHROPIC_BASE_URL is not a string; nothing was changed.",
    });
  if (curVal === target)
    throw new PlanError("same", {
      zh: "Base URL 已指向该地址，无需修改。",
      en: "The Base URL already points there; nothing to change.",
    });
  let nextRaw = raw;
  if (!doc.env || typeof doc.env !== "object") nextRaw = editJson(nextRaw, ["env"], {});
  nextRaw = editJson(nextRaw, ["env", "ANTHROPIC_BASE_URL"], target);
  const afterParse = parseJsonc(nextRaw);
  if (!afterParse.ok || afterParse.value?.env?.ANTHROPIC_BASE_URL !== target)
    throw new PlanError("integrity", {
      zh: "生成的配置复检失败，已取消写入。",
      en: "Re-check of the generated config failed; write cancelled.",
    });
  const record: BackupRecord = {
    kind: "baseUrl",
    key,
    path,
    at: Date.now(),
    label: backupLabel("claude", "baseUrl"),
    beforeHash: hashState(file),
    afterHash: hashState({ exists: true, raw: nextRaw }),
    hadFile: file.exists,
    hadEnv: !!doc.env && typeof doc.env === "object",
    hadKey: !!doc.env && typeof doc.env === "object" && Object.hasOwn(doc.env, "ANTHROPIC_BASE_URL"),
    previous: typeof curVal === "string" ? curVal : null,
  };
  const token = randomUUID();
  const expiresAt = Date.now() + 120000;
  const preview: PlanPreview = {
    token,
    title: { zh: "将 Claude Base URL 指向本地 RTK Proxy", en: "Point Claude Base URL to local RTK Proxy" },
    files: [file.exists ? displayPath(env, path) : displayPath(env, path) + "（新建 / create）"],
    changes: [
      {
        target: { zh: "env.ANTHROPIC_BASE_URL", en: "env.ANTHROPIC_BASE_URL" },
        before: {
          zh: `env.ANTHROPIC_BASE_URL = ${curVal ?? "（未设置）"}`,
          en: `env.ANTHROPIC_BASE_URL = ${curVal ?? "(unset)"}`,
        },
        after: {
          zh: `env.ANTHROPIC_BASE_URL = ${target}`,
          en: `env.ANTHROPIC_BASE_URL = ${target}`,
        },
      },
    ],
    notes: [
      {
        zh: "仅修改 env.ANTHROPIC_BASE_URL 一项；不读取、不展示、不备份其他环境变量或密钥。",
        en: "Only env.ANTHROPIC_BASE_URL changes; no other environment variable or secret is read, shown or backed up.",
      },
      {
        zh: "备份只记录该项原值，回滚时仅在文件仍等于本次写入结果时执行。",
        en: "The backup stores only this key's previous value; rollback runs only while the file still matches this write.",
      },
      {
        zh: "本操作不会启动、停止或配置代理与 CC Switch；请先确保 RTK Proxy 已在端口 " + port + " 监听。",
        en: "This action never starts, stops or configures the proxy or CC Switch; make sure RTK Proxy listens on port " + port + " first.",
      },
      {
        zh: "确认后原子写入并自动复检；两分钟内有效。",
        en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes.",
      },
    ],
    expiresAt,
  };
  return {
    preview,
    spec,
    expiresAt,
    async commit() {
      if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
      const now = readSafe(path);
      if (now.problem) throw new PlanError("unsafe", undefined);
      if (now.exists !== file.exists || now.raw !== file.raw) throw new PlanError("stale", guardDetail());
      try {
        writeAtomic(path, nextRaw);
      } catch {
        throw new PlanError("write", {
          zh: `写入失败：${displayPath(env, path)}`,
          en: `Write failed: ${displayPath(env, path)}`,
        });
      }
      const back = readSafe(path);
      const p = back.exists ? parseJsonc(back.raw) : { ok: false as const };
      if (!back.exists || back.raw !== nextRaw || !p.ok) {
        await restoreFile(path, file);
        throw new PlanError("integrity", {
          zh: "写入后复检不一致，已恢复原内容。",
          en: "Post-write check differed; original content restored.",
        });
      }
      record.at = Date.now();
      return { record };
    },
  };
}

async function planBaseUrlRestore(
  spec: RepairSpec,
  ctx: { env: EnvPaths; backups: Record<string, BackupRecord> },
): Promise<PendingPlan> {
  const { env } = ctx;
  const path = join(env.claudeDir, "settings.json");
  const key = "claude.baseUrl";
  const record = ctx.backups[key];
  if (!record || record.kind !== "baseUrl" || record.path !== path)
    throw new PlanError("notfound", {
      zh: "没有可用的 Base URL 备份。",
      en: "No Base URL backup is available.",
    });
  const cur = readSafe(path);
  if (cur.problem)
    throw new PlanError("unsafe", {
      zh: `无法安全读取 ${displayPath(env, path)}：${cur.detail ?? cur.problem}`,
      en: `Cannot safely read ${displayPath(env, path)}: ${cur.detail ?? cur.problem}`,
    });
  if (!cur.exists || hashState(cur) !== record.afterHash)
    throw new PlanError("stale", {
      zh: "当前文件与上次写入结果不一致，已拒绝回滚；请手动核对。",
      en: "The current file does not match the last write; rollback refused. Review it manually.",
    });
  const parsed = parseJsonc(cur.raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value))
    throw new PlanError("format", {
      zh: `${displayPath(env, path)} 解析失败，已取消回滚。`,
      en: `Failed to parse ${displayPath(env, path)}; rollback cancelled.`,
    });
  let resRaw = cur.raw;
  if (record.hadKey && record.previous !== null)
    resRaw = editJson(resRaw, ["env", "ANTHROPIC_BASE_URL"], record.previous);
  else {
    resRaw = editJson(resRaw, ["env", "ANTHROPIC_BASE_URL"], undefined);
    const after = parseJsonc(resRaw);
    if (after.ok && !record.hadEnv) {
      const e = after.value?.env;
      if (e && typeof e === "object" && !Array.isArray(e) && Object.keys(e).length === 0)
        resRaw = editJson(resRaw, ["env"], undefined);
    }
  }
  if (record.hadFile) {
    const check = parseJsonc(resRaw);
    if (!check.ok)
      throw new PlanError("integrity", {
        zh: "无法构造备份对应的配置内容，已取消回滚。",
        en: "Could not construct the backed-up content; rollback cancelled.",
      });
  }
  const token = randomUUID();
  const expiresAt = Date.now() + 120000;
  const preview: PlanPreview = {
    token,
    title: { zh: "恢复 Claude Base URL 上次备份", en: "Restore last Claude Base URL backup" },
    files: [displayPath(env, path)],
    changes: [
      {
        target: { zh: "env.ANTHROPIC_BASE_URL", en: "env.ANTHROPIC_BASE_URL" },
        before: {
          zh: `env.ANTHROPIC_BASE_URL = ${parsed.value.env?.ANTHROPIC_BASE_URL ?? "（未设置）"}`,
          en: `env.ANTHROPIC_BASE_URL = ${parsed.value.env?.ANTHROPIC_BASE_URL ?? "(unset)"}`,
        },
        after: record.hadFile
          ? {
              zh:
                record.hadKey && record.previous !== null
                  ? `env.ANTHROPIC_BASE_URL = ${record.previous}`
                  : "移除 env.ANTHROPIC_BASE_URL（恢复为未设置）",
              en:
                record.hadKey && record.previous !== null
                  ? `env.ANTHROPIC_BASE_URL = ${record.previous}`
                  : "Remove env.ANTHROPIC_BASE_URL (restore to unset)",
            }
          : {
              zh: "删除本次新建的配置文件",
              en: "Delete the config file created by TokenPilot",
            },
      },
    ],
    notes: [
      {
        zh: "仅在当前文件仍等于上次写入结果时执行回滚；只修改上述一项。",
        en: "Rolls back only when the current file still matches the last write; only the key above changes.",
      },
      {
        zh: "确认后原子写入并自动复检；两分钟内有效。",
        en: "Confirmed writes are atomic and re-checked automatically; valid for two minutes.",
      },
    ],
    expiresAt,
  };
  return {
    preview,
    spec,
    expiresAt,
    async commit() {
      if (Date.now() > expiresAt) throw new PlanError("expired", expiredDetail());
      const now = readSafe(path);
      if (now.problem) throw new PlanError("unsafe", undefined);
      if (!now.exists || now.raw !== cur.raw) throw new PlanError("stale", guardDetail());
      if (hashState(now) !== record.afterHash)
        throw new PlanError("stale", {
          zh: "当前文件与上次写入结果不一致，已拒绝回滚。",
          en: "The file no longer matches the last write; rollback refused.",
        });
      try {
        if (record.hadFile) {
          writeAtomic(path, resRaw);
          const back = readSafe(path);
          const p = back.exists ? parseJsonc(back.raw) : { ok: false as const };
          if (!back.exists || back.raw !== resRaw || !p.ok) {
            await restoreFile(path, cur);
            throw new PlanError("integrity", {
              zh: "回滚写入后复检不一致，已尝试恢复回滚前内容。",
              en: "Post-write check failed after rollback; restored the pre-rollback content.",
            });
          }
        } else {
          await restoreFile(path, { exists: false, raw: "" });
        }
      } catch (e) {
        if (e instanceof PlanError) throw e;
        throw new PlanError("write", undefined);
      }
      return { removeKey: key };
    },
  };
}

export function backupKeyForAgent(agent: AgentId): string[] {
  if (agent === "claude") return ["claude.hook.pre", "claude.hook.post", "claude.baseUrl"];
  if (agent === "codex") return ["codex.hook.pre"];
  return [];
}
