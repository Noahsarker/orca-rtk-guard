# TokenPilot for Orca

TokenPilot 是 Orca 的本地插件，用于查看 Claude Code、Codex 与 OpenCode v2 三条压缩链路的分段状态、断点与原生节省统计，并提供**先预览、再确认、可回滚**的有限修复入口。

- 插件 id：`tokenpilot`；名称：`TokenPilot`；版本：`1.0.0`
- 形态：`trusted-worker`（`worker.mjs`）+ `components` 面板（`panel.tsx`）
- 最低 Orca：`1.4.247`（面板使用 Callout / RelativeTime / Table / KeyValue / CodeView / Collapsible 等组件）

## 能力范围

| 智能体 | 检测内容 |
| --- | --- |
| Claude Code | `rtk` CLI 版本（最低 1.4.0）、`~/.claude/settings.json` 的 `hooks.PreToolUse` 与 `hooks.PostToolUse`、`env.ANTHROPIC_BASE_URL` 是否指向本地 RTK Proxy（默认 8080）、RTK Proxy 监听与 `/health`、`/admin/settings` 的 `anthropic_upstream` 是否指向本地 CC Switch（默认 15721）、CC Switch 监听与 live-state |
| Codex | `rtk` CLI、`~/.codex/hooks.json` 的 `PreToolUse` 命令改写（`rtk hook codex`）、`~/.codex/config.toml` 的 CC Switch 路由与 CC Switch 监听；明确把 PostToolUse 与 RTK Proxy 标为“不需要”，不提供相关修复 |
| OpenCode v2 | `opencode` v2 版本、`ecotokens` CLI 与 `doctor --json` 原生诊断、`ecotokens` 插件文件或配置项（含 V2 shim 识别）、`opencode plugin list` 运行时加载状态、`@magpie-community/opencode-workbuddy-auth` 插件、`opencode auth list` 中匹配 WorkBuddy 且带 `stored` 标记的记录数；不提示旧 `workbuddy-connect`，不引入 CPA |

- 端口从实际配置推导：Claude 的 Base URL、Codex 路由与本机 `/admin/settings` 的上游端口；没有配置时回退默认 8080 / 15721。
- 授权记录只显示匹配 `stored` 的记录数，不推断有效账号、额度、签到或轮转，不实现账号代理，不读取或输出密钥。
- 状态共七种：`verified`（已验证）、`configured`（已配置未验证）、`missing`（配置缺失）、`outdated`（版本过旧）、`unsupported`（不支持）、`unknown`（未知）、`failed`（检测失败）。

## 重复接管检查

面板逐个智能体检查用户级配置。Claude Code 和 Codex 预期仅用 RTK，OpenCode v2 预期仅用 EcoTokens。首行列出已启用的前后钩子位置或插件来源。同一智能体同时配置两个后端时显示红色警告。请手动停用多余的接管项，重启相应智能体并刷新。

- 检查直接调用的压缩命令、已知 RTK Manager 观察脚本、Codex 的 Hook 启用记录，以及 OpenCode 的插件列表和自动加载目录。任意包装脚本、项目覆盖和运行时加载情况需要另行核实。
- 安装目录、MCP、统计记录、禁用项和备份文件不参与判定。同一后端的前后钩子归为一套。无法安全读取或解析时显示未知。
- 修复预览和确认写入前都会检查。已有 EcoTokens 接管或状态未知时暂停 RTK Hook 注册，不会自动卸载工具。
- OpenCode 的 `opencode plugin list` 会同时列出已加载的 `ecotokens` 与残留的旧 V1 `-` 行时，优先按已加载的真实 ID（优先 `ecotokens-plugin.ts` shim 行）判定为 `configured`，并提示运行 `ecotokens-shim.mjs sync` 归位；仅剩 `-` 行时判定为 `failed`，给出升级或 V2 shim 的安装/同步指引。

## OpenCode v2 ecotokens V1 适配层（V2 shim）

OpenCode v2.7 要求本地插件使用 `default export { id, setup }` 并通过 `ctx.tool.hook("execute.before" | "execute.after", …)` 注册工具 hook；ecotokens 0.34 安装产物 `plugins/ecotokens.ts` 仍是 V1 形态（仅具名导出 `EcotokensPlugin`，返回 `tool.execute.before` / `tool.execute.after`），会被 v2 拒绝加载（`opencode plugin list` 中 ID 显示 `-`，日志出现 `failed to load plugin`）。

