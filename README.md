<div align="center">
  <img src="apps/desktop/public/splash-icon.png" width="112" alt="Mori Logo" />
  <h1>Mori</h1>
  <p><strong>把 Codex、Claude Code、Antigravity、Grok 和 Pi 放进同一个桌面软件</strong><br/>多账号互不串号 · 每个对话独立配工具和模型 · 看得清花了多少钱</p>
  <p>
    <strong>简体中文</strong> · <a href="README.en.md">English</a>
  </p>
  <p>
    <a href="https://github.com/plus1998/Mori/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/plus1998/Mori?include_prereleases&style=flat-square" /></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" /></a>
    <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-2563eb?style=flat-square" />
    <img alt="Status" src="https://img.shields.io/badge/status-beta-f59e0b?style=flat-square" />
  </p>
</div>

<p align="center">
  <a href="https://github.com/plus1998/Mori/releases"><strong>下载桌面端</strong></a> ·
  <a href="#快速开始"><strong>快速开始</strong></a> ·
  <a href="docs/acp-isolation.md"><strong>隔离与 ACP 设计</strong></a> ·
  <a href="docs/USER_GUIDE.md"><strong>使用指南</strong></a> ·
  <a href="docs/TECHNICAL.md"><strong>技术文档</strong></a>
</p>

![Mori 深色主题产品全景：项目边栏、任务会话与 Agent 工作区](docs/assets/eco-product-overview-dark.jpg)

<p align="center"><sub>同一个项目里，不同对话可以同时跑不同的 AI 工具、不同的账号和不同的模型。</sub></p>

---

## 它解决什么烦心事

- **不用开一堆窗口来回切**：一个桌面端同时跑 **Codex**、**Claude Code**、**Pi**、**Antigravity（`agy acp`）** 和 **Grok ACP**，每个对话想用哪个就选哪个，中途还能带着上下文换过去。
- **多个账号互不串号**：Antigravity 和 Grok 按独立目录存登录态；隔离没生效就直接报错提醒你，不会偷偷用回系统默认账号。→ [查看隔离设计](docs/acp-isolation.md)
- **不做订阅额度反代**：Codex 走官方 OAuth + `codex app-server`，Antigravity 走 `agy acp`，Grok 走 Grok ACP——直接跑官方运行时，只接管界面、审批和会话管理。
- **不会「假装记得」上下文**：续聊找不到历史会话时直接告诉你接不上，不会悄悄开新对话糊弄过去。
- **省掉不必要的贵模型账单**：主代理规划验收，多个低成本 Coder 并行干活；每个对话花了多少钱、缓存命中率多少都能直接看到。
- **上下文不互相污染**：MCP、Skills、内置浏览器（支持元素级引用校验）和权限按对话单独开关，工具通过 Mori MCP Hub 按需搜索，不会把几百个工具定义全塞进上下文。

---

## 核心亮点

### Multi-Agents 并发协作

配好成员、职责、账号/模型和并发上限，在对话里直接引用。支持**独立会话 + Git Worktree** 和**原生 SubAgents** 两种方式，完成后回报证据，由主代理统一整合验收，不通过继续返工。

![Mori Multi-Agents 并发协作流程：引用配置后由主代理拆任务并行派发，支持独立会话工作树与原生 SubAgents 两种模式，汇总证据后统一验收与返工](docs/assets/mori-multi-agents-flow-dark.jpg)

### 多个低成本 Coder 并发，账单降下来

让最聪明的模型做规划和验收，把独立、可并行的具体开发拆给多个便宜快速的 Coder 在干净上下文里并发执行。

![Mori 深色主题编排示意：主代理规划与验收，多个低成本 Coder 并发执行](docs/assets/eco-orchestration-future-dark.jpg)

### 钱花在哪了，一眼看清

按对话、角色和模型统计费用与缓存命中率，并对比单模型估算。

![Mori 深色主题费用与缓存面板](docs/assets/eco-cost-cache-dark.jpg)

### 离开电脑也能盯任务

仓库内置开源 Flutter 手机端，支持自建 Supabase 或 Tailscale 直连配对：看进度、回消息、点审批、发图和语音，支持 iOS 灵动岛和 Android 实时通知。

![Mori 移动端：会话列表与远程 Agent 对话](docs/assets/eco-mobile-demo.png)

> 更多能力（飞书工作伙伴多实例与独立知识库、CloakBrowser 代理隔离、局域网/Tailscale/Supabase 扫码分享文件、定时任务、DOCX/SVG/音视频预览等）见 [使用指南](docs/USER_GUIDE.md) 与 [更新日志](CHANGELOG.md)。

---

## 快速开始

### 下载安装

前往 **[GitHub Releases](https://github.com/plus1998/Mori/releases)** 下载安装包（macOS 13+ / Windows 10/11 / Linux x64）。

> macOS Beta 尚无苹果签名与公证，首次打开放行步骤见[使用指南](docs/USER_GUIDE.md)。

### 从源码运行

需要 Bun `1.4.0+`、Node.js `22.14.0+`。

```bash
git clone https://github.com/plus1998/Mori.git
cd Mori
bun install
bun run dev
```

启动后在「设置 → 模型服务商」填 API，或在账号管理里接入 Codex / Claude Code / Antigravity / Grok 即可开始使用。

---

## 文档导航

### 使用与总览

| 文档 | 内容 |
| --- | --- |
| [使用指南](docs/USER_GUIDE.md) | 安装、账号与模型配置、MCP、Skills、Multi-Agents、手机端与常见问题 |
| [技术文档](docs/TECHNICAL.md) | 架构、运行时、多协议网关、上下文、计费、存储与发布 |
| [更新日志](CHANGELOG.md) | 桌面端与移动端各版本更新记录 |
| Supabase 中继部署 | [Cloud 部署](docs/supabase-deploy.md) · [Docker 自托管](docs/supabase-self-host.md) · [火山引擎（实验性）](docs/supabase-volcengine.md) |

### 核心架构与设计

| 文档 | 内容 |
| --- | --- |
| [架构决策索引](docs/architecture/INDEX.md) | Codex / Claude / Pi / Antigravity 原生子代理、自定义供应商路由与角色库同步 |
| [Antigravity（`agy acp`）隔离与 ACP 设计](docs/acp-isolation.md) | 多账号目录隔离、强制文件存储校验、进程隔离、版本门控与 `cannot_resume` 保护 |
| [Mori MCP Hub 设计](docs/mcp-hub.md) | 固定双入口按需发现、作用域搜索、会话权限继承与调用审计 |
| [内置浏览器与元素级引用设计](docs/browser-reference.md) | 线程隔离浏览器、页面级 CDP、不可变元素选区与过期校验 |
| [飞书工作伙伴与多助理隔离架构](docs/feishu-assistants.md) | 1 个个人助理 + N 个工作助理硬隔离、飞书多应用接入、分诊与知识库 |
| 其他专项设计 | [会话分叉](docs/agent-session-fork.md) · [权限审批场景](docs/agent-approval-scenarios.md) · [排队消息](docs/queued-message-scenarios.md) · [定时任务](docs/scheduling-design.md) · [账号登录](docs/account-login-design.md) · [TTS 集成](docs/tts-integration.md) |

## 当前状态与协议

目前桌面端处于 Beta 阶段（`v0.3.4`），macOS 尚未完成苹果签名与公证；手机端和自建 Supabase 也在本仓库持续迭代，欢迎通过 Issues 反馈问题或建议。

基于 [MIT License](LICENSE) 开源。项目名称、Logo 和官方发布渠道不因 MIT 授权而自动获得商标授权。
