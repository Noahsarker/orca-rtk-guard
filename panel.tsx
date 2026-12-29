import {
  atom,
  read,
  set,
  plugin,
  env,
  Stack,
  Row,
  Heading,
  Text,
  Badge,
  Button,
  IconButton,
  Card,
  Callout,
  Code,
  CodeView,
  RelativeTime,
  Select,
  Separator,
  Spinner,
  KeyValue,
  Table,
  Collapsible,
  type PanelContext,
  type Tone,
  type IconName,
} from "orca";
import type {
  Action,
  AgentId,
  AgentReport,
  AutoView,
  ErrorCode,
  L,
  PlanPreview,
  Reply,
  Segment,
  SegmentAction,
  Snapshot,
  State,
  StatsColumn,
  StatsState,
  TierResult,
  VerificationView,
} from "./protocol";

type Page = "overview" | "stats" | "settings" | AgentId;
type PanelError = { code?: ErrorCode; detail?: L };

const snapshotAtom = atom<Snapshot | null>(null);
const pageAtom = atom<Page>("overview");
const expandedAgentsAtom = atom<Partial<Record<AgentId, boolean>>>({});
const busyAtom = atom<boolean>(false);
const confirmResetAtom = atom<StatsColumn["id"] | null>(null);
const resettingAtom = atom<StatsColumn["id"] | null>(null);
const errorAtom = atom<PanelError | null>(null);
const noticeAtom = atom<L | null>(null);
const previewAtom = atom<PlanPreview | undefined>(undefined);

function locale(): "zh" | "en" {
  const d = read(snapshotAtom);
  const pref = d?.lang ?? "auto";
  if (pref === "zh") return "zh";
  if (pref === "en") return "en";
  return (env.locale || "").toLowerCase().startsWith("zh") ? "zh" : "en";
}

function t(zh: string, en: string): string {
  return locale() === "zh" ? zh : en;
}

function tx(value: L | undefined): string {
  if (!value) return "";
  return locale() === "zh" ? value.zh : value.en;
}

const STATE_LABEL: Record<State, L> = {
  verified: { zh: "已验证", en: "Verified" },
  configured: { zh: "已配置", en: "Configured" },
  missing: { zh: "配置缺失", en: "Missing" },
  outdated: { zh: "版本过旧", en: "Outdated" },
  unsupported: { zh: "不支持", en: "Unsupported" },
  unknown: { zh: "未知", en: "Unknown" },
  failed: { zh: "检测失败", en: "Check failed" },
};

const STATE_TONE: Record<State, Tone> = {
  verified: "success",
  configured: "success",
  missing: "warning",
  outdated: "warning",
  unsupported: "neutral",
  unknown: "neutral",
  failed: "danger",
};

const STATS_LABEL: Record<StatsState, L> = {
  ok: { zh: "正常", en: "OK" },
  empty: { zh: "无数据", en: "No data" },
  error: { zh: "执行失败", en: "Command failed" },
  timeout: { zh: "超时", en: "Timed out" },
  parse: { zh: "解析失败", en: "Parse failed" },
  unavailable: { zh: "不可用", en: "Unavailable" },
};

const STATS_TONE: Record<StatsState, Tone> = {
  ok: "success",
  empty: "warning",
  error: "danger",
  timeout: "warning",
  parse: "danger",
  unavailable: "neutral",
};

const AUTO_LABEL: Record<AutoView["phase"], L> = {
  idle: { zh: "可选", en: "Optional" },
  pending: { zh: "观察中", en: "Watching" },
  verified: { zh: "已验证", en: "Verified" },
  inconclusive: { zh: "证据不足", en: "Insufficient evidence" },
  failed: { zh: "验证失败", en: "Failed" },
};

const AUTO_TONE: Record<AutoView["phase"], Tone> = {
  idle: "neutral",
  pending: "accent",
  verified: "success",
  inconclusive: "warning",
  failed: "danger",
};

const TIER_LABEL: Record<TierResult["state"], L> = {
  ok: { zh: "通过", en: "Passed" },
  failed: { zh: "失败", en: "Failed" },
  unsupported: { zh: "不适用", en: "Not applicable" },
};

const TIER_TONE: Record<TierResult["state"], Tone> = {
  ok: "success",
  failed: "danger",
  unsupported: "neutral",
};

const ERROR_LABEL: Record<ErrorCode, L> = {
  stale: {
    zh: "预览已失效或已取消，请重新生成预览。",
    en: "The preview is stale or was cancelled; generate a new one.",
  },
  expired: {
    zh: "预览已过期（两分钟有效），请重新生成预览。",
    en: "The preview expired (valid for two minutes); generate a new one.",
  },
  busy: {
    zh: "后台正忙，请稍后重试。",
    en: "The worker is busy; try again shortly.",
  },
  unsafe: {
    zh: "目标文件不符合安全条件（符号链接、权限异常、非普通文件或过大），未写入。",
    en: "The target file failed safety checks (symlink, ownership/mode, non-regular file or too large); nothing was written.",
  },
  missing: {
    zh: "缺少必要的文件或可执行文件（例如 rtk），无法继续。",
    en: "A required file or executable (for example rtk) is missing.",
  },
  format: {
    zh: "配置文件格式无法安全修改，请先修正其语法或结构。",
    en: "The configuration format cannot be edited safely; fix its syntax or structure first.",
  },
  write: {
    zh: "写入失败，已尝试恢复原内容；请检查文件权限。",
    en: "Writing failed; the original content was restored where possible. Check file permissions.",
  },
  integrity: {
    zh: "写入后复检不一致，已尝试恢复；请人工核对文件内容。",
    en: "The post-write check failed; the original content was restored where possible. Review the file manually.",
  },
  notfound: {
    zh: "找不到要恢复的备份或对应配置。",
    en: "The backup or configuration to restore was not found.",
  },
  unsupported: {
    zh: "当前操作不受支持。",
    en: "This operation is not supported.",
  },
  same: {
    zh: "当前配置已经是目标状态，无需修改。",
    en: "The configuration already matches the target; nothing to change.",
  },
  unknown: {
    zh: "未知错误，请重试或查看 Orca 插件日志。",
    en: "Unknown error; retry or check the Orca plugin logs.",
  },
  timeout: {
    zh: "操作超时，未完成。",
    en: "The operation timed out and did not complete.",
  },
  unavailable: {
    zh: "服务或原生统计当前不可用。",
    en: "The service or native stats are unavailable.",
  },
  worker: {
    zh: "后台处理异常，请重试或查看 Orca 插件日志。",
    en: "The worker failed; retry or check the Orca plugin logs.",
  },
};

