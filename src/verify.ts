import type {
  AgentId,
  AutoView,
  L,
  TierResult,
  VerificationView,
} from "./protocol";
import { exec, firstLine, type ToolInfo } from "./env";
import { rtkState, type Detection } from "./detect";
import { ecoCounter, rtkCounter } from "./stats";

export type StoredTier = { state: "ok" | "failed" | "unsupported"; detail: L; at: number };

export type StoredAuto = {
  phase: "idle" | "pending" | "verified" | "inconclusive" | "failed";
  pending: boolean;
  startedAt: number;
  checkedAt: number;
  note: L;
  delta?: string;
  fp?: string;
  baseline?: {
    commands?: number;
    saved?: number;
    interceptions?: number;
    savedTokens?: number;
    opencode?: number | null;
  };
  baselineSessions?: Record<string, string[]>;
};

export type StoredVerification = {
  self?: StoredTier;
  explicit?: StoredTier;
  auto: StoredAuto;
};

const AGENTS: AgentId[] = ["claude", "codex", "opencode"];
const NAMES: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode v2",
};

function isPlainObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function blankAuto(note?: L): StoredAuto {
  return {
    phase: "idle",
    pending: false,
    startedAt: 0,
    checkedAt: 0,
    note: note ?? {
      zh: "真实改写验证为可选项，仅在你点击“开始观察”后运行；观察期插件运行期间每 30 秒自动复检，也可随时手动复检或取消。",
      en: "Real-rewrite verification is optional and runs only after you press Start watching; while the plugin runs it re-checks every 30 seconds during observation, and you can re-check manually or cancel at any time.",
    },
  };
}

export function blankVerification(): StoredVerification {
  return { auto: blankAuto() };
}

function normTier(v: unknown): StoredTier | undefined {
  if (!isPlainObject(v)) return undefined;
  if (!["ok", "failed", "unsupported"].includes(v.state)) return undefined;
  const detail = normL(v.detail);
  if (!detail) return undefined;
  const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
  return { state: v.state, detail, at };
}

function normL(v: unknown): L | undefined {
  if (!isPlainObject(v)) return undefined;
  if (typeof v.zh !== "string" || typeof v.en !== "string") return undefined;
  return { zh: v.zh, en: v.en };
}

export function normalizeStored(raw: unknown): Record<AgentId, StoredVerification> {
  const out: Record<AgentId, StoredVerification> = {
    claude: blankVerification(),
    codex: blankVerification(),
    opencode: blankVerification(),
  };
  if (!isPlainObject(raw)) return out;
  for (const id of AGENTS) {
    const v = raw[id];
    if (!isPlainObject(v)) continue;
    const self = normTier(v.self);
    const explicit = normTier(v.explicit);
    const a = v.auto;
    let auto = blankAuto();
    if (isPlainObject(a)) {
      const phases = ["idle", "pending", "verified", "inconclusive", "failed"];
      const phase = phases.includes(a.phase) ? (a.phase as StoredAuto["phase"]) : "idle";
      const note = normL(a.note) ?? auto.note;
      auto = {
        phase,
        pending: a.pending === true,
        startedAt: typeof a.startedAt === "number" && Number.isFinite(a.startedAt) ? a.startedAt : 0,
        checkedAt: typeof a.checkedAt === "number" && Number.isFinite(a.checkedAt) ? a.checkedAt : 0,
        note,
        ...(typeof a.delta === "string" ? { delta: a.delta } : {}),
        ...(typeof a.fp === "string" ? { fp: a.fp } : {}),
      };
      if (isPlainObject(a.baseline)) {
        const b: NonNullable<StoredAuto["baseline"]> = {};
        for (const k of ["commands", "saved", "interceptions", "savedTokens"] as const) {
          if (typeof a.baseline[k] === "number" && Number.isFinite(a.baseline[k])) b[k] = a.baseline[k];
        }
        if (a.baseline.opencode === null) b.opencode = null;
        else if (typeof a.baseline.opencode === "number" && Number.isFinite(a.baseline.opencode))
          b.opencode = a.baseline.opencode;
        auto.baseline = b;
      }
      if (isPlainObject(a.baselineSessions)) {
        const s: Record<string, string[]> = {};
        for (const [k, val] of Object.entries(a.baselineSessions)) {
          if (Array.isArray(val)) s[k] = val.filter((x): x is string => typeof x === "string");
        }
        auto.baselineSessions = s;
      }
    }
    out[id] = { ...(self ? { self } : {}), ...(explicit ? { explicit } : {}), auto };
  }
  return out;
}

