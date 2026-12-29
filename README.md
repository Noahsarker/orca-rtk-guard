# TokenPilot for Orca

Orca 本地插件，诊断 Claude Code、Codex 与 OpenCode v2 三条压缩链路的分段状态，提供先预览再确认的有限修复入口，并展示 RTK 与 ecotokens 的原生节省统计。

- 插件 id：`tokenpilot`，版本：`1.0.0`
- 形态：`trusted-worker` + `components` 面板
- 最低 Orca：`1.4.247`
- 支持平台：Orca 官方支持 macOS、Windows、Linux；本仓库 `ACCEPTANCE.md` 的端到端实测范围为 macOS，其他平台未做手工界面实测。
- 已实测版本（隔离样本，详见 `ACCEPTANCE.md`）：Claude Code 2.1.358 + RTK 1.4.0；Codex 0.180.0 + RTK 1.4.0；OpenCode 2.7.0 + EcoTokens 0.34.0。Node.js 20+ 仅用于 OpenCode V2 shim 与开发构建。

## 快速开始（从 GitHub 直装，普通用户优先）

### 1. 安装 Orca

按 Orca 官方安装文档选择平台安装或升级到 **1.4.247 或更高版本**：

- 官方安装文档：<https://orca.dev/docs/install>
- 最新版本下载：<https://github.com/stablyai/orca/releases/latest>
- macOS 也可用 Homebrew：`brew install --cask stablyai/orca/orca`

### 2. 在 Orca 中安装 TokenPilot

按 Orca 官方插件文档（<https://orca.dev/docs/plugins/overview>）：

1. 打开 **Plugins** 页面，选择 **Add plugin → From a Git URL…**。
2. 粘贴本仓库地址：`https://github.com/Noahsarker/tokenpilot`
3. 选择 **Continue**，核对解析出的版本和 commit，再选择 **Install**。
4. 仔细阅读访问授权提示并确认。本插件清单声明的能力为 `storage:own`、`agent:read`、`workspace:read`，运行形态为 `trusted-worker`；Orca 官方文档提醒 worker 运行 Node.js 代码并拥有本机访问能力，只应安装你信任的发布者和源码。
5. 在 **Installed** 中确认插件卡片开关已启用；面板会作为新视图出现在侧边栏。打开 **TokenPilot** 面板。

> 直装不需要克隆源码、不需要 `npm install` 或构建，也不要求本机预装 npm；仅当你使用 OpenCode 的 ecotokens V2 shim 或进行开发构建时才需要 Node.js 20+（见下文）。

### 3. 打开面板并重新检查

打开面板只执行只读检查与本地探测。点击右上角刷新图标 **重新检查**（Scan again），按实际使用的智能体完成下文对应章节。

**完成标准**：该智能体的所有检测分段都显示 **已配置**（`configured`，成功样式）。配置齐全即已完成，动态验证全部是可选步骤；只有可选的真实改写观察通过后，状态才显示 **已验证**（`verified`）。

支持范围与依赖一览：

| 智能体 | 必需的外部组件 | TokenPilot 的检测与修复边界 | 可跳过内容 |
|---|---|---|---|
| Claude Code | Claude Code CLI、RTK 1.4.0+、rtk-proxy、CC Switch | 检测 Claude CLI、RTK CLI、PreToolUse/PostToolUse Hook、`ANTHROPIC_BASE_URL`、RTK Proxy 监听与 `/health`、上游指向 CC Switch、CC Switch 监听；修复只写入 Pre/PostToolUse Hook 与 Base URL | 动态验证可全部跳过；当前版本跳过 RTK Proxy 或 CC Switch 会保持缺失，整链不算已配置 |
| Codex | Codex CLI、RTK 1.4.0+、CC Switch | 检测 Codex CLI、RTK CLI、`hooks.json` PreToolUse 命令改写、`config.toml` 到 CC Switch 的路由、CC Switch 监听；修复只写入 PreToolUse Hook | 不需要 PostToolUse 与 RTK Proxy；动态验证可跳过；当前版本跳过 CC Switch 路由会保持缺失 |
| OpenCode v2 | OpenCode v2、ecotokens（V1 加载失败时需要 V2 shim）、WorkBuddy Auth 插件与至少一条 stored 授权记录（仅统计 OpenCode 自身凭据） | 只读检测 OpenCode v2、ecotokens CLI、`ecotokens doctor --json`、插件文件/V2 shim、`opencode plugin list` 运行时加载、WorkBuddy Auth 插件、`opencode auth list` 的 stored 计数；不自动修 OpenCode 配置或凭据 | 官方 ecotokens 已支持 v2 时可跳过 shim；动态验证可跳过；不使用 WorkBuddy 时可跳过其授权插件，但当前版本 OpenCode 整链会因 WorkBuddy 分段缺失而不显示已配置 |

> 不要让同一个智能体同时接管两套压缩后端：Claude Code 与 Codex 预期只用 RTK，OpenCode v2 预期只用 EcoTokens。TokenPilot 检测到同时接管时会显示红色警告，请手动停用多余项、重启智能体后刷新。

## 按智能体从零安装

### Claude Code

#### 1. 安装并登录 Claude Code

官方来源：<https://github.com/anthropics/claude-code>、<https://code.claude.com/docs/en/setup>

按官方 README 选择一种方式：

```sh
# macOS / Linux（官方推荐）
curl -fsSL https://claude.ai/install.sh | bash

# macOS / Linux 的 Homebrew 方式
brew install --cask claude-code
```

Windows PowerShell 可用官方命令 `irm https://claude.ai/install.ps1 | iex`，或 `winget install Anthropic.ClaudeCode`。在项目目录运行 `claude`，按客户端提示在浏览器完成登录；不要向他人粘贴或打印凭据。

#### 2. 安装 RTK 并验证版本

官方来源：<https://github.com/rtk-ai/rtk>、<https://www.rtk-ai.app/docs/getting-started/installation/>

```sh
# macOS（Homebrew）
brew install rtk

# Windows
winget install rtk-ai.rtk
```

Linux、macOS、WSL 或 Git Bash 也可使用 RTK 官方 README 所列安装脚本（本仓库自动化未执行任何远程安装脚本）：

```sh
curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh
```

验证：

```sh
rtk --version   # 需要 1.4.0 或更高
rtk gain        # 应显示 RTK 节省仪表板，而不是 crates.io 上同名 Rust Type Kit
```

#### 3. 安装并启动 CC Switch 本地路由