function errorText(code: ErrorCode): string {
  return tx(ERROR_LABEL[code] ?? ERROR_LABEL.unknown);
}

function go(page: Page) {
  set(confirmResetAtom, null);
  set(pageAtom, page);
  set(errorAtom, null);
  set(noticeAtom, null);
}

async function send(req: Action) {
  if (read(busyAtom)) return;
  const openPreview = read(previewAtom);
  if (openPreview && req.op !== "apply" && req.op !== "cancel") return;

  set(busyAtom, true);
  set(confirmResetAtom, null);
  if (req.op === "resetStats" && req.id !== "all") set(resettingAtom, req.id);
  set(errorAtom, null);
  set(noticeAtom, null);
  set(previewAtom, req.op === "apply" || req.op === "cancel" ? openPreview : undefined);

  try {
    const r: Reply = await plugin.request("tokenpilot", req, { timeoutMs: 60000 });
    if (!r || !r.data) throw new Error("malformed_reply");
    set(snapshotAtom, r.data);
    set(previewAtom, r.plan);
    if (r.error) {
      set(errorAtom, {
        code: r.error,
        ...(r.errorDetail ? { detail: r.errorDetail } : {}),
      });
      set(noticeAtom, null);
    } else {
      set(errorAtom, null);
      set(noticeAtom, r.message ?? null);
    }
  } catch (e: any) {
    const raw = typeof e?.code === "string" ? e.code : "";
    const code: ErrorCode =
      raw === "timeout" ? "timeout" : raw === "unavailable" ? "unavailable" : "worker";
    set(previewAtom, undefined);
    set(errorAtom, {
      code,
      detail: {
        zh: `无法与 TokenPilot 后台完成本次通信（${raw || "worker"}）。请确认插件仍处于启用状态，重新检查后再试。`,
        en: `The request to the TokenPilot worker did not complete (${raw || "worker"}). Confirm the plugin is still enabled, then scan again.`,
      },
    });
  } finally {
    set(resettingAtom, null);
    set(busyAtom, false);
  }
}

function stateBadge(state: State) {
  return <Badge tone={STATE_TONE[state]}>{tx(STATE_LABEL[state])}</Badge>;
}

function errorCallout(err: PanelError, locked: boolean) {
  const message = err.detail ? tx(err.detail) : err.code ? errorText(err.code) : t("操作失败。", "The action failed.");
  return (
    <Callout tone="danger" icon="error" title={t("操作未完成", "Action not completed")}>
      <Stack gap="sm">
        <Text size="sm">{message}</Text>
        {err.code && (
          <Text size="xs" muted>
            {t("错误代码：", "Error code: ") + err.code}
          </Text>
        )}
        <Row>
          <Button
            size="sm"
            variant="outline"
            icon="refresh"
            disabled={locked}
            onPress={() => send({ op: "scan" })}
          >
            {t("重新检查", "Scan again")}
          </Button>
        </Row>
      </Stack>
    </Callout>
  );
}

function actionIcon(action: SegmentAction): IconName {
  return action.repair.mode === "restore" ? "refresh" : "wrench";
}

function visibleSegment(seg: Segment) {
  return seg.key !== "interception" || seg.state === "failed";
}

function segmentRow(seg: Segment, showActions: boolean, chainVerified = false) {
  const busyNow = read(busyAtom);
  const hasPreview = !!read(previewAtom);
  const locked = busyNow || hasPreview;
  if (seg.key === "interception" && seg.state === "failed") {
    return (
      <Callout tone="danger" icon="warning" title={tx(seg.title)}>
        <Stack gap="xs">
          <Text size="sm">{tx(seg.evidence)}</Text>
          {seg.next && <Text size="sm" weight="medium">{tx(seg.next)}</Text>}
        </Stack>
      </Callout>
    );
  }
  const actions = seg.actions ?? [];
  const shown: State =
    chainVerified && seg.key !== "interception" && seg.state === "configured" ? "verified" : seg.state;
  return (
    <Stack gap="xs">
      <Row justify="between" align="start" gap="sm" wrap>
        <Text weight="semibold">{tx(seg.title)}</Text>
        <Badge tone={STATE_TONE[shown]}>{tx(STATE_LABEL[shown])}</Badge>
      </Row>
      <Text size="sm">{tx(seg.evidence)}</Text>
      {seg.next && (
        <Text size="sm" tone="accent" weight="medium">
          {t("下一步：", "Next: ") + tx(seg.next)}
        </Text>
      )}
      {showActions && actions.length > 0 && (
        <Row gap="sm" wrap>
          {actions.map((action, i) => (
            <Button
              key={"seg-action-" + i}
              size="sm"
              variant="outline"
              tone={action.tone ?? "neutral"}
              icon={actionIcon(action)}
              disabled={locked || !!action.disabled}
              onPress={() => send({ op: "plan", repair: action.repair })}
            >
              {tx(action.label)}
            </Button>
          ))}
        </Row>
      )}
      <Row gap="xs" align="center">
        <Text size="xs" muted>
          {t("最后检查：", "Checked: ")}
        </Text>
        <RelativeTime at={seg.checkedAt} format="short" muted />
      </Row>
    </Stack>
  );
}