本项目提供**独立 V2 shim**，不修改 ecotokens 安装产物内容，也不改 ecotokens / OpenCode 本体：

- 仓库源文件：`shims/opencode-v2/ecotokens-plugin.ts`（带 `ecotokens-v2-shim` 标记）与 `shims/opencode-v2/ecotokens-shim.mjs`（安装/同步/恢复/状态管理）。
- 用户配置目录布局：
  - `~/.config/opencode/ecotokens/v1/ecotokens.ts`：原 V1 安装产物，字节级不变，移出自动发现目录；ecotokens 升级重装后由 `sync` 更新到此处。
  - `~/.config/opencode/plugins/ecotokens-plugin.ts`：生效的 V2 shim，由 OpenCode 自动发现加载，导入 `../ecotokens/v1/ecotokens.ts`。
  - `~/.config/opencode/ecotokens/v2/ecotokens-plugin.ts`：canonical 副本（与 active shim 字节一致，供 `sync` 更新；仅 active 路径会被 OpenCode 按 `plugins/` 相对导入执行）。
  - `~/.config/opencode/bin/ecotokens-shim.mjs`：安装后的管理脚本副本。
  - `~/.config/opencode/backups/<timestamp>/`：每次操作的备份（`opencode.json` / `opencode.jsonc`、原 `ecotokens.ts`、被替换的 shim 或旧 V1 副本、`manifest.json`）。
- `~/.config/opencode/opencode.json` 不被改写（保留 `@magpie-community/opencode-workbuddy-auth` 等原配置）。

### Hook 映射行为

- `execute.before`：仅处理 shell 工具（`shell`、`bash`、`Bash`，映射为 V1 的 `bash`），调用 V1 `tool.execute.before`（等价于 `ecotokens filter` 包装命令）；写回时保留 `workdir`、`timeout` 等其余输入字段。
- `execute.after`：仅处理 `status === "completed"` 且工具为 `read` / `grep` / `glob` 的结果；从 V2 `result.content` 的文本部分（或字符串 `output` 回退）提取模型可见文本，跳过含 file part 的结果；调用 V1 `tool.execute.after`（等价于 `ecotokens hook-post`，<200 字符由 V1 自行跳过）；仅回写 `result.content`，不改结构化 `output` 与 `metadata`。
- 未匹配的工具、失败/非 completed 状态与空结果不做改写。

### 安装、验证与重装同步

```sh
# 先解压任一 ZIP，在含 orca-plugin.json 的目录运行。需要 Node.js 20+ 和已安装的 EcoTokens。
# 若尚无 plugins/ecotokens.ts，先运行 ecotokens install --target opencode 生成 V1 插件。
# 管理脚本会先备份再移动 V1 文件、安装 shim 与管理脚本，无需源码仓库或 npm 依赖。
node shims/opencode-v2/ecotokens-shim.mjs install

# 日常状态检查
node ~/.config/opencode/bin/ecotokens-shim.mjs status --json   # mode: "shim", ok: true

# ecotokens 重装/升级后（ecotokens install --target opencode 重新写入 plugins/ecotokens.ts）
node ~/.config/opencode/bin/ecotokens-shim.mjs sync
# 将新写入的 plugins/ecotokens.ts 归位到 ecotokens/v1/ecotokens.ts，旧 V1 与冲突文件归档到 backups，并保持 active shim 最新。
```

安装/同步后让 OpenCode 重新加载（不强制结束正在运行的会话进程）：

```sh
opencode reload                 # 请求运行中的服务重新加载配置
opencode plugin list            # ecotokens 行的 ID 应为真实 id（如 ecotokens），来源为 plugins/ecotokens-plugin.ts，而非 "-"
tail -n 300 ~/.local/share/opencode/log/opencode.log | grep -iE 'failed to load plugin|ecotokens'
```