export function buildViews(
  detection: Detection,
  stored: Record<AgentId, StoredVerification>,
): Record<AgentId, VerificationView> {
  const out = {} as Record<AgentId, VerificationView>;
  for (const id of AGENTS) {
    const s = stored[id] ?? blankVerification();
    const report = detection.agents.find((a) => a.id === id);
    const baseState = report?.state ?? "failed";
    const fp = detection.fingerprints[id];
    let auto: AutoView;
    const a = s.auto;
    if (a.phase === "verified") {
      if (a.fp !== fp || baseState !== "configured") {
        auto = {
          phase: "inconclusive",
          pending: false,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: {
            zh: "验证后配置或版本已变化，或链路不再完整登记，已验证结果已失效；如仍需验证，可重新运行真实改写验证。",
            en: "Config/versions changed after verification, or the chain is no longer fully configured; the verified result is invalid. Run real-rewrite verification again if needed.",
          },
        };
      } else {
        auto = {
          phase: "verified",
          pending: false,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: a.note,
          ...(a.delta ? { delta: a.delta } : {}),
        };
      }
    } else if (a.pending) {
      if (a.fp !== fp) {
        auto = {
          phase: "failed",
          pending: false,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: {
            zh: "配置或版本在验证期间发生变化，本次验证已中止；请重新开始。",
            en: "Config or versions changed during verification; this attempt was stopped. Start again.",
          },
        };
      } else {
        auto = {
          phase: a.phase === "pending" ? "pending" : "inconclusive",
          pending: true,
          startedAt: a.startedAt,
          checkedAt: a.checkedAt,
          note: a.note,
          ...(a.delta ? { delta: a.delta } : {}),
        };
      }
    } else {
      auto = {
        phase: a.phase,
        pending: false,
        startedAt: a.startedAt,
        checkedAt: a.checkedAt,
        note: a.note,
        ...(a.delta ? { delta: a.delta } : {}),
      };
    }
    const tier = (t: StoredTier | undefined): TierResult | undefined =>
      t ? { state: t.state, detail: t.detail, at: t.at } : undefined;
    out[id] = { ...(s.self ? { self: tier(s.self)! } : {}), ...(s.explicit ? { explicit: tier(s.explicit)! } : {}), auto };
  }
  return out;
}

export type AgentsList = () => Promise<any>;

type Obs = {
  agent: AgentId | null;
  sessionId: string;
  state: string;
  stateStartedAt: number;
};

export function normalizeAgent(raw: unknown): AgentId | null {
  if (typeof raw !== "string") return null;
  const s = raw.toLowerCase().trim();
  if (s === "claude" || s.startsWith("claude-") || s.startsWith("claude_")) return "claude";
  if (s === "codex" || s.startsWith("codex-")) return "codex";
  if (s === "opencode" || s.startsWith("opencode")) return "opencode";
  return null;
}