官方来源：<https://github.com/farion1231/cc-switch>、官方用户手册 <https://github.com/farion1231/cc-switch/tree/main/docs/user-manual/en>

- macOS 可用 `brew install --cask cc-switch`，其他平台从官方 Releases 下载安装。
- 在 CC Switch 中为 Claude Code 配置可用的提供商，在 **Claude Code** 页面进入 **Routing** 标签并按官方手册点击 **Start routing**；保持 CC Switch 运行。默认本地路由地址是 `http://127.0.0.1:15721`，可在 **Settings → Local routing** 核对端口。
- TokenPilot 不会启动、停止或修改 CC Switch，只检测其监听和路由状态。

#### 4. 启动 RTK Proxy、指向本机 CC Switch

官方来源：<https://www.rtk-ai.app/docs/proxy/overview/>、<https://www.rtk-ai.app/docs/proxy/configuration/>

`rtk-proxy` 是独立二进制。可运行官方的 `rtk init -g --agent claude` 并按提示同意安装/启动代理，或从 RTK Releases 获取 `rtk-proxy-<target>` 放到 `PATH`。然后：

```sh
rtk llm-proxy setup                                 # 检查 rtk-proxy 是否就绪并查看可用代理目标
rtk llm-proxy start                                 # 默认监听 127.0.0.1:8080
rtk llm-proxy status                                # 应处于运行且可达状态
rtk llm-proxy config set anthropic_upstream http://127.0.0.1:15721
rtk llm-proxy config get anthropic_upstream         # 确认已指向 CC Switch 本地端口
```

说明：`rtk llm-proxy config set` 是 RTK 1.4.0 的运行时设置入口，写入后由代理持久化；若端口与 CC Switch 实际监听端口不同，请改为实际端口。代理必须监听在 TokenPilot 推导到的端口（无配置时默认 `127.0.0.1:8080`）且 `/health` 正常。`rtk llm-proxy start` 已在前台/后台启动后无需重复启动。

#### 5. 配置 Hooks 与 Base URL（预览确认，或使用 RTK 官方初始化）

有两种等效路径，任选其一，避免重复注册：

- 使用 RTK 官方 `rtk init -g --agent claude` 注册 Hook 并写入 Base URL；
- 或让 TokenPilot 面板执行有限修复：点击对应分段上的 **注册 PreToolUse Hook** / **注册 PostToolUse Hook** 和 **将 Base URL 指向 127.0.0.1:8080**。每次只生成改动预览（含文件差异，两分钟有效），点击 **确认执行** 后才写入；写入前复查文件未变化，写入后立即复检，失败自动恢复。已写入的项若显示缺失，可点击 **恢复上次备份**（仅在文件仍等于上次写入时可用）。

TokenPilot 不会启动 RTK Proxy、不会修改代理上游、也不会改写 CC Switch。

#### 6. 自检与最小成功示例

1. 回到 TokenPilot，点击 **重新检查**。Claude Code 分段应全部显示 **已配置**：Claude Code CLI、RTK CLI、PreToolUse、PostToolUse、Base URL、RTK Proxy 监听与健康、Anthropic 上游 → CC Switch、CC Switch 监听。
2. 新建一个 Claude Code 会话，在项目目录让 Claude Code 执行一个真实工具命令，例如 `git status` 或 `ls -la sample`。若出现权限提示，允许改写后的测试命令。
3. 预期：命令经 RTK 处理，`rtk gain` 的命令数/节省出现增量；TokenPilot 重新检查后仍全部 **已配置**（或可选观察通过后显示 **已验证**）。`ACCEPTANCE.md` 的隔离样本中用固定工具调用 `ls -la sample` 与 120 个空文件做过验证，数字只对应那次样本，不代表其他项目或账单。

可选动态验证见下文「动态验证（可选）」；不运行它不影响 **已配置**。

### Codex

#### 1. 安装并登录 Codex

官方来源：<https://github.com/openai/codex>、<https://developers.openai.com/codex>

```sh
# macOS / Linux（官方 README 的安装脚本）
curl -fsSL https://chatgpt.com/codex/install.sh | sh

# 或 npm / Homebrew
npm install -g @openai/codex
brew install --cask codex
```

Windows PowerShell 官方 README 命令为 `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"`。运行 `codex`，按提示选择 **Sign in with ChatGPT** 完成交互登录（也可按官方文档配置 API key，但不要粘贴或打印到聊天/日志中）。

#### 2. 安装 RTK

同 Claude Code 章节，安装 RTK **1.4.0+** 并用 `rtk --version` 验证。

#### 3. 在 CC Switch 为 Codex 启用本地路由

在 CC Switch 中为 Codex 配置提供商，进入 **Codex** 页面 **Routing** 标签，按官方手册点击 **Start routing** 并保持运行。CC Switch 会把 `~/.codex/config.toml` 的提供商地址指向 `http://127.0.0.1:15721`（默认端口）；`ACCEPTANCE.md` 实测使用 Codex 0.180.0 + RTK 1.4.0。TokenPilot 不写入 Codex 路由。

#### 4. 配置 Codex PreToolUse Hook

- 可用官方 `rtk init -g --codex`；
- 或在 TokenPilot 的 Codex 分段点击 **注册 Codex Hook** / **修复 Codex Hook 注册**，检查预览后点击 **确认执行**；已写入后可从备份恢复。

Codex 不需要 PostToolUse，也不需要 RTK Proxy。之后按客户端提示重启 Codex/终端，并在首次使用时核对客户端弹出的信任提示，确认信任 RTK Hook。**未信任时命令仍可能原样执行**，TokenPilot 不会自动写入信任哈希。

#### 5. 自检与最小成功示例

1. TokenPilot 点击 **重新检查**，Codex 分段应全部 **已配置**：Codex CLI（能读到版本；若未在 PATH 中会提示未知/缺失）、RTK CLI、PreToolUse、CC Switch 路由、CC Switch 监听。
2. 新建 Codex 会话，让 Codex 执行 `git status` 或 `ls -la sample`，首次使用时确认信任 RTK Hook。
3. 预期：`rtk gain` 出现增量，TokenPilot 保持 **已配置**。`ACCEPTANCE.md` 隔离实测中，未信任 Hook 时返回原始 1860 tokens，信任后同一请求返回 295 tokens；该数字只对应那次样本。

可选动态验证见下文；跳过动态验证不影响已配置。跳过 CC Switch 路由在当前版本会导致整链缺失。

### OpenCode v2

#### 1. 安装 OpenCode v2 并确认版本