- `opencode plugin list` 读取运行中服务的状态；若刚执行 `install` / `sync`，先运行 `opencode reload` 或重开 OpenCode 界面再检查。
- 日志为追加式：确认变更时间点之后没有新的 `failed to load plugin` 记录，旧的 V1 失败记录不影响当前状态。
- TokenPilot 检测到带 `ecotokens-v2-shim` 标记的插件文件时，interception 证据显示 `EcoTokens (V2 shim) · …/plugins/ecotokens-plugin.ts`。

### 未来一键退出 shim

ecotokens 发布官方 OpenCode v2 兼容版本后，可直接恢复：

```sh
node ~/.config/opencode/bin/ecotokens-shim.mjs restore
```

- 移除 `plugins/ecotokens-plugin.ts` 与 `ecotokens/v2/ecotokens-plugin.ts`（均先备份到 `backups/`）。
- 若 `plugins/ecotokens.ts` 不存在，将 `ecotokens/v1/ecotokens.ts` 移回 `plugins/ecotokens.ts`，回到原始 V1 布局。
- 若已存在不同的 `plugins/ecotokens.ts`（例如新版官方 V2 插件），保留现有文件不覆盖，旧 V1 仅归档到 `backups/`；随后运行 `opencode reload` 并刷新 TokenPilot 即可。

## 只读与写入安全

- **打开面板只读**：只执行检测类命令（`--version`、`rtk gain`、`ecotokens gain --json`、`ecotokens doctor --json`、`opencode plugin list`、`opencode auth list`、`rtk hook … --help`）与本地 TCP/HTTP 探测；不自动修改任何配置、不启停代理、不安装工具、不改 CC Switch 状态。
- 修复入口只覆盖：Claude 的 PreToolUse / PostToolUse Hook 与 `ANTHROPIC_BASE_URL`；Codex 的 PreToolUse Hook。Codex 路由、OpenCode 配置、代理设置与 CC Switch 状态只检测，不自动改写；V2 shim 的 `install` / `sync` / `restore` 仅由用户手动运行管理脚本触发。
- 每次修复都要先生成预览：展示受影响文件、修改前后差异、影响说明与两分钟有效期；点击“确认执行”后才会写入。
- 写入前复查文件未发生未授权变化，按原权限原子写入，写入后立即复检，不一致则尝试恢复；只备份被修改的事件段或键，不备份其他变量或密钥。
- 回滚仅在当前文件仍等于上次写入结果时可用；回滚成功后删除对应备份记录。
- 文件安全门槛：普通文件（拒绝符号链接/目录）、属主为当前用户、不超过 4 MB、JSON/JSONC 可解析且无重复键。

## 动态验证（仅用户触发）

面板不轮询、不自动验证；三层互相独立：

1. **后端自检**：RTK 版本、`rtk hook <agent> --help`、监听状态（OpenCode 用 `ecotokens doctor --json`）。只说明后端基本可用。
2. **显式运行**：向 `rtk hook claude|codex` 传入 `git status` 样本，检查输出是否改写为包含 `rtk git status`。只验证 Hook 命令本身。
3. **自动改写验证**：点击“开始观察”记录原生统计与 Orca 会话基线；在目标智能体中执行真实操作后点击“复检”。仅当以下条件同时满足才标记该链路为“已验证”：
   - 链路各段当前全部处于已配置状态，且观察期间配置/版本指纹未变化；
   - 原生统计的计数与节省同时增长（仅命令数或端口可达不算）；
   - `agents.list` 显示目标智能体有活动会话；
   - 没有其他可能共用同一计数器的智能体同时活动（OpenCode 若原生 `by_agent` 提供可归因的 OpenCode 计数则按其计数判断）。

   任一条件不满足会保持观察或给出“结果不确定/失败”的说明；已验证结果在配置或版本变化后自动失效。

## 原生统计

- **RTK 栏**：`rtk gain --format json --text`；可选原生范围 `all` / `daily`（`-d`）/ `weekly`（`-w`）/ `byPipeline`（`--by-pipeline`）。
- **ecotokens 栏**：`ecotokens gain --json --period today|week|month|all`。
- 两栏分别保留各自的原生口径、时间范围、命令原文与原始 JSON（截断上限 8000 字符）；**不相加、不估算、不建库**。
- 空数据、超时、执行失败、解析失败均显示独立状态与原因，不渲染为 0，也不视为正常。

