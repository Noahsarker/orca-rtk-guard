# TokenPilot for Orca

Orca 本地插件，诊断 Claude Code、Codex 与 OpenCode v2 三条压缩链路的分段状态，提供先预览再确认的有限修复入口。

- 插件 id：`tokenpilot`，版本：`1.0.0`，形态：`trusted-worker` + `components` 面板
- 最低 Orca：`1.4.247`

## 架构

```
┌──────────────────────────────────────────┐
│  面板  panel.tsx                          │
│  Overview · Claude · Codex · OpenCode · Stats │
└──────────────────┬───────────────────────┘
                   │ protocol.ts（请求 / 响应）
┌──────────────────▼───────────────────────┐
│  Worker  worker.mjs  (trusted-worker)     │
│                                           │
│  detect.ts        配置读取 · 端口探测     │
│  interception.ts  接管冲突分析            │
│  stats.ts         原生节省统计            │
│  repair.ts        预览 · 写入 · 回滚     │
│  verify.ts        可选动态验证           │
│  env.ts           路径解析 · 文件 I/O    │
└──────────────────┬───────────────────────┘
                   │ 只读探测；确认后有限写入
        ┌──────────┼──────────────┐
        ▼          ▼              ▼
  Claude Code    Codex       OpenCode v2
  settings.json  hooks.json  ecotokens CLI
  RTK Proxy      config.toml plugins/
  CC Switch
```

## 能力范围

| 智能体 | 检测项 |
|---|---|
| Claude Code | rtk CLI 版本、PreToolUse / PostToolUse hook、`ANTHROPIC_BASE_URL`、RTK Proxy 监听与 `/health`、CC Switch 上游与监听 |
| Codex | rtk CLI、`hooks.json` PreToolUse 命令改写、`config.toml` 路由与 CC Switch 监听（PostToolUse 与 RTK Proxy 不需要） |
| OpenCode v2 | opencode 版本、ecotokens CLI 与 `doctor --json`、插件文件 / V2 shim 识别、`opencode plugin list` 运行时状态、WorkBuddy Auth 插件与 `stored` 授权记录数 |

端口从实际配置推导，无配置时回退默认 8080 / 15721。授权记录只显示 `stored` 计数，不推断额度或账号有效性。

**状态**：`verified` 已验证 · `configured` 已配置（配置齐全即完成，无需额外验证步骤） · `missing` 配置缺失 · `outdated` 版本过旧 · `unsupported` 不支持 · `unknown` 未知 · `failed` 检测失败

## 重复接管检查

Claude Code 与 Codex 预期仅用 RTK，OpenCode v2 预期仅用 EcoTokens。同一智能体同时配置两套后端时显示红色警告，请手动停用多余项、重启智能体后刷新。检查范围：直接调用的压缩命令、RTK Manager 观察脚本、Codex hook 启用记录、OpenCode 插件列表与自动加载目录。包装脚本、项目覆盖与运行时额外加载需另行核实。

## OpenCode v2 ecotokens V2 shim

ecotokens 0.34 安装产物是 V1 插件形态，OpenCode v2.7 拒绝加载（`opencode plugin list` 中 ID 显示 `-`）。本项目提供独立 V2 shim，不修改 ecotokens 或 OpenCode 本体；原 V1 文件、shim 与配置均按操作备份到 `~/.config/opencode/backups/`。

```sh
# 在含 orca-plugin.json 的目录运行；需 Node.js 20+ 与已安装的 ecotokens
node shims/opencode-v2/ecotokens-shim.mjs install

# ecotokens 重装或升级后归位新产物并保持 shim 最新
node ~/.config/opencode/bin/ecotokens-shim.mjs sync

# 日常状态检查
node ~/.config/opencode/bin/ecotokens-shim.mjs status --json

# ecotokens 官方支持 v2 后退出 shim
node ~/.config/opencode/bin/ecotokens-shim.mjs restore
```

安装后运行 `opencode reload`，再用 `opencode plugin list` 确认 ecotokens 行 ID 为真实 id 而非 `-`。

## 只读与安全写入

打开面板只执行只读命令与本地 TCP/HTTP 探测，不自动修改任何配置、不启停代理。修复仅覆盖 Claude 的 PreToolUse / PostToolUse hook 与 `ANTHROPIC_BASE_URL`，以及 Codex 的 PreToolUse hook；其余一切只检测不自动改写。每次写入前生成预览（含差异与两分钟有效期），确认后原子写入并复检，失败自动恢复；回滚仅在文件未被进一步改动时可用。