官方来源：<https://opencode.ai/docs/>、<https://github.com/anomalyco/opencode>

```sh
# 官方安装脚本（安装到 $HOME/.opencode/bin）
curl -fsSL https://opencode.ai/v2/install | bash

# 或 npm / Homebrew
npm i -g @opencode/cli@latest
brew install anomalyco/tap/opencode-v2
```

确保 `opencode` 在 `PATH` 中，运行：

```sh
opencode --version   # 需要 2.x；TokenPilot 会把 1.x 标为版本过旧并提示升级
```

如使用其他模型提供商，可在 OpenCode 中按官方交互流程 `/connect` 或自行运行 `opencode auth login`；优先浏览器登录，不要粘贴或打印密钥。

#### 2. 安装 ecotokens 并接入 OpenCode

官方来源：<https://github.com/hansipie/ecotokens>、<https://github.com/hansipie/ecotokens/blob/master/docs/installation.md>

ecotokens 是原生 Rust 可执行文件；用 cargo 安装需要 Rust 1.75+（官方 Releases 也提供二进制）：

```sh
cargo install --git https://github.com/hansipie/ecotokens
ecotokens --version          # 当前实测版本 0.34.0
ecotokens install --target opencode
ecotokens doctor             # 只读诊断；TokenPilot 检测的是 doctor --json 的 ok=true
```

`ecotokens install --target opencode` 会写入 `~/.config/opencode/plugins/ecotokens.ts`（也可直接运行交互式 `ecotokens install` 在助手界面勾选 OpenCode）。OpenCode 启动时自动发现插件；如需单独验证统计，可运行 `ecotokens gain` 或 `ecotokens gain --json --period today`。

> 仅安装 OpenCode 时不要同时安装 RTK 的 OpenCode 插件；OpenCode v2 路径只使用 EcoTokens。

#### 3. ecotokens V1 与 OpenCode v2 不兼容时：V2 shim 的获取、同步与退出

当前 `ecotokens 0.34.0` 生成的产物是 V1 插件形态，`OpenCode 2.7.0` 可能拒绝加载它（`opencode plugin list` 中 ecotokens 行的 ID 显示 `-`）。TokenPilot 自带独立 V2 shim 脚本，不修改 ecotokens 或 OpenCode 本体；原 V1 文件、shim 与配置按操作备份到 `~/.config/opencode/backups/`。

先检查是否需要 shim：

```sh
opencode reload
opencode plugin list
```

- 如果 ecotokens 行已显示真实 ID（不是 `-`），或你的官方 ecotokens/OpenCode 版本已原生支持 v2：**可以跳过 shim**，不需要执行下面步骤；若以前安装过 shim，按「退出 shim」恢复。
- 如果 ecotokens 行显示 `-`：需要 shim。直装用户没有源码目录，可从本仓库公开的 GitHub 文件获取两个脚本（需要 Node.js 20+、已安装 ecotokens 且已执行 `ecotokens install --target opencode` 生成 V1 文件）：

```sh
mkdir -p tokenpilot-shim
cd tokenpilot-shim
curl -fsSL -O https://raw.githubusercontent.com/Noahsarker/tokenpilot/main/shims/opencode-v2/ecotokens-shim.mjs
curl -fsSL -O https://raw.githubusercontent.com/Noahsarker/tokenpilot/main/shims/opencode-v2/ecotokens-plugin.ts
node ecotokens-shim.mjs install --shim ./ecotokens-plugin.ts
```

安装完成后脚本会把管理脚本安装到 `~/.config/opencode/bin/ecotokens-shim.mjs`。重新加载并核对：

```sh
opencode reload
opencode plugin list                 # ecotokens 行 ID 应为真实 id，而非 "-"
node ~/.config/opencode/bin/ecotokens-shim.mjs status --json
```

ecotokens 重装或升级后，如果又写回了旧 `plugins/ecotokens.ts`，执行同步：

```sh
node ~/.config/opencode/bin/ecotokens-shim.mjs sync
```

当官方 ecotokens 已支持 OpenCode v2 后退出 shim：

```sh
node ~/.config/opencode/bin/ecotokens-shim.mjs restore
opencode reload
opencode plugin list
```

`restore` 会优先恢复原 V1 文件并删除活动 shim；如果官方已经生成更新的 `plugins/ecotokens.ts`，则保留官方文件，只把旧备份归档到 `backups/`。源码开发者可在本仓库根目录直接运行 `node shims/opencode-v2/ecotokens-shim.mjs install`（前后带 `--shim` 或在同目录找到源文件）。

#### 4. WorkBuddy 授权（使用 WorkBuddy 时）

TokenPilot 的 OpenCode 分段包含 **WorkBuddy 授权插件** 与 **WorkBuddy 授权记录（`opencode auth list`）**。使用 WorkBuddy 时请按下文「OpenCode + WorkBuddy：单独授权插件与 Magpie 路径」完成插件注册和浏览器授权。

当前版本行为：

- OpenCode 配置中未包含 `@magpie-community/opencode-workbuddy-auth` 时，授权插件分段为缺失，下一步只提示手动加入配置；
- `opencode auth list` 中没有匹配的 stored 记录时，授权记录分段为缺失；有至少一条时显示 configured，并只统计条数，不判断账号有效性、额度、签到或轮转；
- 不需要 WorkBuddy 时可跳过该授权插件与登录，ecotokens 压缩仍可用，但 OpenCode 页整链不会显示已配置。

#### 5. 自检与最小成功示例

1. TokenPilot 点击 **重新检查**，OpenCode 分段应全部 **已配置**：OpenCode CLI（v2）、ecotokens CLI、ecotokens doctor、插件加载状态、WorkBuddy 授权插件、WorkBuddy 授权记录。
2. 让 OpenCode 在项目里执行工具命令，例如 `git status` 或 `ls -la sample`，并正常完成一次工具调用。
3. 预期：`ecotokens gain --json --period today`（或界面）出现 OpenCode 拦截与节省增量；TokenPilot 保持 **已配置**。`ACCEPTANCE.md` 的隔离实测为 OpenCode 2.7.0 + EcoTokens 0.34.0，一次 opencode 拦截从 1860 tokens 变为 606 tokens（节省 67.42%），只对应那次固定样本。动态观察为可选项。

## OpenCode + WorkBuddy：单独授权插件与 Magpie 路径

这里有两个不同的选择，**不要混为一谈，也不要假设它们共享账号**：

