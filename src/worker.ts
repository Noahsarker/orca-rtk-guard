import type { OrcaWorkerApi } from "orca/worker";
import type {
  Action,
  AgentId,
  AgentReport,
  ErrorCode,
  L,
  PlanPreview,
  Reply,
  Snapshot,
  State,
  StatsColumn,
} from "./protocol";
import { resolveEnv } from "./env";
import {
  detectAll,
  type Detection,
} from "./detect";
import { ecoStats, RTK_RANGES, ECO_RANGES, resetStats, rtkStats } from "./stats";
import {
  buildPlan,
  PlanError,
  type BackupRecord,
  type PendingPlan,
} from "./repair";
import {
  autoCheck,
  autoStart,
  blankAuto,
  blankVerification,
  buildViews,
  explicitCheck,
  normalizeStored,
  selfCheck,
  type StoredTier,
  type StoredVerification,
} from "./verify";

const VERSION = "1.0.0";
const AUTO_POLL_MS = 30000;
const PREFS_KEY = "prefs-v1";
const BACKUPS_KEY = "backups-v1";
const VERIFY_KEY = "verifications-v1";
const AGENT_IDS: AgentId[] = ["claude", "codex", "opencode"];

type Prefs = { lang: "auto" | "zh" | "en"; rtkRange: string; ecoRange: string };

function isPlainObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function validRtkRange(v: unknown) {
  return typeof v === "string" && RTK_RANGES.some((r) => r.value === v) ? v : "all";
}

function validEcoRange(v: unknown) {
  return typeof v === "string" && ECO_RANGES.some((r) => r.value === v) ? v : "all";
}

function loadPrefs(raw: unknown): Prefs {
  const p: Prefs = { lang: "auto", rtkRange: "all", ecoRange: "all" };
  if (isPlainObject(raw)) {
    if (raw.lang === "auto" || raw.lang === "zh" || raw.lang === "en") p.lang = raw.lang;
    p.rtkRange = validRtkRange(raw.rtkRange);
    p.ecoRange = validEcoRange(raw.ecoRange);
  }
  return p;
}

function loadBackups(raw: unknown): Record<string, BackupRecord> {
  const out: Record<string, BackupRecord> = {};
  if (!isPlainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainObject(v)) continue;
    if (
      typeof v.kind !== "string" ||
      typeof v.key !== "string" ||
      typeof v.path !== "string" ||
      typeof v.beforeHash !== "string" ||
      typeof v.afterHash !== "string" ||
      typeof v.at !== "number" ||
      !isPlainObject(v.label) ||
      typeof v.label.zh !== "string" ||
      typeof v.label.en !== "string" ||
      typeof v.hadFile !== "boolean"
    )
      continue;
    if (v.kind === "hooks") {
      if (typeof v.eventName !== "string" || typeof v.hadSection !== "boolean") continue;
      out[k] = v as unknown as BackupRecord;
    } else if (v.kind === "baseUrl") {
      if (v.previous !== null && typeof v.previous !== "string") continue;
      if (typeof v.hadEnv !== "boolean" || typeof v.hadKey !== "boolean") continue;
      out[k] = v as unknown as BackupRecord;
    }
  }
  return out;
}

function unavailableColumn(id: "rtk" | "ecotokens"): StatsColumn {
  return {
    id,
    title: id === "rtk" ? "RTK" : "ecotokens",
    binary: "",
    range: "all",
    rangeOptions: id === "rtk" ? RTK_RANGES : ECO_RANGES,
    command: "",
    scope: { zh: "未执行", en: "Not run" },
    state: "unavailable",
    reason: {
      zh: "检测服务未能完成初始化，未读取原生统计。",
      en: "Detection did not initialize; native stats were not read.",
    },
    metrics: [],
    checkedAt: Date.now(),
  };
}

function fallbackSnapshot(): Snapshot {
  const now = Date.now();
  const agents: AgentReport[] = AGENT_IDS.map((id) => ({
    id,
    name: id === "claude" ? "Claude Code" : id === "codex" ? "Codex" : "OpenCode v2",
    state: "failed" as State,
    version: "",
    bin: "",
    configPath: "",
    statusLine: { zh: "检测失败", en: "Detection failed" },
    segments: [
      {
        key: "detection",
        title: { zh: "检测", en: "Detection" },
        state: "failed",
        evidence: {
          zh: "检测过程抛出异常，请重新刷新或查看 Orca 插件日志。",
          en: "Detection threw; refresh again or check the Orca plugin logs.",
        },
        next: { zh: "点击刷新重试。", en: "Press refresh to retry." },
        checkedAt: now,
      },
    ],
    checkedAt: now,
  }));
  const views = buildViews(
    {
      env: resolveEnv(),
      tools: {} as any,
      net: {} as any,
      agents: [],
      fingerprints: { claude: "", codex: "", opencode: "" },
      checkedAt: now,
    },
    normalizeStored(undefined),
  );
  return {
    pluginVersion: VERSION,
    checkedAt: now,
    lang: "auto",
    agents,
    stats: { rtk: unavailableColumn("rtk"), ecotokens: unavailableColumn("ecotokens") },
    verification: views,
    backups: [],
    watch: { events: ["agent.status.changed", "workspace.changed"] },
  };
}