## 动态验证（可选）

配置齐全即已完成：链路各段显示“已配置”（成功样式），无需运行任何验证；若可选的真实改写验证已通过，则保留“已验证”档。动态验证均为可选，不改变配置是否完成。三层互相独立：

1. **后端自检** — RTK 版本、hook 命令可用性、监听状态；仅在点击时运行，仅说明后端基本可用。
2. **显式运行 RTK** — 向 `rtk hook <agent>` 传入 `git status` 样本，检查输出是否改写为 `rtk git status`；仅在点击时运行，仅验证 Hook 本身。
3. **验证真实改写（可选）** — 点“开始观察”记录原生统计与 Orca 会话基线，随后在目标智能体正常使用工具（如 `git status`）。观察期且存在待复检的观察时，插件 worker 在运行期间每 30 秒自动做一次只读复检，满足条件自动完成；面板上的“复检”按钮仍可随时手动触发，“取消观察”保留。仅当链路已配置且观察期指纹未变、原生计数与节省同时增长、目标智能体有活动会话且无共用计数干扰（OpenCode 另按 OpenCode 计数归因）时，才标记“已验证”。条件未满足时仅在验证区显示“观察中”“证据不足”或“验证失败”，不影响上方配置完成态。

自动复检只在观察期（存在 `auto.pending`）由运行中的插件 worker 调度，不保证后台常驻：worker 未运行或插件停用期间不会进行后台轮询。自动复检只读检测与原生统计、会话状态，不写入配置、文件、统计或插件存储，结果只更新 worker 内存并经 change 通知面板；插件重启后从上次保存的观察/验证状态恢复，未持久化的自动结果会丢失（若保存状态仍为待复检，恢复后会在运行期间继续每 30 秒复检）。已验证结果在配置或版本变化后自动失效。动态验证的严格判定规则（指纹、计数与节省双增长、会话活动、归因与干扰排除）不因自动复检或可选项的展示调整而改变。

## 原生统计

- **RTK**：`rtk gain --format json --text`；范围 `all` / `daily` / `weekly` / `byPipeline`
- **ecotokens**：`ecotokens gain --json --period today|week|month|all`

两栏各自保留原生口径与原始 JSON（截断上限 8000 字符），不相加、不估算。空数据、超时与解析失败均显示独立状态与原因，不渲染为 0。

## 构建与交付

```sh
npm ci
npm test               # 隔离测试
npm run release        # 类型检查 + 构建 + 打包
```

需 Node.js 20+、npm、zip、unzip。产出 `release/TokenPilot/` 目录与 `release/TokenPilot.zip`（另有同内容旧名 `RTK-Manager` 版本），解压后目录根部直接包含 `orca-plugin.json`。

## 本地加载与回退

1. 在 Orca 设置中停用同 id（`tokenpilot` 及旧开发版 `rtk-manager`）的旧版本，避免冲突。
2. 加载 `release/TokenPilot/` 目录，打开面板确认只读检查完成。
3. 回退时停用新版、重新选择旧目录即可；已确认写入可在链路段或配置备份中按条件回滚。

## 目录结构

```
tokenpilot/
  orca-plugin.json         插件清单
  src/
    protocol.ts            面板 ↔ worker 契约与视图类型
    env.ts                 路径解析、文件读写、进程执行
    detect.ts              三智能体链路检测与分段状态
    interception.ts        接管配置与冲突分析
    stats.ts               原生统计解析
    repair.ts              预览、原子写入、备份与回滚
    verify.ts              可选动态验证与持久化
    worker.ts              请求分发
    panel.tsx              面板 UI
  shims/opencode-v2/
    ecotokens-plugin.ts    V2 shim 源文件
    ecotokens-shim.mjs     安装 / 同步 / 恢复管理脚本
  build.mjs / pack.mjs     构建与打包
  tests/                   隔离测试与 fixture
  dist/ release/           构建产物与可加载目录
```

## 隔离开发环境变量

所有路径均从环境解析，便于测试时注入临时目录与 mock 命令：

- `TOKENPILOT_HOME`：替换用户主目录（设置后不再搜索系统全局路径）
- `CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`OPENCODE_CONFIG_DIR`、`XDG_CONFIG_HOME`：分别覆盖各工具配置目录
- `PATH`：控制 `rtk`、`ecotokens`、`opencode` 等命令的查找顺序

> Codex 首次使用请在客户端核对并信任 RTK Hook，未信任时仍可能执行原命令。`ACCEPTANCE.md` 记录了三端实测与模拟范围。
