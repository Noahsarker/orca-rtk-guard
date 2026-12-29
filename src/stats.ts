import type { L, StatsColumn, StatsState } from "./protocol";
import { exec, findExecutable, firstLine, type EnvPaths, type ToolInfo } from "./env";

export async function resetStats(
  env: EnvPaths,
  id: StatsColumn["id"] | "all",
): Promise<{ ok: boolean; message: L }> {
  if (id === "all") {
    const results = await Promise.all([resetStats(env, "rtk"), resetStats(env, "ecotokens")]);
    return {
      ok: results.every((r) => r.ok),
      message: {
        zh: results.map((r) => r.message.zh).join(" "),
        en: results.map((r) => r.message.en).join(" "),
      },
    };
  }
  if (id !== "rtk" && id !== "ecotokens")
    return { ok: false, message: { zh: "未知统计后端。", en: "Unknown stats backend." } };
  const bin = findExecutable(env, id);
  if (!bin) return {
    ok: false,
    message: { zh: `未找到 ${id} 可执行文件。`, en: `${id} executable not found.` },
  };
  const args = id === "rtk" ? ["gain", "--reset", "--yes"] : ["clear", "--all", "--yes"];
  const result = await exec(bin, args);
  if (result.ok) return {
    ok: true,
    message: { zh: `${id} 统计已清空。`, en: `Cleared ${id} stats.` },
  };
  const reason = firstLine(result.stderr.trim() || result.stdout.trim()) ||
    (result.code !== null ? `exit ${result.code}` : result.signal || result.error);
  return {
    ok: false,
    message: { zh: `清空 ${id} 统计失败：${reason}`, en: `Failed to clear ${id} stats: ${reason}` },
  };
}

const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const nonNeg = (v: unknown): v is number => num(v) && v >= 0;
const fmtInt = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n));
const pct = (n: number) => n.toFixed(2) + "%";

export const RTK_RANGES: { value: string; label: L }[] = [
  { value: "all", label: { zh: "累计（原生 summary）", en: "All-time (native summary)" } },
  { value: "daily", label: { zh: "按日（-d）", en: "Daily (-d)" } },
  { value: "weekly", label: { zh: "按周（-w）", en: "Weekly (-w)" } },
  { value: "byPipeline", label: { zh: "按管道（--by-pipeline）", en: "By pipeline (--by-pipeline)" } },
];

export const ECO_RANGES: { value: string; label: L }[] = [
  { value: "today", label: { zh: "今日（today）", en: "Today (today)" } },
  { value: "week", label: { zh: "本周（week）", en: "This week (week)" } },
  { value: "month", label: { zh: "本月（month）", en: "This month (month)" } },
  { value: "all", label: { zh: "累计（all）", en: "All-time (all)" } },
];

function baseColumn(
  id: "rtk" | "ecotokens",
  title: string,
  tool: ToolInfo,
  ranges: { value: string; label: L }[],
  range: string,
  command: string,
  scope: L,
): StatsColumn {
  return {
    id,
    title,
    binary: tool.path,
    range,
    rangeOptions: ranges,
    command,
    scope,
    state: "unavailable",
    metrics: [],
    checkedAt: Date.now(),
  };
}

function execFailure(
  state: StatsState,
  reason: L,
  timeoutMs: number,
  tool: string,
  r: { error?: string; code: number | null; stderr: string },
): { state: StatsState; reason: L } {
  if (r.error === "timeout")
    return {
      state: "timeout",
      reason: {
        zh: `${tool} 执行超时（${timeoutMs} ms）`,
        en: `${tool} timed out after ${timeoutMs} ms`,
      },
    };
  if (r.error === "spawn")
    return {
      state: "error",
      reason: {
        zh: `无法执行 ${tool}（spawn 失败）`,
        en: `Could not execute ${tool} (spawn failed)`,
      },
    };
  const tail = firstLine(r.stderr, 140);
  return {
    state,
    reason: {
      zh: `${tool} 退出码 ${r.code ?? "未知"}${tail ? "：" + tail : ""}`,
      en: `${tool} exited with code ${r.code ?? "unknown"}${tail ? ": " + tail : ""}`,
    },
  };
}

function parseFailure(state: StatsState, reason: L): { state: StatsState; reason: L } {
  return { state, reason };
}