async function readSessions(
  list: AgentsList,
): Promise<{ ok: true; obs: Obs[] } | { ok: false; code: string }> {
  try {
    const res = await list();
    if (!isPlainObject(res) || !Array.isArray(res.agents)) return { ok: false, code: "invalid_response" };
    const obs: Obs[] = [];
    for (const a of res.agents) {
      if (!isPlainObject(a)) continue;
      obs.push({
        agent: normalizeAgent(a.agent),
        sessionId: typeof a.sessionId === "string" ? a.sessionId : "",
        state: typeof a.state === "string" ? a.state : "",
        stateStartedAt:
          typeof a.stateStartedAt === "number" && Number.isFinite(a.stateStartedAt)
            ? a.stateStartedAt
            : 0,
      });
    }
    return { ok: true, obs };
  } catch (e: any) {
    return { ok: false, code: typeof e?.code === "string" ? e.code : "unavailable" };
  }
}

function sessionMap(obs: Obs[]): Record<string, string[]> {
  const m: Record<string, string[]> = {};
  for (const o of obs) {
    if (!o.agent || !o.sessionId) continue;
    const arr = (m[o.agent] ??= []);
    if (!arr.includes(o.sessionId)) arr.push(o.sessionId);
  }
  return m;
}

function isActive(o: Obs, baseline: Record<string, string[]>, startedAt: number) {
  if (!o.agent || !o.sessionId) return false;
  if (["working", "blocked", "waiting"].includes(o.state)) return true;
  if (o.state === "done") {
    const prior = baseline[o.agent] ?? [];
    if (!prior.includes(o.sessionId)) return true;
    if (o.stateStartedAt > 0 && o.stateStartedAt >= startedAt - 3000) return true;
  }
  return false;
}

export async function selfCheck(d: Detection, agent: AgentId): Promise<TierResult> {
  const now = Date.now();
  const parts: string[] = [];
  let ok = true;
  const push = (good: boolean, text: string) => {
    if (!good) ok = false;
    parts.push(`${text} ${good ? "✓" : "✗"}`);
  };
  if (agent === "opencode") {
    const t = d.tools.ecotokens;
    if (!t.path || !t.semver) push(false, "ecotokens CLI");
    else {
      push(true, `ecotokens ${t.version}`);
      const r = await exec(t.path, ["doctor", "--json"], { timeoutMs: 6000 });
      if (r.error === "timeout") push(false, "doctor --json (timeout)");
      else {
        let doc: any = null;
        try {
          doc = JSON.parse(r.stdout.trim());
        } catch {}
        if (!isPlainObject(doc)) push(false, "doctor --json");
        else push(doc.ok === true, `doctor ok=${doc.ok === true}`);
      }
    }
  } else {
    const s = rtkState(d.tools.rtk);
    push(s.state === "configured", s.state === "configured" ? `RTK ${d.tools.rtk.version}` : "RTK CLI");
    if (d.tools.rtk.path && d.tools.rtk.semver) {
      const r = await exec(d.tools.rtk.path, ["hook", agent, "--help"], { timeoutMs: 3000 });
      push(r.ok, `rtk hook ${agent} --help`);
    } else push(false, `rtk hook ${agent} --help`);
    if (agent === "claude") push(d.net.proxyHealthy, `RTK Proxy :${d.net.proxyPort} /health`);
    push(d.net.ccTcp, `CC Switch :${d.net.ccPort} TCP`);
  }
  const text = parts.join(" · ");
  return { state: ok ? "ok" : "failed", detail: { zh: text, en: text }, at: now };
}

const SAMPLE_PAYLOAD =
  JSON.stringify({
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    permission_mode: "default",
    tool_input: { command: "git status" },
  }) + "\n";