export default function activate(orca: OrcaWorkerApi) {
  let closed = false;
  let lifecycle = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let autoTimer: ReturnType<typeof setTimeout> | undefined;
  let autoEpoch = 0;
  let autoBusy = false;
  let pendingPlan: PendingPlan | undefined;
  let prefs: Prefs = { lang: "auto", rtkRange: "all", ecoRange: "all" };
  let backups: Record<string, BackupRecord> = {};
  let stored: Record<AgentId, StoredVerification> = {
    claude: blankVerification(),
    codex: blankVerification(),
    opencode: blankVerification(),
  };
  const disposers: { dispose?: () => void }[] = [];

  const ready = (async () => {
    try {
      const [p, b, v] = await Promise.all([
        orca.storage.get(PREFS_KEY),
        orca.storage.get(BACKUPS_KEY),
        orca.storage.get(VERIFY_KEY),
      ]);
      if (closed) return;
      prefs = loadPrefs(p);
      backups = loadBackups(b);
      stored = normalizeStored(v);
    } catch {}
  })();

  type AutoTarget = { id: AgentId; round: StoredVerification["auto"] };

  function pendingAutoTargets(): AutoTarget[] {
    return AGENT_IDS.flatMap((id) => {
      const auto = stored[id]?.auto;
      return auto && auto.pending ? [{ id, round: auto }] : [];
    });
  }

  function stopAutoTimer() {
    autoEpoch++;
    if (autoTimer !== undefined) {
      clearTimeout(autoTimer);
      autoTimer = undefined;
    }
  }

  function syncAutoTimer() {
    if (closed) return;
    if (pendingAutoTargets().length === 0) {
      stopAutoTimer();
      return;
    }
    if (autoTimer !== undefined) return;
    const epoch = ++autoEpoch;
    autoTimer = setTimeout(() => {
      if (closed || epoch !== autoEpoch) return;
      autoTimer = undefined;
      if (pendingAutoTargets().length === 0) return;
      syncAutoTimer();
      if (closed || autoBusy) return;
      const targets = pendingAutoTargets();
      if (!targets.length) return;
      autoBusy = true;
      const generation = lifecycle;
      const settle = () => {
        autoBusy = false;
        if (!closed && generation === lifecycle) syncAutoTimer();
      };
      void enqueue({ op: "scan" }, { fresh: true, autoPoll: { generation, targets } }).then(
        () => settle(),
        (e: any) => {
          if (!closed && generation === lifecycle) {
            try {
              orca.log("tokenpilot: auto-poll error: " + String(e?.message ?? e).slice(0, 300));
            } catch {}
          }
          settle();
        },
      );
    }, AUTO_POLL_MS);
  }

  void ready.then(
    () => syncAutoTimer(),
    () => syncAutoTimer(),
  );

  async function savePrefs() {
    try {
      await orca.storage.set(PREFS_KEY, prefs as any);
    } catch {}
  }
  async function saveBackups() {
    try {
      await orca.storage.set(BACKUPS_KEY, backups as any);
    } catch {}
  }
  async function saveVerifications() {
    try {
      await orca.storage.set(VERIFY_KEY, stored as any);
    } catch {}
  }

  const listAgents = () => orca.host.call("agents.list", {});

  async function handleVerify(
    id: AgentId,
    kind: "self" | "explicit" | "start" | "check" | "cancel",
    detection: Detection,
  ): Promise<L | undefined> {
    const s = stored[id] ?? (stored[id] = blankVerification());
    if (kind === "self") {
      const r = await selfCheck(detection, id);
      s.self = r as StoredTier;
      await saveVerifications();
      return { zh: "后端自检已完成。", en: "Backend self-check finished." };
    }
    if (kind === "explicit") {
      const r = await explicitCheck(detection, id);
      s.explicit = r as StoredTier;
      await saveVerifications();
      return { zh: "显式运行已完成。", en: "Explicit run finished." };
    }
    if (kind === "start") {
      s.auto = await autoStart(detection, id, listAgents);
      await saveVerifications();
      return;
    }
    if (kind === "check") {
      s.auto = await autoCheck(detection, id, s.auto, listAgents);
      await saveVerifications();
      return;
    }
    s.auto = blankAuto();
    await saveVerifications();
    return { zh: "已取消自动改写验证。", en: "Auto-rewrite verification cancelled." };
  }

  async function execute(
    req: Action,
    opts: {
      fresh?: boolean;
      quiet?: boolean;
      autoPoll?: { generation: number; targets: AutoTarget[] };
    } = {},
  ): Promise<Reply> {
    await ready;
    const autoPoll = opts.autoPoll;
    const autoActive = () => !closed && !!autoPoll && autoPoll.generation === lifecycle;
    if (autoPoll && !autoActive()) return { data: fallbackSnapshot() as Snapshot };
    const fresh = opts.fresh ?? true;
    const env = resolveEnv();
    let detection: Detection | null = null;
    let error: ErrorCode | undefined;
    let errorDetail: L | undefined;
    let preview: PlanPreview | undefined;
    let message: L | undefined;
    let autoCandidates: AutoTarget[] = [];
    const autoResults: { id: AgentId; round: StoredVerification["auto"]; next: StoredVerification["auto"] }[] = [];
    if (autoPoll) {
      autoCandidates = autoPoll.targets.filter(
        (t) => stored[t.id]?.auto === t.round && t.round.pending,
      );
      if (!autoCandidates.length) return { data: fallbackSnapshot() as Snapshot };
    }

    try {
      detection = await detectAll(env, backups, { fresh });
    } catch (e: any) {
      try {
        orca.log("tokenpilot: detection error: " + String(e?.message ?? e).slice(0, 300));
      } catch {}
      const snap = fallbackSnapshot();
      snap.lang = prefs.lang;
      return { data: JSON.parse(JSON.stringify(snap)) as Snapshot, error: "worker" };
    }

    if (autoPoll && !autoActive()) return { data: fallbackSnapshot() as Snapshot };

    try {
      if (autoPoll) {
        for (const cand of autoCandidates) {
          if (!autoActive()) return { data: fallbackSnapshot() as Snapshot };
          if (stored[cand.id]?.auto !== cand.round || !cand.round.pending) continue;
          try {
            const next = await autoCheck(detection, cand.id, cand.round, listAgents);
            if (!autoActive()) return { data: fallbackSnapshot() as Snapshot };
            if (stored[cand.id]?.auto === cand.round) {
              autoResults.push({ id: cand.id, round: cand.round, next });
            }
          } catch (e: any) {
            if (!closed) {
              try {
                orca.log("tokenpilot: auto-check error: " + String(e?.message ?? e).slice(0, 300));
              } catch {}
            }
          }
        }
      } else {
        switch (req.op) {
        case "open":
        case "scan":
          break;
        case "prefs": {
          if (req.lang && ["auto", "zh", "en"].includes(req.lang)) {
            prefs.lang = req.lang;
            await savePrefs();
          }
          break;
        }
        case "stats": {
          let changed = false;
          if (req.rtkRange && validRtkRange(req.rtkRange) === req.rtkRange && req.rtkRange !== prefs.rtkRange) {
            prefs.rtkRange = req.rtkRange;
            changed = true;
          }
          if (req.ecoRange && validEcoRange(req.ecoRange) === req.ecoRange && req.ecoRange !== prefs.ecoRange) {
            prefs.ecoRange = req.ecoRange;
            changed = true;
          }
          if (changed) await savePrefs();
          break;
        }
        case "resetStats": {
          orca.log(`tokenpilot: resetStats ${req.id}`);
          const result = await resetStats(env, req.id);
          if (result.ok) message = result.message;
          else {
            error = "unavailable";
            errorDetail = result.message;
          }
          break;
        }
        case "plan": {
          if (!req.repair) throw new PlanError("unsupported");
          pendingPlan = await buildPlan(req.repair, {
            env,
            rtkPath: detection.tools.rtk.path,
            proxyPort: detection.net.proxyPort,
            backups,
          });
          preview = pendingPlan.preview;
          message = {
            zh: "请核对影响范围，并在两分钟内确认或取消。",
            en: "Review the impact and confirm or cancel within two minutes.",
          };
          break;
        }
        case "cancel": {
          pendingPlan = undefined;
          message = {
            zh: "已取消预览，未写入任何文件。",
            en: "Preview cancelled; no file was written.",
          };
          break;
        }
        case "apply": {
          const p = pendingPlan;
          pendingPlan = undefined;
          if (!p || !req.token || p.preview.token !== req.token)
            throw new PlanError("stale", {
              zh: "预览已失效或已取消，请重新生成预览。",
              en: "The preview expired or was cancelled; generate a new one.",
            });
          const result = await p.commit();
          if (result.record) {
            backups[result.record.key] = result.record;
            await saveBackups();
          }
          if (result.removeKey) {
            delete backups[result.removeKey];
            await saveBackups();
          }
          message = {
            zh: "已写入并完成复检；结果见下方重新检测后的状态。",
            en: "Written and re-checked; see the refreshed state below.",
          };
          detection = await detectAll(env, backups, { fresh: true });
          break;
        }
        case "verify": {
          if (!AGENT_IDS.includes(req.id)) throw new PlanError("unsupported");
          const kinds = ["self", "explicit", "start", "check", "cancel"];
          if (!kinds.includes(req.kind)) throw new PlanError("unsupported");
          message = await handleVerify(req.id, req.kind, detection);
          syncAutoTimer();
          break;
        }
        default:
          throw new PlanError("unsupported");
        }
      }
    } catch (e: any) {
      if (e instanceof PlanError) {
        error = e.code;
        errorDetail = e.detail;
      } else {
        error = "unknown";
        try {
          orca.log("tokenpilot: action error: " + String(e?.message ?? e).slice(0, 300));
        } catch {}
      }
      if (req && req.op === "apply") {
        try {
          detection = await detectAll(env, backups, { fresh: true });
        } catch {}
      }
    }

    const det = detection!;
    const [rtkCol, ecoCol] = await Promise.all([
      rtkStats(det.tools.rtk, prefs.rtkRange),
      ecoStats(det.tools.ecotokens, prefs.ecoRange),
    ]);
    if (autoPoll) {
      if (!autoActive()) return { data: fallbackSnapshot() as Snapshot };
      for (const r of autoResults) {
        if (stored[r.id]?.auto !== r.round || !r.round.pending) continue;
        stored[r.id].auto = r.next;
      }
      syncAutoTimer();
    }
    const views = buildViews(det, stored);
    const agents: AgentReport[] = det.agents.map((a) => {
      const v = views[a.id];
      if (a.state === "configured" && v.auto.phase === "verified")
        return { ...a, state: "verified" as State };
      return a;
    });
    const snapshot: Snapshot = {
      pluginVersion: VERSION,
      checkedAt: Date.now(),
      lang: prefs.lang,
      agents,
      stats: { rtk: rtkCol, ecotokens: ecoCol },
      verification: views,
      backups: Object.entries(backups)
        .map(([key, b]) => ({ key, label: b.label, at: b.at }))
        .sort((a, b) => b.at - a.at),
      watch: { events: ["agent.status.changed", "workspace.changed"] },
    };
    const clean = JSON.parse(JSON.stringify(snapshot)) as Snapshot;
    try {
      orca.panels.post("change", clean);
    } catch {}
    const reply: Reply = {
      data: clean,
      ...(preview ? { plan: JSON.parse(JSON.stringify(preview)) as PlanPreview } : {}),
      ...(message ? { message } : {}),
      ...(error ? { error, ...(errorDetail ? { errorDetail } : {}) } : {}),
    };
    return JSON.parse(JSON.stringify(reply)) as Reply;
  }

  let tail: Promise<void> = Promise.resolve();
  function enqueue(
    req: Action,
    opts?: {
      fresh?: boolean;
      quiet?: boolean;
      autoPoll?: { generation: number; targets: AutoTarget[] };
    },
  ): Promise<Reply> {
    const task = tail.then(() => execute(req, opts));
    tail = task.then(
      () => {},
      () => {},
    );
    return task;
  }

  orca.panels.handle("tokenpilot", (req) => enqueue(req));

  function schedule() {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!closed) void enqueue({ op: "scan" }, { fresh: false });
    }, 800);
  }

  const offAgent = orca.events.on("agent.status.changed", () => schedule());
  const offWorkspace = orca.events.on("workspace.changed", () => schedule());
  disposers.push(offAgent, offWorkspace);

  cleanup = () => {
    closed = true;
    lifecycle++;
    stopAutoTimer();
    if (timer) clearTimeout(timer);
    pendingPlan = undefined;
    for (const d of disposers) {
      try {
        d.dispose?.();
      } catch {}
    }
    disposers.length = 0;
    cleanup = undefined;
  };
}

let cleanup: (() => void) | undefined;

export function deactivate() {
  cleanup?.();
}