export async function rtkStats(tool: ToolInfo, rangeInput: string): Promise<StatsColumn> {
  const range = RTK_RANGES.some((r) => r.value === rangeInput) ? rangeInput : "all";
  const args =
    range === "byPipeline"
      ? ["gain", "--by-pipeline", "--format", "json", "--text"]
      : [
          "gain",
          "--format",
          "json",
          "--text",
          ...(range === "daily" ? ["-d"] : range === "weekly" ? ["-w"] : []),
        ];
  const command = "rtk " + args.join(" ");
  const scope: L =
    range === "byPipeline"
      ? { zh: "原生 --by-pipeline；窗口由 window_days 给出（默认 30 天）", en: "Native --by-pipeline; window given by window_days (default 30 days)" }
      : range === "daily"
        ? { zh: "原生累计 summary + 按日明细（-d）", en: "Native all-time summary + daily breakdown (-d)" }
        : range === "weekly"
          ? { zh: "原生累计 summary + 按周明细（-w）", en: "Native all-time summary + weekly breakdown (-w)" }
          : { zh: "原生累计 summary（全时段）", en: "Native all-time summary (no range flag)" };
  const col = baseColumn("rtk", "RTK", tool, RTK_RANGES, range, command, scope);
  if (!tool.path) {
    col.state = "unavailable";
    col.reason = { zh: "未找到 rtk 可执行文件，无法读取原生统计。", en: "rtk executable not found; native stats unavailable." };
    return col;
  }
  if (!tool.semver) {
    col.state = "unavailable";
    col.reason = { zh: "无法读取 rtk 版本，未执行统计命令。", en: "Could not read rtk version; stats command was not run." };
    return col;
  }
  const timeoutMs = 6500;
  const r = await exec(tool.path, args, { timeoutMs });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, timeoutMs, "rtk gain", r);
    col.state = f.state;
    col.reason = f.reason;
    return col;
  }
  const text = r.stdout.trim();
  if (!text) {
    col.state = "empty";
    col.reason = { zh: "rtk gain 未输出任何内容。", en: "rtk gain produced no output." };
    return col;
  }
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    const f = parseFailure("parse", {
      zh: "rtk gain 输出不是有效 JSON。",
      en: "rtk gain output is not valid JSON.",
    });
    col.state = f.state;
    col.reason = f.reason;
    return col;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    col.state = "parse";
    col.reason = { zh: "rtk gain JSON 结构不是对象。", en: "rtk gain JSON is not an object." };
    return col;
  }
  if (range === "byPipeline") {
    if (!nonNeg(parsed.window_days) || !Array.isArray(parsed.by_pipeline)) {
      col.state = "parse";
      col.reason = {
        zh: "rtk gain --by-pipeline 缺少 window_days 或 by_pipeline 数组。",
        en: "rtk gain --by-pipeline is missing window_days or by_pipeline[].",
      };
      return col;
    }
    const rows: string[][] = [];
    for (const row of parsed.by_pipeline) {
      if (
        !row ||
        typeof row !== "object" ||
        typeof row.name !== "string" ||
        !nonNeg(row.calls) ||
        !nonNeg(row.tokens_in) ||
        !nonNeg(row.tokens_out) ||
        !nonNeg(row.saved)
      ) {
        col.state = "parse";
        col.reason = {
          zh: "by_pipeline 行缺少 name/calls/tokens_in/tokens_out/saved 数值字段。",
          en: "A by_pipeline row is missing numeric name/calls/tokens_in/tokens_out/saved fields.",
        };
        return col;
      }
      rows.push([
        row.name,
        fmtInt(row.calls),
        fmtInt(row.tokens_in),
        fmtInt(row.tokens_out),
        fmtInt(row.saved),
      ]);
    }
    if (!rows.length) {
      col.state = "empty";
      col.reason = {
        zh: `原生窗口 ${parsed.window_days} 天内没有管道记录。`,
        en: `No pipeline records in the native ${parsed.window_days}-day window.`,
      };
      return col;
    }
    col.state = "ok";
    col.metrics = [
      { label: { zh: "原生窗口", en: "Native window" }, value: `${parsed.window_days} 天 / days` },
    ];
    col.table = {
      title: { zh: "按管道（原生 by_pipeline）", en: "By pipeline (native by_pipeline)" },
      headers: [
        { zh: "管道", en: "Pipeline" },
        { zh: "调用", en: "Calls" },
        { zh: "输入 tokens", en: "Input tokens" },
        { zh: "输出 tokens", en: "Output tokens" },
        { zh: "节省 tokens", en: "Saved tokens" },
      ],
      rows,
    };
    col.raw = JSON.stringify(parsed, null, 2).slice(0, 8000);
    return col;
  }
  const s = parsed.summary;
  if (
    !s ||
    typeof s !== "object" ||
    !nonNeg(s.total_commands) ||
    !nonNeg(s.total_input) ||
    !nonNeg(s.total_output) ||
    !nonNeg(s.total_saved)
  ) {
    col.state = "parse";
    col.reason = {
      zh: "rtk gain 缺少 summary（total_commands/total_input/total_output/total_saved）。",
      en: "rtk gain is missing summary (total_commands/total_input/total_output/total_saved).",
    };
    return col;
  }
  if (s.total_commands === 0) {
    col.state = "empty";
    col.reason = {
      zh: "原生统计为 0 条命令记录（没有可展示的节省）。",
      en: "Native stats contain 0 command records (no savings to show).",
    };
    return col;
  }
  col.state = "ok";
  col.metrics = [
    { label: { zh: "命令数", en: "Commands" }, value: fmtInt(s.total_commands) },
    { label: { zh: "输入 tokens", en: "Input tokens" }, value: fmtInt(s.total_input) },
    { label: { zh: "输出 tokens", en: "Output tokens" }, value: fmtInt(s.total_output) },
    { label: { zh: "节省 tokens", en: "Saved tokens" }, value: fmtInt(s.total_saved) },
  ];
  if (num(s.avg_savings_pct))
    col.metrics.push({
      label: { zh: "平均节省比例（原生）", en: "Avg savings % (native)" },
      value: pct(s.avg_savings_pct),
    });
  if (range === "daily" || range === "weekly") {
    const key = range === "daily" ? "daily" : "weekly";
    const arr = parsed[key];
    if (!Array.isArray(arr)) {
      col.state = "parse";
      col.reason = {
        zh: `rtk gain ${range === "daily" ? "-d" : "-w"} 缺少 ${key} 明细数组。`,
        en: `rtk gain ${range === "daily" ? "-d" : "-w"} is missing the ${key}[] breakdown.`,
      };
      col.metrics = [];
      return col;
    }
    const rows: string[][] = [];
    for (const row of arr) {
      if (
        !row ||
        typeof row !== "object" ||
        !nonNeg(row.commands) ||
        !nonNeg(row.input_tokens) ||
        !nonNeg(row.output_tokens) ||
        !nonNeg(row.saved_tokens) ||
        !num(row.savings_pct)
      ) {
        col.state = "parse";
        col.reason = {
          zh: `${key} 明细行缺少 commands/input_tokens/output_tokens/saved_tokens/savings_pct 字段。`,
          en: `A ${key} row is missing commands/input_tokens/output_tokens/saved_tokens/savings_pct fields.`,
        };
        col.metrics = [];
        return col;
      }
      if (range === "daily") {
        if (typeof row.date !== "string") {
          col.state = "parse";
          col.reason = { zh: "daily 行缺少 date。", en: "A daily row is missing date." };
          col.metrics = [];
          return col;
        }
        rows.push([
          row.date,
          fmtInt(row.commands),
          fmtInt(row.input_tokens),
          fmtInt(row.output_tokens),
          fmtInt(row.saved_tokens),
          pct(row.savings_pct),
        ]);
      } else {
        if (typeof row.week_start !== "string" || typeof row.week_end !== "string") {
          col.state = "parse";
          col.reason = {
            zh: "weekly 行缺少 week_start/week_end。",
            en: "A weekly row is missing week_start/week_end.",
          };
          col.metrics = [];
          return col;
        }
        rows.push([
          `${row.week_start} ~ ${row.week_end}`,
          fmtInt(row.commands),
          fmtInt(row.input_tokens),
          fmtInt(row.output_tokens),
          fmtInt(row.saved_tokens),
          pct(row.savings_pct),
        ]);
      }
    }
    if (!rows.length) {
      col.state = "empty";
      col.reason = {
        zh: "原生统计 summary 非零，但明细数组为空。",
        en: "Native summary is non-zero but the breakdown array is empty.",
      };
      col.metrics = [];
      return col;
    }
    col.table = {
      title:
        range === "daily"
          ? { zh: "按日（原生 daily）", en: "Daily (native daily)" }
          : { zh: "按周（原生 weekly）", en: "Weekly (native weekly)" },
      headers: [
        { zh: range === "daily" ? "日期" : "周区间", en: range === "daily" ? "Date" : "Week" },
        { zh: "命令", en: "Commands" },
        { zh: "输入 tokens", en: "Input tokens" },
        { zh: "输出 tokens", en: "Output tokens" },
        { zh: "节省 tokens", en: "Saved tokens" },
        { zh: "节省比例", en: "Savings %" },
      ],
      rows,
    };
  }
  col.raw = JSON.stringify(parsed, null, 2).slice(0, 8000);
  return col;
}