1. **OpenCode 单独授权插件**：在 OpenCode v2 中安装 `@magpie-community/opencode-workbuddy-auth`，不需要安装 Magpie 客户端。
2. **Magpie 客户端路径**：Magpie v0.1.8004 起已退役内置 WorkBuddy/WorkBuddy AI，改为在 Magpie 中安装同一个插件包 `@magpie-community/opencode-workbuddy-auth`，由它提供 `workbuddy` / `workbuddy-ai`；Magpie 自己保存插件账号并管理新增、切换、路由/故障转移。OpenCode 与 Magpie 各自保存自己的登录，登录其中一个不会让另一个自动登录，也不要把凭据文件互相导入或复制。

固定版本上游资料（核对日期 2026-12-30）：

- npm 包 `@magpie-community/opencode-workbuddy-auth` 最新版本 `0.2.93`，仓库为 <https://github.com/magpie-community/plugins> 的 `packages/workbuddy`，包元数据 `gitHead` 为 `942318c367566987433a6098e4c6457104ab7bcc`。
- 包 README（固定提交）：<https://github.com/magpie-community/plugins/blob/942318c367566987433a6098e4c6457104ab7bcc/packages/workbuddy/README.md>
- 插件仓库总说明（安装与 Magpie）：<https://github.com/magpie-community/plugins/blob/942318c367566987433a6098e4c6457104ab7bcc/README.md>
- 包内提供两个 provider：`workbuddy`（WorkBuddy 中国版 / CodeBuddy）与 `workbuddy-ai`（WorkBuddy AI 国际版）。
- Magpie `v0.1.8004`（commit `37a84e498edc2741611f3d87c7a0f89a458c2b24`）：<https://github.com/yetone/magpie/releases/tag/v0.1.8004>；内置 WorkBuddy 已退役并迁移到上述插件，源码依据见下文 B 节。
- OpenCode `v2.7.0`（tag `v2.7.0`，commit `0bca64a044e2313bc4120aabb9b7eef995dcee1c`）：本节 OpenCode 命令与行为按该发布版的 CLI 帮助和固定提交源码核对。

### A. OpenCode v2 中单独使用授权插件

#### 1. 正确注册键与不覆盖已有配置

OpenCode v2 官方插件文档（<https://opencode.ai/docs/plugins/>）和当前配置 schema（<https://opencode.ai/config.json>）使用 **`plugins`** 键；旧的 `plugin` 键仍出现在 schema 中但标记为 `deprecated`。上游插件总 README 的 OpenCode 示例仍写 `{"plugin": ["@magpie-community/opencode-<name>-auth"]}`（V1 写法）；TokenPilot 检测代码同时接受 `plugin` 和 `plugins`，但在 OpenCode v2 请使用 `plugins`。

**推荐方式：使用 OpenCode 官方 CLI 安装并写入全局配置，避免手改覆盖：**

```sh
opencode plugin add @magpie-community/opencode-workbuddy-auth
opencode reload
```

OpenCode v2.7.0（commit `0bca64a044e2313bc4120aabb9b7eef995dcee1c`）的 CLI 帮助说明该命令会 “Install a plugin and add it to the global configuration”。该版本的源码 `packages/cli/src/commands/handlers/plugin/add.ts`（<https://github.com/anomalyco/opencode/blob/0bca64a044e2313bc4120aabb9b7eef995dcee1c/packages/cli/src/commands/handlers/plugin/add.ts>）进一步表明：

- 适用范围：参数必须是 npm registry 包或 Git 包 specifier（`Npm.isInstallablePackage` 校验，本地目录路径不使用此命令）；对 server 类插件（本授权包属于此类）会安装包并解析全局 `opencode.json(c)` 配置路径，只修改其中的 `"plugins"` 数组：保留其他键和已有插件条目，追加该包；若等价包已配置则复用/更新该条目，不重复追加；使用临时文件加 rename 原子写入。
- 未在真实 OpenCode 配置上执行该命令（本仓库只核对了 v2.7.0 帮助/源码并在隔离环境检查了配置示例）；执行前请按官方说明自行备份配置。

**手工方式：只追加，不替换整个文件或数组：**