export async function explicitCheck(d: Detection, agent: AgentId): Promise<TierResult> {
  const now = Date.now();
  if (agent === "opencode")
    return {
      state: "unsupported",
      detail: {
        zh: "不适用：OpenCode 使用 ecotokens，不经过 RTK Hook；如需端到端验证，可运行“验证真实改写（可选）”。",
        en: "Not applicable: OpenCode uses ecotokens, not RTK Hook; for end-to-end verification, use Verify real rewriting (optional).",
      },
      at: now,
    };
  const t: ToolInfo = d.tools.rtk;
  if (!t.path || !t.semver)
    return {
      state: "failed",
      detail: {
        zh: `RTK 不可用或版本未知，无法显式运行 rtk hook ${agent}。`,
        en: `RTK unavailable or version unknown; cannot run rtk hook ${agent} explicitly.`,
      },
      at: now,
    };
  const r = await exec(t.path, ["hook", agent], { input: SAMPLE_PAYLOAD, timeoutMs: 4000 });
  if (r.error === "timeout")
    return {
      state: "failed",
      detail: {
        zh: `rtk hook ${agent} 超时（4000 ms）。`,
        en: `rtk hook ${agent} timed out after 4000 ms.`,
      },
      at: now,
    };
  if (r.error === "spawn")
    return {
      state: "failed",
      detail: {
        zh: `无法执行 rtk hook ${agent}。`,
        en: `Could not execute rtk hook ${agent}.`,
      },
      at: now,
    };
  const out = (r.stdout || "").trim();
  let rewritten = "";
  try {
    const j = JSON.parse(out);
    const cand =
      j?.hookSpecificOutput?.updatedInput?.command ??
      j?.overwrite?.CommandLine ??
      j?.overwrite?.command ??
      j?.updatedInput?.command ??
      j?.command;
    if (typeof cand === "string") rewritten = cand;
  } catch {
    const m = out.match(/"command"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (m) {
      try {
        rewritten = JSON.parse('"' + m[1] + '"');
      } catch {}
    }
  }
  const matched = /(?:^|[\s'"\/])rtk['"]?\s+git\s+status(?:\s|$)/.test(rewritten);
  if (matched)
    return {
      state: "ok",
      detail: {
        zh: `rtk hook ${agent} 显式改写：git status → ${rewritten.slice(0, 140)}`,
        en: `rtk hook ${agent} explicit rewrite: git status → ${rewritten.slice(0, 140)}`,
      },
      at: now,
    };
  const excerpt = firstLine(out, 120) || "（空 / empty）";
  return {
    state: "failed",
    detail: {
      zh: `rtk hook ${agent} 未产生预期改写（退出码 ${r.code ?? "未知"}；输出：${excerpt}）。`,
      en: `rtk hook ${agent} did not produce the expected rewrite (exit ${r.code ?? "unknown"}; output: ${excerpt}).`,
    },
    at: now,
  };
}

export async function autoStart(
  d: Detection,
  agent: AgentId,
  list: AgentsList,
): Promise<StoredAuto> {
  const now = Date.now();
  const fp = d.fingerprints[agent];
  const report = d.agents.find((a) => a.id === agent);
  if (!report || report.state !== "configured")
    return {
      phase: "failed",
      pending: false,
      startedAt: now,
      checkedAt: now,
      fp,
      note: {
        zh: "该智能体的链路未全部就绪，无法开启真实改写验证；请先修复缺失、过旧、未知或检测失败的段并重新检查。",
        en: "This agent's chain is not fully ready, so real-rewrite verification cannot start. Fix missing, outdated, unknown or failed segments, refresh, then try again.",
      },
    };
  const baseline: NonNullable<StoredAuto["baseline"]> = {};
  if (agent === "opencode") {
    const eco = await ecoCounter(d.tools.ecotokens);
    if (!eco.ok)
      return {
        phase: "failed",
        pending: false,
        startedAt: now,
        checkedAt: now,
        fp,
        note: {
          zh: `无法读取原生统计基线：${eco.reason.zh}`,
          en: `Could not read the native stats baseline: ${eco.reason.en}`,
        },
      };
    baseline.interceptions = eco.interceptions;
    baseline.savedTokens = eco.savedTokens;
    baseline.opencode = eco.opencodeInterceptions;
  } else {
    const rtk = await rtkCounter(d.tools.rtk);
    if (!rtk.ok)
      return {
        phase: "failed",
        pending: false,
        startedAt: now,
        checkedAt: now,
        fp,
        note: {
          zh: `无法读取原生统计基线：${rtk.reason.zh}`,
          en: `Could not read the native stats baseline: ${rtk.reason.en}`,
        },
      };
    baseline.commands = rtk.commands;
    baseline.saved = rtk.saved;
  }
  const sess = await readSessions(list);
  if (!sess.ok)
    return {
      phase: "failed",
      pending: false,
      startedAt: now,
      checkedAt: now,
      fp,
      note: {
        zh: `无法读取 Orca 智能体会话（agents.list：${sess.code}），无法开启真实改写验证。请先让 Orca 聚焦一个工作区后重试。`,
        en: `Could not read Orca agent sessions (agents.list: ${sess.code}); real-rewrite verification cannot start. Focus a workspace in Orca and retry.`,
      },
    };
  const baselineSessions = sessionMap(sess.obs);
  const guidance: L =
    agent === "opencode"
      ? {
          zh: "已记录 ecotokens 今日统计基线。请只运行 OpenCode v2 并正常使用工具（如执行一次会产生工具输出的操作），保持目标工作区为焦点；插件运行期间每 30 秒自动复检，满足条件自动完成，也可点击“复检”手动触发或取消观察。期间不要同时运行其他可能使用 ecotokens 的智能体。",
          en: "Recorded the ecotokens today baseline. Run only OpenCode v2 and use tools normally (for example one operation that produces tool output), keeping its workspace focused; while the plugin runs it re-checks every 30 seconds during observation and completes automatically when conditions are met, or press Re-check manually or cancel. Do not run other agents that may use ecotokens in the meantime.",
        }
      : {
          zh: `已记录 RTK 原生统计基线。请只运行 ${NAMES[agent]} 并正常使用工具（如执行一次会产生工具调用的操作），保持目标工作区为焦点；插件运行期间每 30 秒自动复检，满足条件自动完成，也可点击“复检”手动触发或取消观察。期间不要同时运行其他使用 RTK 的智能体。`,
          en: `Recorded the RTK native stats baseline. Run only ${NAMES[agent]} and use tools normally (for example one operation that makes a tool call), keeping its workspace focused; while the plugin runs it re-checks every 30 seconds during observation and completes automatically when conditions are met, or press Re-check manually or cancel. Do not run other agents that use RTK in the meantime.`,
        };
  return {
    phase: "pending",
    pending: true,
    startedAt: now,
    checkedAt: now,
    fp,
    baseline,
    baselineSessions,
    note: guidance,
  };
}

export async function autoCheck(
  d: Detection,
  agent: AgentId,
  auto: StoredAuto,
  list: AgentsList,
): Promise<StoredAuto> {
  const now = Date.now();
  if (!auto.pending || !auto.baseline) return auto;
  if (auto.fp !== d.fingerprints[agent])
    return {
      ...auto,
      phase: "failed",
      pending: false,
      checkedAt: now,
      note: {
        zh: "配置或版本在验证期间发生变化，已中止本次验证；请重新开始。",
        en: "Config or versions changed during verification; this attempt was stopped. Start again.",
      },
    };
  const pre = d.agents.find((a) => a.id === agent);
  if (!pre || pre.state !== "configured")
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: "该智能体的链路当前未全部就绪，本次复检无法验证真实改写；请先修复未就绪的段并重新检查，修复后观察期插件会继续每 30 秒自动复检，也可手动复检。此提示仅针对本次可选验证。",
        en: "This agent's chain is not fully ready, so this check cannot verify real rewriting. Fix the not-ready segments and refresh; during observation the plugin will keep re-checking automatically every 30 seconds, or you can re-check manually. This notice concerns only this optional verification.",
      },
    };
  const sess = await readSessions(list);
  if (!sess.ok)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `无法读取 Orca 智能体会话（agents.list：${sess.code}），本次验证证据不足，暂不能确认；这不影响上方配置状态。`,
        en: `Could not read Orca agent sessions (agents.list: ${sess.code}); this check has insufficient evidence and cannot confirm; the configured status above is unaffected.`,
      },
    };
  const base = auto.baselineSessions ?? {};
  const targetActive = sess.obs.some((o) => o.agent === agent && isActive(o, base, auto.startedAt));
  const peers: AgentId[] = agent === "opencode" ? ["claude", "codex"] : ["claude", "codex"].filter((x) => x !== agent) as AgentId[];
  const others = peers.filter((p) => sess.obs.some((o) => o.agent === p && isActive(o, base, auto.startedAt)));

  if (agent === "opencode") {
    const c = await ecoCounter(d.tools.ecotokens);
    if (!c.ok)
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `读取 ecotokens 统计失败：${c.reason.zh}`,
          en: `Failed to read ecotokens stats: ${c.reason.en}`,
        },
      };
    const dInt = c.interceptions - (auto.baseline.interceptions ?? 0);
    const dSave = c.savedTokens - (auto.baseline.savedTokens ?? 0);
    if (dInt <= 0)
      return {
        ...auto,
        phase: "pending",
        pending: true,
        checkedAt: now,
        note: {
          zh: `尚未观察到 ecotokens 今日拦截数增量（基线 ${auto.baseline.interceptions} → 当前 ${c.interceptions}）。请在 OpenCode 中执行一次工具操作；观察期插件会每 30 秒自动复检，也可手动复检。`,
          en: `No ecotokens today interception increase yet (baseline ${auto.baseline.interceptions} → current ${c.interceptions}). Perform a tool operation in OpenCode; during observation the plugin re-checks automatically every 30 seconds, or you can re-check manually.`,
        },
      };
    if (dSave <= 0)
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `ecotokens 拦截数 +${dInt}，但压缩 tokens 收益未增加（before−after 差值增量 ${dSave}）；本次验证证据不足，不影响上方配置状态。`,
          en: `ecotokens interceptions +${dInt}, but compressed token savings did not grow (before−after delta ${dSave}); this check has insufficient evidence and does not affect the configured status above.`,
        },
      };
    if (!targetActive)
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `统计有增长（拦截 +${dInt}、节省 tokens +${dSave}），但 agents.list 未显示 OpenCode 会话活动，无法关联真实操作。请在 OpenCode 工作区中执行操作并保持该工作区为焦点。`,
          en: `Stats grew (interceptions +${dInt}, saved tokens +${dSave}), but agents.list shows no active OpenCode session; cannot correlate a real operation. Run the operation in an OpenCode workspace and keep it focused.`,
        },
      };
    const specific =
      auto.baseline.opencode !== null &&
      auto.baseline.opencode !== undefined &&
      c.opencodeInterceptions !== null
        ? c.opencodeInterceptions - auto.baseline.opencode
        : null;
    if (specific !== null) {
      if (specific <= 0)
        return {
          ...auto,
          phase: "inconclusive",
          pending: true,
          checkedAt: now,
          note: {
            zh: `ecotokens by_agent 中 OpenCode 计数未增长（+${specific}）；总增量可能来自其他智能体，无法归因到 OpenCode。`,
            en: `The OpenCode count in ecotokens by_agent did not grow (+${specific}); the total increase may come from other agents and cannot be attributed to OpenCode.`,
          },
        };
    } else if (others.length) {
      return {
        ...auto,
        phase: "inconclusive",
        pending: true,
        checkedAt: now,
        note: {
          zh: `统计增长期间检测到其他可能使用 ecotokens 的智能体活动（${others.join(", ")}），且输出不提供按 OpenCode 归因的计数；请只运行 OpenCode，观察期插件会继续每 30 秒自动复检，也可手动复检。`,
          en: `Other agents that may use ecotokens were active during the increase (${others.join(", ")}), and the output has no OpenCode-specific count; run only OpenCode, and the plugin will keep re-checking automatically every 30 seconds during observation or you can re-check manually.`,
        },
      };
    }
    const delta = `+${dInt} 拦截 / interceptions · +${dSave} tokens`;
    return {
      ...auto,
      phase: "verified",
      pending: false,
      checkedAt: now,
      delta,
      note: {
        zh: `已关联 OpenCode 会话活动与 ecotokens 今日原生统计增长（拦截 +${dInt}、压缩 tokens +${dSave}）。仅代表本次观察窗口内的端到端结果。`,
        en: `Correlated OpenCode session activity with ecotokens today native growth (interceptions +${dInt}, compressed tokens +${dSave}) for this observation window.`,
      },
    };
  }

  const c = await rtkCounter(d.tools.rtk);
  if (!c.ok)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `读取 RTK 统计失败：${c.reason.zh}`,
        en: `Failed to read RTK stats: ${c.reason.en}`,
      },
    };
  const dCmd = c.commands - (auto.baseline.commands ?? 0);
  const dTok = c.saved - (auto.baseline.saved ?? 0);
  const name = NAMES[agent];
  if (dCmd <= 0)
    return {
      ...auto,
      phase: "pending",
      pending: true,
      checkedAt: now,
      note: {
        zh: `尚未观察到 RTK 命令数增量（基线 ${auto.baseline.commands} → 当前 ${c.commands}）。请在 ${name} 中执行一次工具调用；观察期插件会每 30 秒自动复检，也可手动复检。`,
        en: `No RTK command-count increase yet (baseline ${auto.baseline.commands} → current ${c.commands}). Make a tool call in ${name}; during observation the plugin re-checks automatically every 30 seconds, or you can re-check manually.`,
      },
    };
  if (dTok <= 0)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `RTK 命令数 +${dCmd}，但节省 tokens 未增加（+${dTok}）；本次验证证据不足，不影响上方配置状态。`,
        en: `RTK commands +${dCmd}, but saved tokens did not grow (+${dTok}); this check has insufficient evidence and does not affect the configured status above.`,
      },
    };
  if (!targetActive)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `RTK 统计有增长（命令 +${dCmd}、节省 tokens +${dTok}），但 agents.list 未显示 ${name} 会话活动，无法关联真实操作。请在 ${name} 工作区中执行操作并保持该工作区为焦点。`,
        en: `RTK stats grew (commands +${dCmd}, saved tokens +${dTok}), but agents.list shows no ${name} session activity; cannot correlate a real operation. Run it in a focused ${name} workspace.`,
      },
    };
  if (others.length)
    return {
      ...auto,
      phase: "inconclusive",
      pending: true,
      checkedAt: now,
      note: {
        zh: `统计增长期间同时检测到其他使用 RTK 的智能体活动（${others.join(", ")}），无法把增量归因到 ${name}；请只运行 ${name}，观察期插件会继续每 30 秒自动复检，也可手动复检。`,
        en: `Other RTK-using agents were active during the increase (${others.join(", ")}); the increase cannot be attributed to ${name}. Run only ${name}, and the plugin will keep re-checking automatically every 30 seconds during observation or you can re-check manually.`,
      },
    };
  const delta = `+${dCmd} cmd · +${dTok} tokens`;
  return {
    ...auto,
    phase: "verified",
    pending: false,
    checkedAt: now,
    delta,
    note: {
      zh: `已关联 ${name} 会话活动与 RTK 原生统计增长（命令 +${dCmd}、节省 tokens +${dTok}）。仅代表本次观察窗口内的端到端结果。`,
      en: `Correlated ${name} session activity with RTK native growth (commands +${dCmd}, saved tokens +${dTok}) for this observation window.`,
    },
  };
}