function familyRows(obj: unknown, max = 12): string[][] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const rows: { label: string; count: number; before: number; after: number; pct: number | null }[] = [];
  for (const [name, v] of Object.entries(obj as Record<string, any>)) {
    if (
      !v ||
      typeof v !== "object" ||
      !nonNeg(v.count) ||
      !nonNeg(v.tokens_before) ||
      !nonNeg(v.tokens_after)
    )
      continue;
    rows.push({
      label: name,
      count: v.count,
      before: v.tokens_before,
      after: v.tokens_after,
      pct: num(v.savings_pct) ? v.savings_pct : null,
    });
  }
  rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return rows.slice(0, max).map((r) => [
    r.label,
    fmtInt(r.count),
    fmtInt(r.before),
    fmtInt(r.after),
    r.pct === null ? "—" : pct(r.pct),
  ]);
}

export async function ecoStats(tool: ToolInfo, rangeInput: string): Promise<StatsColumn> {
  const range = ECO_RANGES.some((r) => r.value === rangeInput) ? rangeInput : "all";
  const args = ["gain", "--json", "--period", range];
  const command = "ecotokens " + args.join(" ");
  const scope: L = {
    zh: `原生口径 --period ${range}；数值直接来自 ecotokens，不与 RTK 相加`,
    en: `Native --period ${range}; values come from ecotokens and are never summed with RTK`,
  };
  const col = baseColumn("ecotokens", "ecotokens", tool, ECO_RANGES, range, command, scope);
  if (!tool.path) {
    col.state = "unavailable";
    col.reason = { zh: "未找到 ecotokens 可执行文件，无法读取原生统计。", en: "ecotokens executable not found; native stats unavailable." };
    return col;
  }
  if (!tool.semver) {
    col.state = "unavailable";
    col.reason = { zh: "无法读取 ecotokens 版本，未执行统计命令。", en: "Could not read ecotokens version; stats command was not run." };
    return col;
  }
  const timeoutMs = 6500;
  const r = await exec(tool.path, args, { timeoutMs });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, timeoutMs, "ecotokens gain", r);
    col.state = f.state;
    col.reason = f.reason;
    return col;
  }
  const text = r.stdout.trim();
  if (!text) {
    col.state = "empty";
    col.reason = { zh: "ecotokens gain 未输出任何内容。", en: "ecotokens gain produced no output." };
    return col;
  }
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    col.state = "parse";
    col.reason = { zh: "ecotokens gain 输出不是有效 JSON。", en: "ecotokens gain output is not valid JSON." };
    return col;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    col.state = "parse";
    col.reason = { zh: "ecotokens gain JSON 结构不是对象。", en: "ecotokens gain JSON is not an object." };
    return col;
  }
  if (typeof parsed.period === "string" && parsed.period !== range) {
    col.state = "parse";
    col.reason = {
      zh: `返回的 period=${parsed.period} 与请求的 ${range} 不一致。`,
      en: `Returned period=${parsed.period} does not match requested ${range}.`,
    };
    return col;
  }
  if (
    !nonNeg(parsed.total_interceptions) ||
    !nonNeg(parsed.total_tokens_before) ||
    !nonNeg(parsed.total_tokens_after)
  ) {
    col.state = "parse";
    col.reason = {
      zh: "ecotokens gain 缺少 total_interceptions/total_tokens_before/total_tokens_after 字段。",
      en: "ecotokens gain is missing total_interceptions/total_tokens_before/total_tokens_after.",
    };
    return col;
  }
  if (parsed.total_interceptions === 0) {
    col.state = "empty";
    col.reason = {
      zh: `原生口径 ${range} 内为 0 次拦截（没有可展示的节省）。`,
      en: `Native ${range} scope has 0 interceptions (no savings to show).`,
    };
    return col;
  }
  if (!num(parsed.total_savings_pct)) {
    col.state = "parse";
    col.reason = {
      zh: "ecotokens gain 缺少 total_savings_pct 数值字段。",
      en: "ecotokens gain is missing the numeric total_savings_pct field.",
    };
    return col;
  }
  col.state = "ok";
  col.metrics = [
    { label: { zh: "拦截次数", en: "Interceptions" }, value: fmtInt(parsed.total_interceptions) },
    { label: { zh: "压缩前 tokens", en: "Tokens before" }, value: fmtInt(parsed.total_tokens_before) },
    { label: { zh: "压缩后 tokens", en: "Tokens after" }, value: fmtInt(parsed.total_tokens_after) },
    { label: { zh: "节省比例（原生）", en: "Savings % (native)" }, value: pct(parsed.total_savings_pct) },
    {
      label: { zh: "预计节省费用（原生）", en: "Cost avoided (native)" },
      value: num(parsed.cost_avoided_usd)
        ? "$" + parsed.cost_avoided_usd.toFixed(2)
        : parsed.cost_avoided_usd === null || parsed.cost_avoided_usd === undefined
          ? "— (原生未估算 / not estimated)"
          : "—",
    },
  ];
  const family = familyRows(parsed.by_family);
  if (family.length) {
    col.table = {
      title: { zh: "按类型（原生 by_family）", en: "By family (native by_family)" },
      headers: [
        { zh: "类型", en: "Family" },
        { zh: "次数", en: "Count" },
        { zh: "压缩前", en: "Before" },
        { zh: "压缩后", en: "After" },
        { zh: "节省比例", en: "Savings %" },
      ],
      rows: family,
    };
  }
  const agent = familyRows(parsed.by_agent);
  if (agent.length) {
    col.extraTables = [
      {
        title: { zh: "按智能体（原生 by_agent）", en: "By agent (native by_agent)" },
        headers: [
          { zh: "智能体", en: "Agent" },
          { zh: "次数", en: "Count" },
          { zh: "压缩前", en: "Before" },
          { zh: "压缩后", en: "After" },
          { zh: "节省比例", en: "Savings %" },
        ],
        rows: agent,
      },
    ];
  }
  col.raw = JSON.stringify(parsed, null, 2).slice(0, 8000);
  return col;
}

