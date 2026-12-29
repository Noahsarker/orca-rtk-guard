export type AgentId = "claude" | "codex" | "opencode";
export type LangPref = "auto" | "zh" | "en";
export type L = { zh: string; en: string };
export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

export type State =
  | "verified"
  | "configured"
  | "missing"
  | "outdated"
  | "unsupported"
  | "unknown"
  | "failed";

export type RepairSpec = {
  id: "claude" | "codex";
  target: "hook" | "baseUrl";
  event?: "pre" | "post";
  mode: "apply" | "restore";
};

export type SegmentAction = {
  repair: RepairSpec;
  label: L;
  tone?: Tone;
  disabled?: boolean;
};

export type Segment = {
  key: string;
  title: L;
  state: State;
  evidence: L;
  next?: L;
  checkedAt: number;
  actions?: SegmentAction[];
};

export type AgentReport = {
  id: AgentId;
  name: string;
  state: State;
  version: string;
  bin: string;
  configPath: string;
  statusLine: L;
  segments: Segment[];
  checkedAt: number;
};

export type StatsState = "ok" | "empty" | "error" | "timeout" | "parse" | "unavailable";

export type StatsColumn = {
  id: "rtk" | "ecotokens";
  title: string;
  binary: string;
  range: string;
  rangeOptions: { value: string; label: L }[];
  command: string;
  scope: L;
  state: StatsState;
  reason?: L;
  metrics: { label: L; value: string }[];
  table?: { title: L; headers: L[]; rows: string[][] };
  extraTables?: { title: L; headers: L[]; rows: string[][] }[];
  raw?: string;
  checkedAt: number;
};

export type TierResult = {
  state: "ok" | "failed" | "unsupported";
  detail: L;
  at: number;
};

export type AutoView = {
  phase: "idle" | "pending" | "verified" | "inconclusive" | "failed";
  pending: boolean;
  startedAt: number;
  checkedAt: number;
  note: L;
  delta?: string;
};

export type VerificationView = {
  self?: TierResult;
  explicit?: TierResult;
  auto: AutoView;
};

export type Snapshot = {
  pluginVersion: string;
  checkedAt: number;
  lang: LangPref;
  agents: AgentReport[];
  stats: { rtk: StatsColumn; ecotokens: StatsColumn };
  verification: Record<AgentId, VerificationView>;
  backups: { key: string; label: L; at: number }[];
  watch: { events: string[] };
};

export type PlanPreview = {
  token: string;
  title: L;
  files: string[];
  changes: { target: L; before: L; after: L }[];
  notes: L[];
  expiresAt: number;
};

export type ErrorCode =
  | "stale"
  | "expired"
  | "busy"
  | "unsafe"
  | "missing"
  | "format"
  | "write"
  | "integrity"
  | "notfound"
  | "unsupported"
  | "same"
  | "unknown"
  | "timeout"
  | "unavailable"
  | "worker";

export type Reply = {
  data: Snapshot;
  plan?: PlanPreview;
  message?: L;
  error?: ErrorCode;
  errorDetail?: L;
};

export type Action =
  | { op: "open" }
  | { op: "scan" }
  | { op: "stats"; rtkRange?: string; ecoRange?: string }
  | { op: "resetStats"; id: "rtk" | "ecotokens" | "all" }
  | { op: "prefs"; lang?: LangPref }
  | { op: "plan"; repair: RepairSpec }
  | { op: "apply"; token: string }
  | { op: "cancel" }
  | {
      op: "verify";
      id: AgentId;
      kind: "self" | "explicit" | "start" | "check" | "cancel";
    };

declare module "orca" {
  interface PluginRequests {
    tokenpilot: { input: Action; output: Reply };
  }
  interface PluginPanelEvents {
    change: Snapshot;
  }
}