function planPanel(plan: PlanPreview, busyNow: boolean) {
  return (
    <Callout
      tone="warning"
      icon="warning"
      title={tx(plan.title) || t("确认修改", "Confirm changes")}
    >
      <Stack gap="sm">
        <Text size="sm" weight="semibold">
          {t("将影响以下文件", "Files that will change")}
        </Text>
        {plan.files.map((file, i) => (
          <Code key={"plan-file-" + i} block>
            {file}
          </Code>
        ))}

        <Text size="sm" weight="semibold">
          {t("改动预览", "Preview of changes")}
        </Text>
        {plan.changes.map((change, i) => (
          <Stack key={"plan-change-" + i} gap="xs">
            <Text size="sm" weight="medium">
              {tx(change.target)}
            </Text>
            <Text size="sm" tone="danger">
              {t("修改前", "Before")}
            </Text>
            <Code block>{"- " + tx(change.before)}</Code>
            <Text size="sm" tone="success">
              {t("修改后", "After")}
            </Text>
            <Code block>{"+ " + tx(change.after)}</Code>
          </Stack>
        ))}

        {plan.notes.length > 0 && (
          <Stack gap="xs">
            <Text size="sm" weight="semibold">
              {t("影响与说明", "Impact and notes")}
            </Text>
            {plan.notes.map((note, i) => (
              <Text key={"plan-note-" + i} size="sm">
                {"• " + tx(note)}
              </Text>
            ))}
          </Stack>
        )}

        <Text size="sm" muted>
          {t(
            "确认后才会写入：写入前复查文件未变化，写入时保留原权限，写入后立即复检并在不一致时恢复。预览有效期至 ",
            "Nothing is written until you confirm. The file is re-checked before writing, its mode is kept, and it is verified and restored on mismatch right after writing. Preview valid until ",
          )}
          <RelativeTime at={plan.expiresAt} format="short" />
        </Text>

        <Row gap="sm" wrap>
          <Button
            tone="danger"
            icon="check"
            disabled={busyNow}
            onPress={() => send({ op: "apply", token: plan.token })}
          >
            {t("确认执行", "Confirm and apply")}
          </Button>
          <Button
            variant="ghost"
            icon="close"
            disabled={busyNow}
            onPress={() => send({ op: "cancel" })}
          >
            {t("取消", "Cancel")}
          </Button>
        </Row>
      </Stack>
    </Callout>
  );
}

function overview(d: Snapshot) {
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Heading level={2}>{t("链路总览", "Chain overview")}</Heading>
        <Text size="sm" muted>
          {t(
            "按智能体逐个链路分段显示状态、依据、最后检查时间与下一步。打开详情可查看修复、动态验证与回滚入口。",
            "Each agent chain is shown segment by segment with state, evidence, last check and next step. Open details for repairs, dynamic verification and rollback.",
          )}
        </Text>
      </Stack>

      <Callout
        tone="neutral"
        icon="info"
        title={t("只读打开，确认后写入", "Read-only on open; writes need confirmation")}
      >
        <Text size="sm">
          {t(
            "打开面板只读取配置、可执行文件与原生统计，不会自动修改配置、启停代理或安装工具。任何修复都先生成预览，由你确认后才写入，并保留仅含被改动段或键的备份用于回滚与复检。动态验证由你点击开始；开始观察后插件运行期间每 30 秒自动复检，也可随时手动复检或取消。",
            "Opening the panel only reads configuration, executables and native stats; it never edits configuration, starts/stops proxies or installs tools. Every repair first prepares a preview and writes only after you confirm, keeping a backup of just the touched section or key for rollback and re-check. Dynamic verification starts when you press it; once watching, the plugin re-checks every 30 seconds while running, and you can re-check manually or cancel at any time.",
          )}
        </Text>
      </Callout>

      {d.agents.map((agent) => agentCard(agent, d.verification[agent.id]?.auto))}
    </Stack>
  );
}