export type RtkCounter =
  | { ok: true; commands: number; saved: number }
  | { ok: false; reason: L };

export async function rtkCounter(tool: ToolInfo): Promise<RtkCounter> {
  if (!tool.path || !tool.semver)
    return {
      ok: false,
      reason: { zh: "RTK 不可用或版本未知，无法读取原生计数。", en: "RTK unavailable or version unknown; cannot read native counters." },
    };
  const r = await exec(tool.path, ["gain", "--format", "json", "--text"], { timeoutMs: 6500 });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, 6500, "rtk gain", r);
    return { ok: false, reason: f.reason! };
  }
  try {
    const p = JSON.parse(r.stdout.trim());
    const s = p?.summary;
    if (!nonNeg(s?.total_commands) || !nonNeg(s?.total_saved))
      return {
        ok: false,
        reason: { zh: "rtk gain JSON 缺少 summary.total_commands/total_saved。", en: "rtk gain JSON is missing summary.total_commands/total_saved." },
      };
    return { ok: true, commands: s.total_commands, saved: s.total_saved };
  } catch {
    return {
      ok: false,
      reason: { zh: "rtk gain 输出不是有效 JSON。", en: "rtk gain output is not valid JSON." },
    };
  }
}

export type EcoCounter =
  | {
      ok: true;
      interceptions: number;
      savedTokens: number;
      opencodeInterceptions: number | null;
    }
  | { ok: false; reason: L };

