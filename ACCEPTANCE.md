# TokenPilot 1.0.0 发版验收

2026-12-30，macOS，插件 ID `tokenpilot`。保留原版本号。建议先本地试用，公开发布前再完成图形界面和生产环境验证。

## 构建与交付

从干净的 Git 副本执行以下命令。项目包含类型声明，不需要从其他目录引用依赖。

```sh
npm ci
npm test
npm run release
unzip -t release/TokenPilot.zip
unzip -t release/RTK-Manager.zip
orca plugin validate release/TokenPilot --json
orca plugin check release/TokenPilot --json
```

24 项 Node 测试。两份 ZIP 解压后各含 9 个文件，清单、面板、协议、worker、JSONC 与 TOML 许可证、README 及两个 shim 文件。防漏包测试单独列出预期文件，检查非空和逐字节一致，在独立目录用 V1 样本执行安装、同步和还原。

## 实测

Orca CLI 的 plugin check 运行了 worker 和面板，未报告 issues。另在隔离 HOME 中加载解压后的 worker，用测试驱动代替 Orca 存储和面板通信，执行预览、确认、复检与恢复。三端客户端实际运行，模型由本地 HTTP 服务模拟，返回固定工具调用 `ls -la sample`，目录含 120 个空文件。以下数字只说明这次工具输出，不能外推到账单。

| 客户端 | 观察结果 |
| --- | --- |
| Claude Code 2.1.358 + RTK 1.4.0 | 前后 Hook 复检 configured。首次权限提示后允许改写后的测试命令，客户端回传 RTK 格式。此阶段 rtk gain 累计 3 条，约 2.2K → 671，节省 69.8%，含测试开销。 |
| Codex 0.180.0 + RTK 1.4.0 | PreToolUse 复检 configured。hooks/list 报 untrusted 时原始输出 1860 tokens，单独信任隔离环境中的该 Hook 后状态 trusted，实际返回 295 tokens。用的是 Codex 输出计数。 |
| OpenCode 2.7.0 + EcoTokens 0.34.0 | 真实 V1 由 ecotokens install 生成。使用独立端口，ZIP 内脚本安装后 plugin list 显示 ecotokens，复检 pluginLoad 为 configured。ecotokens gain --json 记录 1 次 opencode 拦截，1860 → 606，节省 67.42%。 |

Claude 按后、前顺序还原，Codex 还原前置 Hook，两端复检 missing，原先不存在的配置文件均已移除。OpenCode restore 后 mode 为 legacy，原 V1 的 SHA-256 与安装前一致，活动 shim 已删除，重新加载后旧插件 ID 恢复为 `-`。仅停止隔离服务。

## 范围限制

未进行 Orca 桌面 UI 手动点击、生产模型计费、代理路由、长期运行或其他平台验证。自动测试含模拟 CLI 和配置样本。安装和还原不需要改动已有用户会话。