## 构建与交付

```sh
# 在源码根目录运行，需 Node.js 20+、npm、zip 和 unzip
npm ci
npm test               # 临时目录中的隔离用例
npm run release        # = npm run build && node pack.mjs
```

- 构建：`tsc -p .` 做类型检查（`noEmit`），`build.mjs` 清空 `dist/` 后复制 `orca-plugin.json`、`panel.tsx`、`protocol.ts`，用 esbuild 将 `src/worker.ts` 打包为 `dist/worker.mjs`（仅 Node 内置模块 + 内联的 `jsonc-parser`、`smol-toml`），并附带 `JSONC-LICENSE.md` 和 `TOML-LICENSE.md`。
- 本次交付按 `goal.md` 的目录名与插件命名同时产出两份内容一致的目录与压缩包：
  - `release/TokenPilot/` 与 `release/TokenPilot.zip`
  - `release/RTK-Manager/` 与 `release/RTK-Manager.zip`
- 两个 ZIP 各有 9 个文件。解压后的同名目录包含 `orca-plugin.json`、`worker.mjs`、`panel.tsx`、`protocol.ts`、`JSONC-LICENSE.md`、`TOML-LICENSE.md`、`README.md` 及 `shims/opencode-v2/` 下的管理脚本和插件。选择一个目录加载即可。

## Orca 本地加载与回退

1. 在 Orca 的“设置 → 插件 / 开发插件”中先停用或移除同 id（`tokenpilot`，以及旧开发版 `rtk-manager`）的旧版本，避免同 id 冲突。
2. 选择加载 `release/TokenPilot/`（或按任务书旧名的 `release/RTK-Manager/`）目录；目录根部应直接看到 `orca-plugin.json`。
3. 打开 TokenPilot 面板，确认首次打开只读检查完成，再按需进行修复与验证。
4. 回退时停用新版本，保留并重新选择旧开发目录即可；本插件不会自动修改任何智能体配置，已确认的写入可在对应智能体详情的链路段或“设置 → 配置备份”中看到并按条件回滚。

## 隔离开发/样本环境变量

源码所有路径都从环境解析，便于使用临时目录与模拟命令做隔离验证：

- `TOKENPILOT_HOME`：替换用户主目录；设置后不再额外搜索 `/opt/homebrew/bin`、`/usr/local/bin` 等本机全局目录（只使用注入的 `PATH` 与 `TOKENPILOT_HOME` 内路径）。
- `CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`OPENCODE_CONFIG_DIR`、`XDG_CONFIG_HOME`：分别覆盖各工具配置目录（CC Switch 位于 `$TOKENPILOT_HOME/.cc-switch`）。
- `PATH`：决定 `rtk`、`rtk-proxy`、`ecotokens`、`claude`、`codex`、`opencode` 的查找顺序。

## 目录结构

```
tokenpilot/
  orca-plugin.json      插件清单
  src/protocol.ts       面板 ↔ worker 契约与视图类型
  src/env.ts            环境解析、安全文件读写、进程执行、版本比较
  src/detect.ts         三智能体链路检测与分段状态
  src/interception.ts   按智能体分析接管配置与冲突
  src/stats.ts          RTK / ecotokens 原生统计解析
  src/repair.ts         修复预览、原子写入、备份与回滚
  src/verify.ts         三层动态验证与持久化规范化
  src/worker.ts         trusted worker：请求分发、事件按需刷新
  src/panel.tsx         components 面板（orca 组件 + 中文/英文双语）
  build.mjs             构建脚本
  pack.mjs              release 目录与 zip 打包脚本
  shims/opencode-v2/
    ecotokens-plugin.ts OpenCode v2 ecotokens V1 适配 shim 源文件
    ecotokens-shim.mjs shim 安装/同步/恢复/状态管理脚本
  tests/                隔离测试与 V1 插件 fixture
  dist/                 构建产物
  release/              可加载目录与 zip
```

> Codex 首次使用请在客户端核对并信任 RTK Hook。即使配置检查通过，未信任时仍可能执行原命令。Claude Code 可能要求批准改写后的命令。源码中的 `ACCEPTANCE.md` 记录了三端实测与模拟范围。