编辑现有的 `~/.config/opencode/opencode.json(c)`（JSONC 允许注释），在已有的 `"plugins"` 数组中追加一项 `"@magpie-community/opencode-workbuddy-auth"`；只有在没有该键时才新建数组，并保留其他所有键和已有插件条目：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    // 保留原有插件条目……
    "@magpie-community/opencode-workbuddy-auth"
  ]
}
```

OpenCode 官方文档说明：多个配置文件中的插件数组会从低到高优先级合并，而不是互相替换。不要把旧 `"plugin"` 键当作 v2 的新配置键，也不要覆盖已有配置。

#### 2. 首次浏览器授权（优先交互登录）

交互式运行：

```sh
opencode auth login
```

1. 在集成选择中选择 WorkBuddy（中国版 `workbuddy`）或 WorkBuddy AI（国际版 `workbuddy-ai`）。
2. 在登录方式中选择浏览器方式（包内方法标签形如 `WorkBuddy account (browser)` / `WorkBuddy AI account (browser)`；不要选择桌面登录来首次登录，除非你确认 WorkBuddy 低于 5.6）。
3. 在打开的腾讯登录页完成登录。包 README 说明插件会每秒向 WorkBuddy 查询令牌，最多 5 分钟，无需粘贴任何内容。

本教程只指引浏览器交互登录，不要粘贴或打印任何密钥；不要导入、导出或复制凭据文件。包另列桌面登录（WorkBuddy 5.6+ 的桌面登录文件已加密，桌面登录会失败并提示改用浏览器）与 API key 方式（密钥不续期且额度未知）等替代路径，详见包 README；这些都不是本教程推荐的首次登录方式。

#### 3. 确认已登录与可用

```sh
opencode auth list
```

输出中应看到 WorkBuddy（或 WorkBuddy AI）的 `stored` 记录。**不要用 `opencode auth export` 来“验证”**，官方帮助说明它会输出包括密钥在内的凭据 JSON。

随后在 OpenCode 中打开模型列表（`/models`）选择 WorkBuddy 模型，发送一条最小提示确认能正常得到回复；成功的浏览器授权本身不等于模型可用，模型调用才验证可用性。TokenPilot 点击 **重新检查** 后，WorkBuddy 授权插件与授权记录应显示已配置；它只统计 `opencode auth list` 中匹配 WorkBuddy 且含 `stored` 的行数，不推断额度或账号是否有效。

#### 4. 追加不同账号（OpenCode v2.7.0 宿主凭据）与验证

以下行为按 OpenCode v2.7.0（tag `v2.7.0`，commit `0bca64a044e2313bc4120aabb9b7eef995dcee1c`）的 CLI 帮助与固定提交源码核对；本仓库未在真实 OpenCode 配置或账号上执行登录/切换。

- **新增另一个账号**：再次运行 `opencode auth login`，选择同一 WorkBuddy 集成和浏览器方式，在浏览器中登录**另一个** WorkBuddy 账号。该版本 `packages/core/src/integration.ts` 的登录落盘逻辑只在“共享 sign-in identity”或旧 credential 已失效/被拒刷新时替换旧记录；`@magpie-community/opencode-workbuddy-auth` 0.2.93 的 `opencode2.mjs` 未设置共享 identity，因此对已有有效 WorkBuddy credential 会创建**新的独立 credential**，不覆盖旧的有效 credential，并把它设为当前活动项（标签由插件登录结果或宿主生成，可能是账号标识，也可能是自动编号如 `WorkBuddy 2`）。
- **不要用“同一账号重复登录”充当追加**：该登录流程没有按 WorkBuddy 账号身份去重（校验只针对旧 credential 是否失效/共享 identity）；同一账号再次完成 `opencode auth login` 也会走新建 credential 流程，产生同一账号的另一条记录，而不是切换或覆盖。请确保浏览器登录的是另一个账号，并在 `opencode auth list` 中核对账号标签；若产生重复项，用 `opencode auth logout` 移除可识别的多余记录（`opencode auth logout` 不是追加步骤）。
- **验证多账号**：运行 `opencode auth list`。v2.7.0 中每行输出集成名、凭据标签/来源和类型；应为 WorkBuddy 看到多条 `stored` 记录。TokenPilot 重新检查后只读统计这些 `stored` 行数（命中 WorkBuddy + `stored`），不判断额度或有效性。
- **切换当前活动账号（不是新增）**：运行 `opencode auth switch`（帮助：`opencode auth switch [flags] [<target>] [<credential>]`；交互式选择集成与 credential，或传 `<target>`（Integration ID 或 name）和 `<credential>`（Credential ID 或 label））。v2.7.0 的 `auth switch` 调用 credential activate 切换当前活动账号，不新建也不删除。
- 不要用 `opencode auth export` 验证（会打印含密钥的 JSON），也不要导入、导出或复制任何凭据文件；本教程不引导跨宿主共享凭据。

说明与上游资料差异：

- 包 README 的「Not here」写明多账号等能力属于 Magpie 支持，并称 “OpenCode's plugin API has no place for these”；该授权包 0.2.93 本身**不提供**账号池、自动轮换或自动切换，它在请求时使用 OpenCode 当前活动的 credential。
- OpenCode v2.7.0 宿主 CLI/源码确实提供针对集成的多 credential 存储与 `auth switch`（`auth list/login/logout/switch/import/export` 见 <https://github.com/anomalyco/opencode/blob/0bca64a044e2313bc4120aabb9b7eef995dcee1c/packages/cli-rs/crates/cli/tests/fixtures/cli/help/auth.txt>；独立 credential 创建与活动账号切换见 <https://github.com/anomalyco/opencode/blob/0bca64a044e2313bc4120aabb9b7eef995dcee1c/packages/core/src/integration.ts> 与同目录 `credential.ts`）。因此“在 OpenCode 中追加/切换”是 OpenCode v2 宿主的凭据管理操作，不等同于授权包提供的自动多账号调度；它也不会与 Magpie 账号池互通。
- 如果只希望一个账号使用，忽略新增步骤即可，不需要再次登录。

#### 5. 何时可跳过

- 不使用 WorkBuddy 模型：可跳过安装本授权插件和登录；ecotokens 压缩仍独立工作，但当前 TokenPilot 的 OpenCode 整链会保持授权插件/记录缺失，不会显示 **已配置**。
- 只使用 Magpie 客户端：不要在 OpenCode 中额外安装/登录来“共享”账号；两者账号独立。TokenPilot 只读 `opencode` 配置和 `opencode auth list`，不会读取或统计 Magpie 账号。

### B. Magpie 客户端路径（v0.1.8004 起的新装流程）

官方来源：<https://github.com/yetone/magpie>、固定发布版 <https://github.com/yetone/magpie/releases/tag/v0.1.8004>、固定源码 <https://github.com/yetone/magpie/tree/37a84e498edc2741611f3d87c7a0f89a458c2b24>、官方文档 <https://usemagpie.ai/docs/start>、<https://usemagpie.ai/docs/routing-groups>

#### 版本事实（固定版本源码依据）

- Magpie **v0.1.8004**（tag `v0.1.8004`，commit `37a84e498edc2741611f3d87c7a0f89a458c2b24`）的 `internal/provider/workbuddy.go` 第 3–11 行明确标注：`workbuddy`（WorkBuddy）与 `workbuddy-ai`（WorkBuddy AI）是**已退役的内置订阅**（retired built-in subscriptions），由插件 `@magpie-community/opencode-workbuddy-auth` 提供；内置登录、模型、请求与用量均已移除，剩余代码只用于旧账号迁移、签到和受限账号判断。
- 同版本 `internal/provider/migrate_workbuddy.go` 第 16–20 行把 `workbuddy` 与 `workbuddy-ai` 的旧内置账号迁移到 `pkg: "@magpie-community/opencode-workbuddy-auth"`，迁移最低插件版本为 **`0.2.92`**；当前 npm 最新版 **`0.2.93`** 满足要求。
- 同版本 `internal/provider/migrate.go` 的 `BuiltinRetired` / `PluginServes` 与 `internal/provider/plugins.go` 的 `PluginID`（第 145–158 行）表明：已退役并由插件服务的 id 保持原名（`workbuddy`、`workbuddy-ai`），不再加旧的内置冲突后缀。新装时在 `magpie plugin` 中确认的 provider id 应为 `workbuddy` / `workbuddy-ai`；旧教程里的 `<id>-plugin` 后缀只可能是旧版/旧迁移遗留，不要用于新装。
- **文档冲突提醒**：同一固定 tag 的 `docs/reference.md` 第 3259–3269 行仍保留旧的“Switching WorkBuddy's own sign-in … `magpie accounts signin workbuddy`”说明，且 CLI 源码仍保留 `accounts signin` 子命令，但这些是旧内置路线的遗留；新装应以 `workbuddy.go` 第 3–11 行与插件路线为准，**不要按旧文档运行 `magpie accounts signin workbuddy` 或使用 `workbuddy-plugin`/`workbuddy-ai-plugin` 后缀**。旧版已登录内置 WorkBuddy 的升级迁移由 Magpie 的 mover 机制处理（最低插件 0.2.92），不是新用户安装步骤。

#### 1. 安装 Magpie（v0.1.8004+）

从 <https://usemagpie.ai> 下载对应平台安装包，或使用官方 README/Release 的安装脚本（本仓库自动化未执行）：

```sh
curl -fsSL https://usemagpie.ai/install.sh | sh
```

官方 v0.1.8004 Release 列出的平台：macOS Apple Silicon (`magpie-darwin-arm64.dmg`) 与 Intel (`magpie-darwin-amd64.dmg`)、Windows x64/ARM64 (`magpie-windows-amd64.exe` / `magpie-windows-arm64.exe`)、Linux amd64/arm64（需 GTK 3 与 WebKitGTK 4.1），以及仅终端版 `magpie-cli-<os>-<arch>`。安装后按应用内提示更新/启动 Magpie 并保持其运行。

#### 2. 添加授权插件

```sh
magpie plugin add @magpie-community/opencode-workbuddy-auth
```

v0.1.8004 的 `magpie plugin add` 帮助也接受社区短名 `magpie plugin add workbuddy`（源码注释说明 `workbuddy` 是 `@magpie-community/opencode-workbuddy-auth` 的社区名）；写全包名更便于核对。应用内等价入口：**Settings → Plugins**（官方插件说明也写作 Plugins 页面）添加该插件，然后通过 **Add provider → From plugins** 进入其提供商登录。插件会按社区/第三方包规则做风险提示；如出现提示，确认来源后按提示确认。

#### 3. 确认 provider id

```sh
magpie plugin
```

在输出中找到 `workbuddy`（WorkBuddy）或 `workbuddy-ai`（WorkBuddy AI），并确认其所属插件为 `@magpie-community/opencode-workbuddy-auth`。包内 `index.mjs` 定义 provider id 为 `workbuddy` 与 `workbuddy-ai`（包 README 也如此列出）；v0.1.8004 已退役内置提供者，`PluginID` 保持这两个 id，新装不需要也不应使用 `-plugin` 后缀。若 `magpie plugin` 显示的实际 id 不同，以命令输出为准。

#### 4. 首次浏览器授权（优先交互登录）

命令行（任一 build 选其一）：

```sh
magpie plugin login workbuddy
# 或
magpie plugin login workbuddy-ai
```

1. Magpie 会读取插件提供的登录方式；WorkBuddy 包提供浏览器、桌面登录和 API key 方法（方法标签来自包内 `index.mjs`：`WorkBuddy account (browser)` / `WorkBuddy AI account (browser)` 等）。**选择浏览器方式**（如多方法列表出现，输入对应序号或方法名）。
2. 按终端/应用提示在浏览器完成腾讯 WorkBuddy 登录页授权；包 README 说明插件每秒向 WorkBuddy 查询令牌，最多 5 分钟，无需粘贴内容。浏览器登录页默认会自动打开；只要按官方提示完成与你的目标账号对应的浏览器流程即可。若在无桌面环境，官方 `magpie plugin login --help` 提供 `--no-open` 打印链接，请自行在正确的浏览器/账号中打开；不要复制凭据或粘贴密钥。
3. 应用内等价入口：**Add provider → From plugins** 选择 WorkBuddy 或其国际版，按提示登录并选择浏览器方式。

#### 5. 验证已登录、识别账号与可用性

```sh
magpie plugin          # 查看插件提供商是否已登录及其账号
magpie accounts        # 查看 Magpie 识别的账号（可加 workbuddy / workbuddy-ai 过滤）
magpie quota           # 查看各计划/账号余额与用量（以官方输出为准）
```

应用内可在 **Providers / Usage** 页面核对已添加的 WorkBuddy 提供商和账号行。确认账号标识与你要使用的 WorkBuddy 账号一致、状态不是未登录/已失效。令牌刷新或模型列表等插件能力由 Magpie/插件处理；本教程的隔离走查不会发起真实模型请求，真正可用性需用户自行在 Magpie 或接入的智能体里用合法 WorkBuddy 模型发送一次最小请求确认。TokenPilot 不读取 Magpie 的账号或状态，不会因为 Magpie 登录成功而把 OpenCode 页的 WorkBuddy 授权分段标为已配置。

#### 6. 区分新增不同账号、重新登录与切换

| 目的 | 官方操作（应用或 CLI） | 说明 |
|---|---|---|
| 首次登录 | `magpie plugin login workbuddy`（或 `workbuddy-ai`），或应用内首次添加提供商 | 选择浏览器方式完成交互登录；不要把其他宿主的凭据导入 |
| **新增另一个不同账号** | `magpie accounts add workbuddy`（或 `workbuddy-ai`），或应用内的 **Add account** | 官方 `accounts add <...|<plugin>>` 支持插件提供商；`addAccount` 源码说明它在插件提供商上调用 `pluginLogin`（无 `--account`），用于“再登录一个订阅账号”。请在浏览器中选择**另一个** WorkBuddy 账号；登录完成后用 `magpie accounts` 核对出现新账号。不要把“同一账号反复登录”当作新增。 |
| 重新登录/修复已有账号 | `magpie plugin login workbuddy --account <账号名或key>` | v0.1.8004 帮助明确 `--account signs in to that account again`；`pluginAccount` 按现有账号名或 key 匹配，只重新登录该账号，不是新增。账号名可用 `magpie accounts` 或 `magpie plugin` 查看。 |
| 切换当前使用账号 | `magpie accounts switch workbuddy <账号名或 key>`（或 `workbuddy-ai`），或应用内提供商编辑器选择账号 | 官方 `accounts` 用法支持 `switch\|forget <...\|<plugin>> <email>`，插件分支会切换 Magpie 对该提供商使用的账号；CLI 的账号参数可用账号名（键）或匹配到的用户标识，以 `magpie accounts`/`magpie plugin` 显示为准；不是新增，也不是删除。 |
| 移除账号 | `magpie accounts forget workbuddy <账号名或 key>`（或应用内提供商账号行的移除操作） | 仅在确认不再使用该账号时操作；本教程不引导导出/迁移凭据。 |

- 多个 Magpie 账号的自动路由/故障转移由 Magpie 的 Routing/Providers 配置决定，按官方文档 <https://usemagpie.ai/docs/routing-groups> 在 Magpie 中设置；它不等于 OpenCode v2 的活动凭据切换，也不意味着授权插件自身提供跨宿主的账号池。
- 不要导入、导出或复制凭据文件来“共享账号”：包 README 记载 OpenCode 保存在其 `auth.json`（OpenCode v2 实现为自身本地凭据库），Magpie 保存在自己的 `plugin-auth.json`；两者存储、账号与登录状态相互独立。登录其中一个不会让另一个自动登录；不要把 Magpie 文件导入 OpenCode，也不要把 OpenCode 凭据文件导入 Magpie。

#### 7. 何时可跳过 Magpie 路径

- 只用 OpenCode + WorkBuddy：按 A 节在 OpenCode 内安装同一授权插件并浏览器登录即可，**不需要安装 Magpie**；不要为了“共享账号”再装 Magpie。
- 只用 Magpie：无需安装 OpenCode 的授权插件或登录 OpenCode；只按本节在 Magpie 添加插件并登录（只用一个账号时可跳过 `magpie accounts add`）。
- 只使用 WorkBuddy 中国版或只使用国际版时，只需 `workbuddy` 或 `workbuddy-ai` 其中一个 provider，另一个可跳过。
- TokenPilot 当前 OpenCode 检测只读取 OpenCode 的 `opencode` 配置与 `opencode auth list`，不读取 Magpie 的插件账号、`magpie accounts` 或 Magpie 的登录状态；跳过 OpenCode 的 WorkBuddy 授权会让 TokenPilot 的 OpenCode 整链缺少对应分段，即使 Magpie 侧已配置好也不会显示 OpenCode 已配置。

## 动态验证（可选）

配置齐全即已完成：链路各段显示 **已配置**（成功样式），无需运行任何验证。若可选的真实改写验证已通过，则保留 **已验证** 档。三层验证互相独立：

1. **后端自检** — RTK 版本、Hook 命令可用性、监听状态（Claude 另查代理健康）；只在点击「运行后端自检」时运行，仅说明后端基本可用。OpenCode 检查 ecotokens 与 `doctor --json`。
2. **显式运行 RTK** — 向 `rtk hook <agent>` 传入 `git status` 样本，检查输出是否改写为 `rtk git status`；只在点击时运行，只验证 Hook 本身。OpenCode 不适用此层。
3. **验证真实改写（可选）** — 点击 **开始观察** 记录原生统计与 Orca 会话基线，随后在目标智能体正常使用工具（如 `git status`）。观察期且存在待复检观察时，插件 worker 在运行期间每 30 秒自动做一次只读复检，满足条件自动完成；面板上的 **复检** 可随时手动触发，**取消观察** 保留。仅当链路已配置且观察期指纹未变、原生计数与节省同时增长、目标智能体有活动会话且无共用计数干扰（OpenCode 另按 OpenCode 计数归因）时，才标记 **已验证**。条件未满足时仅在验证区显示 **观察中**、**证据不足** 或 **验证失败**，不影响上方配置完成态。

自动复检只在观察期（存在 `auto.pending`）由运行中的插件 worker 调度，不保证后台常驻：worker 未运行或插件停用期间不会后台轮询。自动复检只读检测与原生统计、会话状态，不写入配置、文件、统计或插件存储，结果只更新 worker 内存并经 change 通知面板；插件重启后从上次保存的观察/验证状态恢复，未持久化的自动结果会丢失。已验证结果在配置或版本变化后自动失效。

## 原生统计

- **RTK**：`rtk gain --format json --text`；范围 `all` / `daily` / `weekly` / `byPipeline`
- **ecotokens**：`ecotokens gain --json --period today|week|month|all`

两栏各自保留原生口径与原始 JSON（截断上限 8000 字符），不相加、不估算。空数据、超时与解析失败均显示独立状态与原因，不渲染为 0。面板提供时间范围切换与「清空统计」二次确认；清空会删除该后端所有时间范围的原生统计记录，不可恢复。

## 安全边界

- 打开面板只执行只读命令与本地 TCP/HTTP 探测，不自动修改任何配置、不启停代理或 CC Switch。
- 修复仅覆盖 Claude Code 的 PreToolUse / PostToolUse Hook 与 `ANTHROPIC_BASE_URL`，以及 Codex 的 PreToolUse Hook；其余一切只检测不自动改写。OpenCode 配置、ecotokens 兼容层与账号授权都必须由用户通过外部工具完成。
- 每次写入前生成预览（含差异与两分钟有效期），确认后原子写入并复检，失败自动恢复；回滚仅在文件未被进一步改动时可用。写入前保留备份；备份只用于本插件曾写入的项。
- 插件不自动启动或停止代理、不安装或升级工具、不读写凭据、不修改 CC Switch 状态；Codex Hook 信任需在客户端确认。
- 不要在终端或聊天中打印密钥；验证 OpenCode 账号请用 `opencode auth list`，不要用 `opencode auth export`。

## 排错（按症状）

| 症状 | 可能原因与处理 |
|---|---|
| 分段显示未找到 Claude Code / Codex / RTK / ecotokens / opencode | 对应工具未安装或不在 Orca 进程的 `PATH` 中。按上文官方入口安装，在终端用 `--version` 确认可执行，确保其所在目录在 `PATH` 后重启 Orca 或新开终端再点 **重新检查**；插件不会替用户安装工具。 |
| Codex 版本显示未知/缺失，但 Codex 能用 | 可执行文件可能不在 `PATH`（或由 Orca 内置提供）。把 `codex` 加入 `PATH` 后刷新；其余已就绪分段不受影响。 |
| 已安装 `rtk` 但 `rtk gain` 报错或版本过旧 | 确认是 RTK 1.4.0+（`rtk --version`），不是同名 Rust Type Kit；低于 1.4.0 的分段会显示版本过旧。 |
| OpenCode 显示版本过旧 | 安装了 OpenCode 1.x；TokenPilot 只支持 OpenCode v2，按官方 v2 安装方式升级后再检查。 |
| OpenCode `plugin list` 里 ecotokens 的 ID 是 `-` | ecotokens 0.34 的 V1 插件未被 OpenCode v2 加载。安装并同步 V2 shim（见 OpenCode 第 3 节），再 `opencode reload`；若官方 ecotokens 已原生支持 v2，则停用/restore shim。 |
| WorkBuddy 授权插件分段缺失 | OpenCode v2 配置的 `plugins` 未包含 `@magpie-community/opencode-workbuddy-auth`。用 `opencode plugin add` 或向现有 `plugins` 数组追加，保留其他配置，执行 `opencode reload` 后刷新。 |
| WorkBuddy 授权记录显示 0 条或缺失 | 运行 `opencode auth list` 核对；若没有 stored 记录，执行 `opencode auth login` 并选择浏览器方式完成登录。`stored` 只表示存在记录，不表示额度或有效性；追加不同账号需再次 `opencode auth login` 并在浏览器登录另一个账号，不要用同一账号重复登录充当追加；切换当前账号用 `opencode auth switch`（不是新增）；记录在但模型失败可 `opencode auth switch` 换账号或重登，检查网络/账号状态，不要打印密钥或导出凭据。 |
| WorkBuddy 桌面登录失败并提示加密 | WorkBuddy 5.6+ 桌面登录文件已加密，只有应用能解密；改用浏览器方式 `opencode auth login`（或包提供的其他官方方式）。 |
| OpenCode 认证记录在，但 Agent 无法调用模型 | 确认凭据是否过期/被撤销、是否选对 provider/模型；用 `opencode auth switch` 切换到其他已存账号验证，或按 OpenCode 官方登录流程重新登录。TokenPilot 的 `stored` 计数不能证明账号有效。 |
| Magpie 账号没有出现在 OpenCode/TokenPilot | 正常现象：Magpie 与 OpenCode 各自保存账号，互不共享；TokenPilot 只检查 OpenCode 配置与 `opencode auth list`，不读取 Magpie 的插件账号/状态。不要导入或复制凭据文件。 |
| Magpie 按旧教程找不到内置 WorkBuddy 或 `accounts signin` 无效 | Magpie v0.1.8004 起内置 WorkBuddy/WorkBuddy AI 已退役；新装请按 B 节 `magpie plugin add @magpie-community/opencode-workbuddy-auth`，用 `magpie plugin` 确认 id 为 `workbuddy` / `workbuddy-ai`，再 `magpie plugin login workbuddy` 浏览器登录；旧 `accounts signin`、旧内置路线与 `-plugin` 后缀不用于新装。 |
| 动态验证一直「观察中 / 证据不足」，但已配置 | 观察只验证端到端改写：确认目标智能体已实际使用工具、该工作区保持焦点、观察期间只运行目标智能体、worker/插件处于启用状态；面板 **复检** 可手动触发，worker 运行期间每 30 秒自动复检。若没有相应计数/节省增长或归因失败，继续显示证据不足不影响 **已配置**；配置或版本变化后本次验证会失效，需要重新开始。 |
| 计数不增长 | 确认 Hook 已生效（Codex 需在客户端信任 Hook；Claude 需允许改写后的命令），用 `rtk gain` / `ecotokens gain` 核对原生统计是否有数据；`ecotokens doctor --json` 是否 `ok=true`；换用受支持的普通命令（如 `git status`）并在目标智能体执行工具调用；时间范围/空数据显示为独立状态，不会伪造为 0。 |
| 红色重复接管警告 | 同一智能体同时配置了 RTK 与 EcoTokens（或包装脚本/多个插件条目）。按官方说明手动停用多余项并重启智能体后刷新；包装脚本、项目覆盖与运行时额外加载需另行核实。 |
| 预览提示已过期或文件已变化 | 预览两分钟有效且写入前会复查文件；重新生成预览并确认，若文件已被其他工具修改，先人工核对后再操作。 |
| 回滚按钮不可用 | 只有当前文件仍等于本插件上次写入的内容时才允许一键恢复；否则请按备份人工核对或按对应工具的官方方式恢复。 |

## 构建与交付（开发/维护）

直装用户可跳过本节。开发构建需要 **Node.js 20+、npm、zip、unzip**（与直装插件本身不同）：

```sh
npm ci
npm test                 # 隔离测试（node --test tests/*.test.mjs）
npm run release          # 类型检查 + 构建 + 打包
```

产出 `release/TokenPilot/` 目录与 `release/TokenPilot.zip`（另有同内容的旧名 `RTK-Manager` 版本），解压后目录根部直接包含 `orca-plugin.json`。`ACCEPTANCE.md` 还列出本地验收命令（在隔离副本中执行）：

```sh
unzip -t release/TokenPilot.zip
unzip -t release/RTK-Manager.zip
orca plugin validate release/TokenPilot --json
orca plugin check release/TokenPilot --json
```

本地加载与回退：

1. 在 Orca 设置中停用同 id（`tokenpilot` 及旧开发版 `rtk-manager`）的旧版本，避免冲突。
2. 加载 `release/TokenPilot/` 目录（或使用 `orca plugin install` 指向已构建目录），打开面板确认只读检查完成。
3. 回退时停用新版、重新选择旧目录即可；已确认写入可在链路段或配置备份中按条件回滚。

## 架构

```
┌──────────────────────────────────────────────┐
│ 面板 panel.tsx                               │
│ Overview · Claude · Codex · OpenCode · Stats │
└──────────────────┬───────────────────────────┘
                   │ protocol.ts（请求 / 响应）
