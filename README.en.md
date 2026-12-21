<div align="center">
  <img src="apps/desktop/public/splash-icon.png" width="112" alt="Mori Logo" />
  <h1>Mori</h1>
  <p><strong>Codex, Claude Code, Antigravity, Grok, and Pi in one desktop app</strong><br/>Separate accounts that don't collide · Per-session tools &amp; models · Clear cost tracking</p>
  <p>
    <a href="README.md">简体中文</a> · <strong>English</strong>
  </p>
  <p>
    <a href="https://github.com/plus1998/Mori/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/plus1998/Mori?include_prereleases&style=flat-square" /></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" /></a>
    <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-2563eb?style=flat-square" />
    <img alt="Status" src="https://img.shields.io/badge/status-beta-f59e0b?style=flat-square" />
  </p>
</div>

<p align="center">
  <a href="https://github.com/plus1998/Mori/releases"><strong>Download Desktop</strong></a> ·
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="docs/acp-isolation.en.md"><strong>Isolation &amp; ACP</strong></a> ·
  <a href="docs/USER_GUIDE.en.md"><strong>User Guide</strong></a> ·
  <a href="docs/TECHNICAL.en.md"><strong>Technical Docs</strong></a>
</p>

![Mori dark workspace with the project sidebar, task conversation, and Agent workspace](docs/assets/eco-product-overview-dark.jpg)

<p align="center"><sub>Different chats in the same project can run different AI coding tools, accounts, and models side by side.</sub></p>

---

## Why use Mori

- **One app instead of five windows**: Run **Codex**, **Claude Code**, **Pi**, **Antigravity (`agy acp`)**, and **Grok ACP** in one workspace—pick per chat, and hand off context when you switch.
- **Accounts don't step on each other**: Separate directories keep Antigravity and Grok logins isolated; if isolation fails to verify, Mori stops with an error instead of falling back to your system account. → [Isolation design](docs/acp-isolation.en.md)
- **No shady API proxying**: Codex uses official OAuth + `codex app-server`, Antigravity runs `agy acp`, and Grok runs Grok ACP—official runtimes directly, no subscription-to-API proxying.
- **No fake "resumed" chats**: If a past session can't be resumed, Mori tells you straight instead of quietly starting a blank chat.
- **Cut top-tier model spend**: Let a strong model plan and verify while multiple low-cost Coders execute in parallel—with full spend and prompt-cache tracking.
- **Clean context per chat**: Toggle MCP, Skills, built-in browser (with verified element references), and permissions per chat. Tools load on demand via the Mori MCP Hub instead of flooding the prompt.

---

## Highlights

### Multi-Agents parallel collaboration

Save reusable configurations with members, roles, accounts/models, and concurrency caps. Dispatch across **isolated sessions + Git worktrees** or **native SubAgents**, collect evidence, and let the lead integrate, verify, or send work back.

![Mori Multi-Agents workflow: saved config dispatched by Lead Agent across isolated session worktrees or native SubAgents, followed by evidence reporting, unified acceptance, and rework loop](docs/assets/mori-multi-agents-flow-dark.jpg)

### Parallel low-cost Coders

Keep planning and acceptance on a frontier model while dispatching independent slices to multiple faster, cheaper Coders in clean contexts.

![Mori dark orchestration diagram: lead planner with multiple low-cost Coders running in parallel](docs/assets/eco-orchestration-future-dark.jpg)

### Clear spend &amp; prompt-cache tracking

Track cost and cache hit rate by chat, role, and model—and compare against a single-model estimate.

![Mori dark billing and prompt-cache panel](docs/assets/eco-cost-cache-dark.jpg)

### Stay on top from your phone

The open-source Flutter companion connects via self-hosted Supabase or Tailscale pairing—check progress, reply, approve actions, send images/voice, and follow tasks with iOS Live Activities and Android live notifications.

![Mori mobile: session list and remote Agent chat](docs/assets/eco-mobile-demo.png)

> For more features (multi-instance Feishu work assistants with isolated knowledge bases, CloakBrowser proxy isolation, QR + PIN file sharing over LAN / Tailscale / Supabase, scheduling, DOCX/SVG/media preview, and more), see the [User Guide](docs/USER_GUIDE.en.md) and [Changelog](CHANGELOG.md).

---

## Quick start

### Download

Grab the installer for macOS 13+, Windows 10/11, or Linux x64 from **[GitHub Releases](https://github.com/plus1998/Mori/releases)**.

> macOS Beta builds aren't Apple-signed or notarized yet—see the [User Guide](docs/USER_GUIDE.en.md) for first-launch steps.

### Run from source

Requires Bun `1.4.0+` and Node.js `22.14.0+`.

```bash
git clone https://github.com/plus1998/Mori.git
cd Mori
bun install
bun run dev
```

After launch, add API keys under **Settings → Model Providers**, or connect Codex / Claude Code / Antigravity / Grok from account management.

---

## Documentation

### Guides &amp; overview

| Doc | What's inside |
| --- | --- |
| [User Guide](docs/USER_GUIDE.en.md) | Setup, accounts, providers, MCP, Skills, Multi-Agents, mobile, and FAQ |
| [Technical Docs](docs/TECHNICAL.en.md) | Architecture, runtimes, multi-protocol gateway, context, billing, storage, and releases |
| [Changelog](CHANGELOG.md) | Release notes across desktop and mobile |
| Supabase relay | [Cloud deploy](docs/supabase-deploy.md) · [Docker self-host](docs/supabase-self-host.md) · [Volcengine (experimental)](docs/supabase-volcengine.md) |

### Architecture &amp; design

| Doc | What's inside |
| --- | --- |
| [Architecture Decisions](docs/architecture/INDEX.md) | Codex / Claude / Pi / Antigravity native subagents, custom provider routing &amp; role catalog sync |
| [Antigravity (`agy acp`) Isolation &amp; ACP Design](docs/acp-isolation.en.md) | Account directory isolation, forced file storage checks, process-per-session, version gating &amp; `cannot_resume` |
| [Mori MCP Hub Design](docs/mcp-hub.en.md) | Two-tool on-demand discovery, scoped search, session inheritance &amp; call auditing |
| [Built-In Browser &amp; Element References](docs/browser-reference.en.md) | Thread-isolated browser, scoped CDP, immutable selections &amp; stale checks |
| [Feishu Work Assistants &amp; Isolation](docs/feishu-assistants.en.md) | 1 personal + N isolated work assistants, multi-app Feishu, triage &amp; knowledge bases |
| More design docs (zh) | [Session fork](docs/agent-session-fork.md) · [Approval scenarios](docs/agent-approval-scenarios.md) · [Queued messages](docs/queued-message-scenarios.md) · [Scheduling](docs/scheduling-design.md) · [Account login](docs/account-login-design.md) · [TTS](docs/tts-integration.md) |

## Status &amp; License

Desktop is currently in Beta (`v0.3.4`), and macOS builds aren't Apple-signed or notarized yet. The mobile client and self-hosted Supabase relay live in this repo—feedback and bug reports are welcome via Issues.

Open source under the [MIT License](LICENSE). The project name, logo, and official distribution channels are not automatically licensed as trademarks under the MIT license.