function agentCard(a: AgentReport, auto?: AutoView) {
  const expanded = !!read(expandedAgentsAtom)[a.id];
  const phase = auto?.phase ?? "idle";
  const busyNow = read(busyAtom);
  const hasPreview = !!read(previewAtom);
  const locked = busyNow || hasPreview;
  const ready = a.state === "configured" || a.state === "verified";
  return (
    <Card key={"agent-" + a.id}>
      <Stack gap="sm">
        <Row gap="sm" align="center" wrap>
          <Button
            variant="ghost"
            tooltip={expanded ? t("收起明细", "Collapse details") : t("展开明细", "Expand details")}
            onPress={() => {
              const current = read(expandedAgentsAtom);
              set(expandedAgentsAtom, { ...current, [a.id]: !current[a.id] });
            }}
          >
            {(expanded ? "▾ " : "▸ ") + a.name}
          </Button>
          {stateBadge(a.state)}
          <Text size="sm" muted>
            {a.version || t("未检测到版本", "Version unavailable")}
          </Text>
          <Text size="sm">{tx(a.statusLine)}</Text>
        </Row>
        {expanded && (
          <Stack gap="sm">
            {a.segments.filter(visibleSegment).map((seg) => (
              <Stack key={"card-" + a.id + "-" + seg.key} gap="sm">
                <Separator />
                {segmentRow(seg, false, a.state === "verified")}
              </Stack>
            ))}
            <Row justify="end" align="center" wrap gap="sm">
              {phase === "pending" ? (
                <>
                  <Text size="sm" muted>
                    {t("观察中…", "Watching…")}
                  </Text>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="close"
                    disabled={locked}
                    onPress={() => send({ op: "verify", id: a.id, kind: "cancel" })}
                  >
                    {t("取消", "Cancel")}
                  </Button>
                </>
              ) : phase === "verified" ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  icon="play"
                  tooltip={
                    phase === "inconclusive" && auto?.pending
                      ? t(
                          "点击将重新开始观察并重设基线；当前观察会结束。",
                          "Starting again restarts watching and resets the baseline; the current observation ends.",
                        )
                      : undefined
                  }
                  disabled={locked || !ready}
                  onPress={() => send({ op: "verify", id: a.id, kind: "start" })}
                >
                  {t("开始观察", "Start watching")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                icon="next"
                onPress={() => go(a.id)}
              >
                {t("详情与操作", "Details & actions")}
              </Button>
            </Row>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function agentPageOrFallback(d: Snapshot, current: string) {
  const agent = d.agents.find((a) => a.id === current);
  return agent ? agentPage(agent, d) : overview(d);
}

function agentPage(a: AgentReport, d: Snapshot) {
  const view: VerificationView = d.verification[a.id];
  const busyNow = read(busyAtom);
  const hasPreview = !!read(previewAtom);
  const locked = busyNow || hasPreview;
  return (
    <Stack gap="md">
      <Row justify="between" align="center" wrap gap="sm">
        <Button variant="ghost" size="sm" onPress={() => go("overview")}>
          {t("← 链路总览", "← Overview")}
        </Button>
        {stateBadge(a.state)}
      </Row>

      <Stack gap="sm">
        <Heading level={2}>{a.name}</Heading>
        <Text size="sm">{tx(a.statusLine)}</Text>
        <KeyValue
          items={[
            {
              label: t("版本", "Version"),
              value: a.version || "—",
              code: true,
            },
            {
              label: t("可执行文件", "Executable"),
              value: a.bin || t("未检测到", "Not found"),
              code: true,
            },
            {
              label: t("配置", "Config"),
              value: a.configPath || "—",
              code: true,
            },
          ]}
        />
        <Row gap="xs" align="center">
          <Text size="xs" muted>
            {t("最后检查：", "Checked: ")}
          </Text>
          <RelativeTime at={a.checkedAt} format="short" muted />
        </Row>
      </Stack>

      <Stack gap="sm">
        <Heading level={3}>{t("链路分段", "Chain segments")}</Heading>
        <Text size="sm" muted>
          {t(
            "修复按钮只生成预览，确认后才会写入；写入前复查文件未变化，写入后立即复检并在不一致时恢复。恢复入口仅在当前文件仍等于上次写入时可用。",
            "Repair buttons only prepare a preview and write after confirmation. The file is re-checked before writing, verified right after writing and restored on mismatch. Restore is available only while the file still equals the last write.",
          )}
        </Text>
        <Card>
          <Stack gap="sm">
            {a.segments.filter(visibleSegment).map((seg, i) => (
              <Stack key={"detail-" + a.id + "-" + seg.key} gap="sm">
                {i > 0 && <Separator />}
                {segmentRow(seg, true, a.state === "verified")}
              </Stack>
            ))}
          </Stack>
        </Card>
      </Stack>

      {verificationCard(a, view, locked)}
      {agentBackupsCard(a, d)}
    </Stack>
  );
}

function tierBlock(
  agentId: AgentId,
  kind: "self" | "explicit",
  title: string,
  description: string,
  result: TierResult | undefined,
  locked: boolean,
  runLabel: string,
  againLabel: string,
) {
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" wrap gap="sm">
        <Text weight="semibold">{title}</Text>
        {result && (
          <Badge tone={TIER_TONE[result.state]}>{tx(TIER_LABEL[result.state])}</Badge>
        )}
      </Row>
      <Text size="sm" muted>
        {description}
      </Text>
      {result && (
        <Stack gap="xs">
          <Text size="sm">{tx(result.detail)}</Text>
          <Row gap="xs" align="center">
            <Text size="xs" muted>
              {t("运行于：", "Ran: ")}
            </Text>
            <RelativeTime at={result.at} format="short" muted />
          </Row>
        </Stack>
      )}
      <Row>
        <Button
          size="sm"
          variant="outline"
          icon={result ? "refresh" : "play"}
          disabled={locked}
          onPress={() => send({ op: "verify", id: agentId, kind })}
        >
          {result ? againLabel : runLabel}
        </Button>
      </Row>
    </Stack>
  );
}

function autoBlock(agentId: AgentId, auto: AutoView, locked: boolean, ready: boolean) {
  const pending = auto.pending;
  return (
    <Stack gap="sm">
      <Row justify="between" align="center" wrap gap="sm">
        <Text weight="semibold">
          {t("验证真实改写（可选）", "Verify real rewriting (optional)")}
        </Text>
        {auto.phase !== "idle" && (
          <Badge tone={AUTO_TONE[auto.phase]}>{tx(AUTO_LABEL[auto.phase])}</Badge>
        )}
      </Row>
      <Text size="sm" muted>
        {t(
          "流程：开始观察（记录原生统计与会话基线）→ 在目标智能体正常使用工具（如 git status）→ 观察期插件运行期间每 30 秒自动复检，满足条件自动完成；也可手动复检或取消。观察期间仅运行目标智能体，避免其他智能体共用压缩计数。",
          "Flow: start watching (records native stats and session baseline) → use the target agent normally (such as git status) → while the plugin runs it re-checks every 30 seconds during observation and completes automatically when conditions are met; you can also re-check manually or cancel. Use only the target agent while watching so other agents do not share the compression counters.",
        )}
      </Text>
      <Text size="sm">
        {t(
          "仅当配置与版本未变、相关压缩计数与节省同步增长，且目标智能体确有新活动（同时排除其他智能体共用计数器）时，才会标记为已验证。端口可达、doctor 通过或仅命令数增加都不足以通过；未通过仅影响本次可选验证，不改变上方配置状态。",
          "Marked verified only when config and versions are unchanged, the relevant compression count and savings both grow, and the target agent really had new activity (excluding other agents sharing the counter). Reachable ports, a passing doctor run or a rising command count never suffice; failing this optional check does not change the configured status above.",
        )}
      </Text>
      {pending && (
        <Callout
          tone={auto.phase === "inconclusive" ? "warning" : "accent"}
          icon="info"
          title={
            auto.phase === "inconclusive"
              ? t("证据不足，继续观察", "Insufficient evidence; keep watching")
              : t("正在观察", "Watching")
          }
        >
          <Text size="sm">
            {t(
              "开始观察后，请在目标智能体正常使用工具。插件运行期间每 30 秒自动复检，满足条件后自动完成；也可点击“复检”手动触发，或取消本次观察。若计数、节省、会话或归因条件未满足，会继续观察；这只影响本验证，不代表链路配置失败。",
              "After starting, use the target agent normally. While the plugin runs it re-checks automatically every 30 seconds and completes when conditions are met; you can also press Re-check manually or cancel. If count, savings, session or attribution conditions are not met, watching continues; this affects only this optional check, not the configured chain.",
            )}
          </Text>
        </Callout>
      )}
      {!ready && !pending && (
        <Callout tone="warning" icon="warning" title={t("链路未全部就绪", "Chain not fully ready")}>
          <Text size="sm">
            {t(
              "真实改写验证需先修复上方未就绪的段并重新检查；链路配置齐全即可完成配置状态，无需运行此验证。",
              "Fix the not-ready segments above and refresh before real-rewrite verification; a fully configured chain is already complete without this optional check.",
            )}
          </Text>
        </Callout>
      )}
      <Text size="sm">{tx(auto.note)}</Text>
      {auto.delta && <Code block>{auto.delta}</Code>}
      <Row gap="sm" wrap align="center">
        {pending ? (
          <>
            <Button
              size="sm"
              tone="accent"
              icon="refresh"
              disabled={locked}
              onPress={() => send({ op: "verify", id: agentId, kind: "check" })}
            >
              {t("复检", "Re-check")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon="close"
              disabled={locked}
              onPress={() => send({ op: "verify", id: agentId, kind: "cancel" })}
            >
              {t("取消观察", "Cancel")}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            icon="play"
            disabled={locked || !ready}
            onPress={() => send({ op: "verify", id: agentId, kind: "start" })}
          >
            {auto.phase === "idle"
              ? t("开始观察", "Start watching")
              : t("重新观察", "Watch again")}
          </Button>
        )}
      </Row>
      {auto.checkedAt > 0 && (
        <Row gap="xs" align="center">
          <Text size="xs" muted>
            {t("记录于：", "Recorded: ")}
          </Text>
          <RelativeTime at={auto.checkedAt} format="short" muted />
          {pending && auto.startedAt > 0 && (
            <Text size="xs" muted>
              {" · " + t("开始于：", "Started: ")}
              <RelativeTime at={auto.startedAt} format="short" muted />
            </Text>
          )}
        </Row>
      )}
    </Stack>
  );
}

function verificationCard(a: AgentReport, view: VerificationView, locked: boolean) {
  const selfDesc =
    a.id === "opencode"
      ? t(
          "检查 ecotokens 可执行文件与 doctor --json 的原生诊断。仅说明后端诊断可用，不代表 OpenCode 端到端生效。",
          "Checks the ecotokens executable and its native doctor --json diagnostics. Backend health alone does not prove OpenCode works end to end.",
        )
      : t(
          "检查 RTK CLI、rtk hook --help 与本地监听（Claude 另查代理健康）。仅说明后端与监听基本可用，不代表智能体端到端生效。",
          "Checks the RTK CLI, rtk hook --help and local listeners (Claude also checks proxy health). Backend and listener health alone do not prove an agent works end to end.",
        );
  const explicitDesc = t(
    `向 rtk hook ${a.id} 输入一条 git status 样本，检查输出是否被改写为 rtk git status。只验证 Hook 命令本身，不经过真实智能体，也不代表实际流量已生效。`,
    `Feeds a git status sample to rtk hook ${a.id} and checks whether the output is rewritten to rtk git status. This verifies the hook command only, not a live agent or real traffic.`,
  );
  return (
    <Card title={t("动态验证（可选）", "Dynamic verification (optional)")}>
      <Stack gap="md">
        <Text size="sm" muted>
          {a.id === "opencode"
            ? t(
                "配置齐全即已完成；以下验证均为可选，后端自检只在你点击时运行。只有“验证真实改写（可选）”在开始观察后、插件运行期间每 30 秒自动复检（也可手动触发或取消），并关联到真实智能体操作与压缩结果时，该链路才显示“已验证”。",
                "A fully configured chain is already complete. The checks below are optional; backend self-check runs only when clicked. Only Verify real rewriting (optional) re-checks automatically every 30 seconds while the plugin runs after you start watching (you can also re-check manually or cancel), and the chain shows Verified only when it ties real agent activity to compression results.",
              )
            : t(
                "配置齐全即已完成；以下三层验证均为可选，互不替代；后端自检与显式运行只在你点击时运行，只有“验证真实改写（可选）”在开始观察后、插件运行期间每 30 秒自动复检（也可手动触发或取消）。只有它关联到真实智能体操作与压缩结果时，该链路才显示“已验证”。",
                "A fully configured chain is already complete. The three checks below are optional and independent; backend self-check and explicit run happen only when clicked. Only Verify real rewriting (optional) re-checks automatically every 30 seconds while the plugin runs after you start watching (you can also re-check manually or cancel). The chain shows Verified only when it ties real agent activity to compression results.",
              )}
        </Text>

        {tierBlock(
          a.id,
          "self",
          t("后端自检", "Backend self-check"),
          selfDesc,
          view.self,
          locked,
          t("运行后端自检", "Run backend self-check"),
          t("重新自检", "Run self-check again"),
        )}

        {a.id !== "opencode" && (
          <>
            <Separator />
            {tierBlock(
              a.id,
              "explicit",
              t("显式运行 RTK", "Explicit RTK run"),
              explicitDesc,
              view.explicit,
              locked,
              t("显式运行 RTK", "Run explicit RTK check"),
              t("重新显式运行", "Run explicit check again"),
            )}
          </>
        )}

        <Separator />

        {autoBlock(
          a.id,
          view.auto,
          locked,
          a.state === "configured" || a.state === "verified",
        )}
      </Stack>
    </Card>
  );
}

function agentBackupsCard(a: AgentReport, d: Snapshot) {
  const list = d.backups.filter((b) => b.key.startsWith(a.id + "."));
  return (
    <Card
      title={t("配置备份与回滚", "Backups & rollback")}
      description={t(
        "仅保存本次修改涉及的段或键，不保存密钥。",
        "Only the touched section or key is stored; secrets are excluded.",
      )}
    >
      {list.length === 0 ? (
        <Text size="sm" muted>
          {t(
            "暂无备份。执行修复并确认写入后才会生成。",
            "No backups yet. One is kept only after a confirmed repair.",
          )}
        </Text>
      ) : (
        <Stack gap="sm">
          {list.map((bk, i) => (
            <Stack key={"backup-" + bk.key} gap="xs">
              {i > 0 && <Separator />}
              <Text size="sm" weight="medium">
                {tx(bk.label)}
              </Text>
              <Row gap="sm" align="center" wrap>
                <Code>{bk.key}</Code>
                <RelativeTime at={bk.at} format="short" muted />
              </Row>
            </Stack>
          ))}
          <Text size="xs" muted>
            {t(
              "回滚按钮位于上方对应链路段落；仅当文件仍等于上次写入时可用。",
              "Rollback is on the matching segment above; it is available only while the file still equals the last write.",
            )}
          </Text>
        </Stack>
      )}
    </Card>
  );
}

function statsTable(tbl: NonNullable<StatsColumn["table"]>, keyName: string) {
  const columns = tbl.headers.map((h, i) => ({
    key: "c" + i,
    label: tx(h),
  }));
  const rows = tbl.rows.map((row, ri) => {
    const cells: Record<string, string> = {};
    row.forEach((cell, ci) => {
      cells["c" + ci] = cell;
    });
    return { key: keyName + "-r" + ri, cells };
  });
  return (
    <Stack key={keyName} gap="xs">
      <Text size="sm" weight="semibold">
        {tx(tbl.title)}
      </Text>
      <Table
        label={tx(tbl.title)}
        columns={columns}
        rows={rows}
        maxHeight="md"
        emptyText={t("无行数据", "No rows")}
      />
    </Stack>
  );
}

function statsCard(col: StatsColumn) {
  const busyNow = read(busyAtom);
  const hasPreview = !!read(previewAtom);
  const locked = busyNow || hasPreview;
  const options = col.rangeOptions.map((o) => ({ value: o.value, label: tx(o.label) }));
  const reason = tx(col.reason);
  const calloutTone: Tone =
    col.state === "empty" || col.state === "timeout"
      ? "warning"
      : col.state === "unavailable"
        ? "neutral"
        : "danger";
  return (
    <Card
      key={"stats-" + col.id}
      title={col.title}
      description={col.binary || undefined}
    >
      <Stack gap="sm">
        <Row justify="between" align="center" wrap gap="sm">
          <Badge tone={STATS_TONE[col.state]}>{tx(STATS_LABEL[col.state])}</Badge>
          <Row gap="xs" align="center">
            <Text size="xs" muted>
              {t("读取于：", "Read: ")}
            </Text>
            <RelativeTime at={col.checkedAt} format="short" muted />
          </Row>
        </Row>

        <Text size="sm">{tx(col.scope)}</Text>

        <Select
          label={t("时间范围", "Range")}
          labelHidden
          value={col.range}
          options={options}
          disabled={locked}
          onChange={(value) =>
            send(
              col.id === "rtk"
                ? { op: "stats", rtkRange: value }
                : { op: "stats", ecoRange: value },
            )
          }
        />

        {col.state !== "ok" && (
          <Callout
            tone={calloutTone}
            icon={col.state === "empty" ? "info" : col.state === "unavailable" ? "info" : "warning"}
            title={tx(STATS_LABEL[col.state])}
          >
            <Stack gap="xs">
              <Text size="sm">
                {reason || t("未取得可用的统计输出。", "No usable stats output was obtained.")}
              </Text>
              <Text size="sm" muted>
                {t(
                  "该结果不会显示为 0，也不计为正常。",
                  "This result is not shown as zero and is not counted as healthy.",
                )}
              </Text>
            </Stack>
          </Callout>
        )}

        {col.state === "ok" && reason.length > 0 && (
          <Text size="sm" muted>
            {reason}
          </Text>
        )}

        {col.state === "ok" && col.metrics.length > 0 && (
          <KeyValue
            label={t("原生指标", "Native metrics")}
            items={col.metrics.map((m) => ({ label: tx(m.label), value: m.value }))}
          />
        )}

        {col.state === "ok" && col.table && col.table.rows.length > 0 &&
          statsTable(col.table, col.id + "-table-0")}

        {col.state === "ok" &&
          (col.extraTables ?? []).map((tbl, i) => statsTable(tbl, col.id + "-table-" + (i + 1)))}

        {col.command && (
          <Stack gap="xs">
            <Text size="xs" muted>
              {t("命令", "Command")}
            </Text>
            <CodeView code={col.command} language="shell" wrap />
          </Stack>
        )}

        {col.raw && col.raw.trim().length > 0 && (
          <Collapsible
            title={t("原始输出", "Raw output")}
            description={t("CLI 结构化输出原文（可能已截断）", "Structured CLI output as printed (may be truncated)")}
          >
            <CodeView code={col.raw} language="json" wrap maxHeight="md" />
          </Collapsible>
        )}
        {read(confirmResetAtom) === col.id ? (
          <Callout tone="danger" icon="warning" title={t(`清空 ${col.title} 的全部统计？`, `Clear all ${col.title} stats?`)}>
            <Stack gap="sm">
              <Text size="sm">
                {t("将清空所有时间范围的统计，无法恢复。确认继续？", "This permanently clears stats for all time ranges. Continue?")}
              </Text>
              <Row gap="sm" wrap>
                <Button size="sm" tone="danger" disabled={locked} onPress={() => send({ op: "resetStats", id: col.id })}>
                  {t("确认清空", "Confirm clear")}
                </Button>
                <Button size="sm" variant="ghost" disabled={locked} onPress={() => set(confirmResetAtom, null)}>
                  {t("取消", "Cancel")}
                </Button>
              </Row>
            </Stack>
          </Callout>
        ) : (
          <Row>
            <Button size="sm" variant="outline" tone="danger" disabled={locked} onPress={() => set(confirmResetAtom, col.id)}>
              {read(resettingAtom) === col.id ? t("正在清空…", "Clearing…") : t("清空统计", "Clear stats")}
            </Button>
          </Row>
        )}
      </Stack>
    </Card>
  );
}

function statsPage(d: Snapshot) {
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Heading level={2}>{t("原生统计", "Native stats")}</Heading>
        <Text size="sm" muted>
          {t(
            "RTK 与 ecotokens 分栏展示，各用各自 CLI 的结构化输出与时间范围。两者口径不同，不能相加；本插件不建库、不估算缺失值。空数据、超时、解析失败或执行错误会明确标出，不会显示成 0 或正常。",
            "RTK and ecotokens are shown in separate columns, each using its own CLI's structured output and native time range. Their scopes differ and are never summed; this plugin keeps no database and estimates no missing values. Empty data, timeouts, parse failures and command errors are labelled explicitly and never shown as zero or healthy.",
          )}
        </Text>
      </Stack>

      <Callout
        tone="neutral"
        icon="info"
        title={t("原生口径，互不相加", "Native scopes, never summed")}
      >
        <Text size="sm">
          {t(
            "时间范围只影响当前栏的显示。清空统计会删除该后端所有时间范围的记录。",
            "The range only affects what this column shows. Clearing stats removes all records for that backend across all time ranges.",
          )}
        </Text>
      </Callout>

      {statsCard(d.stats.rtk)}
      {statsCard(d.stats.ecotokens)}
    </Stack>
  );
}

function settingsPage(d: Snapshot) {
  const busyNow = read(busyAtom);
  const hasPreview = !!read(previewAtom);
  const locked = busyNow || hasPreview;
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Heading level={2}>{t("设置与备份", "Settings & backups")}</Heading>
        <Text size="sm" muted>
          {t(
            "这里只保存 TokenPilot 自己的显示偏好与备份记录，不会改写任何智能体配置。",
            "This page only stores TokenPilot's own display preferences and backup records; it never edits agent configuration.",
          )}
        </Text>
      </Stack>

      <Card title={t("显示语言", "Language")}>
        <Stack gap="sm">
          <Select
            label={t("界面语言", "Interface language")}
            value={d.lang}
            options={[
              { value: "auto", label: t("跟随 Orca", "Follow Orca") },
              { value: "zh", label: "简体中文" },
              { value: "en", label: "English" },
            ]}
            disabled={locked}
            onChange={(value) => {
              if (value === "auto" || value === "zh" || value === "en") {
                void send({ op: "prefs", lang: value });
              }
            }}
          />
          <Text size="sm" muted>
            {t(
              "“跟随 Orca”使用 Orca 当前界面语言；面板内的双语说明随此设置切换。",
              "\"Follow Orca\" uses Orca's current interface language; the bilingual text in this panel follows this setting.",
            )}
          </Text>
        </Stack>
      </Card>

      <Card
        title={t("配置备份", "Configuration backups")}
        description={t(
          "仅保存被修改的段或键，不保存任何密钥。",
          "Only touched sections or keys are stored; no secrets are saved.",
        )}
      >
        {d.backups.length === 0 ? (
          <Text size="sm" muted>
            {t("暂无备份。", "No backups yet.")}
          </Text>
        ) : (
          <Stack gap="sm">
            {d.backups.map((bk, i) => (
              <Stack key={"settings-backup-" + bk.key} gap="xs">
                {i > 0 && <Separator />}
                <Text size="sm" weight="medium">
                  {tx(bk.label)}
                </Text>
                <Row gap="sm" align="center" wrap>
                  <Code>{bk.key}</Code>
                  <RelativeTime at={bk.at} format="short" muted />
                </Row>
              </Stack>
            ))}
            <Text size="xs" muted>
              {t(
                "回滚入口位于对应智能体的链路详情中；仅当文件仍等于上次写入时可用。",
                "Rollback controls live in the matching agent's chain details and work only while the file still equals the last write.",
              )}
            </Text>
          </Stack>
        )}
      </Card>

      <Card title={t("关于此面板", "About this panel")}>
        <Stack gap="sm">
          <KeyValue
            items={[
              { label: t("插件版本", "Plugin version"), value: d.pluginVersion },
              {
                label: t("按需刷新事件", "Refresh events"),
                value: d.watch.events.join(", "),
                code: true,
              },
            ]}
          />
          <Text size="sm" muted>
            {t(
              "打开面板仅做只读检查；任何配置写入都需要预览、确认、备份与复检。本插件不会自动启动或停止代理、安装工具、读写凭据或修改 CC Switch 状态。",
              "Opening the panel performs read-only checks only. Any configuration write needs a preview, confirmation, backup and re-check. This plugin never starts or stops proxies, installs tools, reads or writes credentials, or edits CC Switch state.",
            )}
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on("change", (d) => set(snapshotAtom, d)));
  void send({ op: "open" });
}

export default function Panel() {
  const d = read(snapshotAtom);
  const current = read(pageAtom);
  const pv = read(previewAtom);
  const err = read(errorAtom);
  const note = read(noticeAtom);
  const busyNow = read(busyAtom);
  const locked = busyNow || !!pv;

  return (
    <Stack gap="md">
      <Stack gap="sm">
        <Row justify="between" align="center" wrap gap="sm">
          <Stack gap="xs">
            <Heading level={1}>TokenPilot</Heading>
            <Text size="sm" muted>
              {t(
                "Claude Code · Codex · OpenCode v2 · 链路诊断与原生统计",
                "Claude Code · Codex · OpenCode v2 · chain diagnostics & native stats",
              )}
            </Text>
          </Stack>
          <Row gap="sm" align="center">
            <IconButton
              icon="refresh"
              label={t("重新检查", "Scan again")}
              tooltip={t("重新检查配置、工具与原生统计", "Re-check configuration, tools and native stats")}
              disabled={locked}
              onPress={() => send({ op: "scan" })}
            />
          </Row>
        </Row>

        <Row gap="xs" wrap align="center">
          <Button
            key="nav-overview"
            size="sm"
            variant={current === "overview" ? "solid" : "ghost"}
            tone={current === "overview" ? "accent" : "neutral"}
            icon="layers"
            onPress={() => go("overview")}
          >
            {t("链路总览", "Overview")}
          </Button>
          <Button
            key="nav-stats"
            size="sm"
            variant={current === "stats" ? "solid" : "ghost"}
            tone={current === "stats" ? "accent" : "neutral"}
            icon="bar-chart-3"
            onPress={() => go("stats")}
          >
            {t("原生统计", "Stats")}
          </Button>
          <Button
            key="nav-settings"
            size="sm"
            variant={current === "settings" ? "solid" : "ghost"}
            tone={current === "settings" ? "accent" : "neutral"}
            icon="settings"
            onPress={() => go("settings")}
          >
            {t("设置", "Settings")}
          </Button>
        </Row>
      </Stack>

      <Separator />

      {busyNow && <Spinner label={t("正在检查与处理…", "Checking and working…")} />}

      {err && errorCallout(err, locked)}

      {!err && note && (
        <Callout tone="accent" icon="info">
          <Text size="sm">{tx(note)}</Text>
        </Callout>
      )}

      {pv && planPanel(pv, busyNow)}

      {d ? (
        current === "overview" ? (
          overview(d)
        ) : current === "stats" ? (
          statsPage(d)
        ) : current === "settings" ? (
          settingsPage(d)
        ) : (
          agentPageOrFallback(d, current)
        )
      ) : !busyNow && !err ? (
        <Callout
          tone="neutral"
          icon="info"
          title={t("尚无可显示的数据", "Nothing to show yet")}
        >
          <Stack gap="sm">
            <Text size="sm">
              {t(
                "点击检查以读取配置、可执行文件与原生统计。",
                "Press Check now to read configuration, executables and native stats.",
              )}
            </Text>
            <Row>
              <Button
                size="sm"
                variant="outline"
                icon="refresh"
                onPress={() => send({ op: "open" })}
              >
                {t("立即检查", "Check now")}
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      {d && (
        <Stack gap="sm">
          <Separator />
          <Row justify="between" align="center" wrap gap="sm">
            <Text size="xs" muted>
              {"TokenPilot v" + d.pluginVersion}
            </Text>
            <Row gap="xs" align="center">
              <Text size="xs" muted>
                {t("最后检查：", "Last check: ")}
              </Text>
              <RelativeTime at={d.checkedAt} format="short" muted />
            </Row>
          </Row>
        </Stack>
      )}
    </Stack>
  );
}