┌──────────────────▼───────────────────────────┐
│  worker.mjs（trusted-worker）                │
│  detect.ts        配置读取 · 端口探测        │
│  interception.ts  接管冲突分析               │
│  stats.ts         原生节省统计               │
│  repair.ts        预览 · 写入 · 回滚         │
│  verify.ts        可选动态验证               │
│  env.ts           路径解析 · 文件 I/O        │
└──────────────────┬───────────────────────────┘
                   │ 只读探测；确认后有限写入
        ┌──────────┼──────────────┐
        ▼          ▼              ▼
  Claude Code    Codex       OpenCode v2
  settings.json  hooks.json  ecotokens CLI
  RTK Proxy      config.toml plugins/
  CC Switch
```

目录结构：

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

隔离开发环境变量（测试/开发用，普通用户无需设置）：

- `TOKENPILOT_HOME`：替换用户主目录（设置后不再搜索系统全局路径）
- `CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`OPENCODE_CONFIG_DIR`、`XDG_CONFIG_HOME`：分别覆盖各工具配置目录
- `PATH`：控制 `rtk`、`ecotokens`、`opencode` 等命令的查找顺序；`ecotokens-shim.mjs` 另支持 `--root` 或 `OPENCODE_CONFIG_DIR`

> Codex 首次使用请在客户端核对并信任 RTK Hook，未信任时仍可能执行原命令。`ACCEPTANCE.md` 记录了三端实测与模拟范围；本 README 引用的上游版本、命令与限制均以各官方项目当前文档及公开源码为准。