export async function ecoCounter(tool: ToolInfo): Promise<EcoCounter> {
  if (!tool.path || !tool.semver)
    return {
      ok: false,
      reason: { zh: "ecotokens 不可用或版本未知，无法读取原生计数。", en: "ecotokens unavailable or version unknown; cannot read native counters." },
    };
  const r = await exec(tool.path, ["gain", "--json", "--period", "today"], { timeoutMs: 6500 });
  if (!r.ok) {
    const f = execFailure("error", { zh: "", en: "" }, 6500, "ecotokens gain", r);
    return { ok: false, reason: f.reason! };
  }
  try {
    const p = JSON.parse(r.stdout.trim());
    if (
      !nonNeg(p?.total_interceptions) ||
      !nonNeg(p?.total_tokens_before) ||
      !nonNeg(p?.total_tokens_after)
    )
      return {
        ok: false,
        reason: {
          zh: "ecotokens gain JSON 缺少 total_interceptions/total_tokens_before/total_tokens_after。",
          en: "ecotokens gain JSON is missing total_interceptions/total_tokens_before/total_tokens_after.",
        },
      };
    let opencode: number | null = null;
    const agents = p.by_agent;
    if (agents && typeof agents === "object" && !Array.isArray(agents)) {
      let sum = 0;
      let saw = false;
      for (const [k, v] of Object.entries(agents as Record<string, any>)) {
        if (/opencode/i.test(k) && nonNeg(v?.count)) {
          sum += v.count;
          saw = true;
        }
      }
      if (saw) opencode = sum;
    }
    return {
      ok: true,
      interceptions: p.total_interceptions,
      savedTokens: p.total_tokens_before - p.total_tokens_after,
      opencodeInterceptions: opencode,
    };
  } catch {
    return {
      ok: false,
      reason: { zh: "ecotokens gain 输出不是有效 JSON。", en: "ecotokens gain output is not valid JSON." },
    };
  }
}
