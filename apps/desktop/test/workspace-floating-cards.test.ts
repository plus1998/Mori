import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComposerAgentModelLabel } from "../src/renderer/composer-agent-model-labels";
import { defaultConfigSectionExpanded, WorkspaceFloatingCards } from "../src/renderer/WorkspaceFloatingCards";
import type { ImageGenerationArtifact } from "../src/shared/image-generation";
import type { SubagentEnabledSettings } from "../src/shared/ipc";

const settings: SubagentEnabledSettings = {
  explore: true,
  architect: false,
  coder: false,
  reviewer: false,
  tester: false,
};

function label(role: ComposerAgentModelLabel["role"], main = false): ComposerAgentModelLabel {
  return {
    role,
    displayName: String(role),
    title: String(role),
    main,
    ...(main ? {} : { subagentRole: role as keyof SubagentEnabledSettings }),
  };
}

test("config sections expand by default for at most three items", () => {
  expect(defaultConfigSectionExpanded(0)).toBe(true);
  expect(defaultConfigSectionExpanded(1)).toBe(true);
  expect(defaultConfigSectionExpanded(2)).toBe(true);
  expect(defaultConfigSectionExpanded(3)).toBe(true);
  expect(defaultConfigSectionExpanded(4)).toBe(false);
});

test("agent orchestration switches remain editable for an editable active thread", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      agentModelLabels: [label("explore"), label("coder")],
      subagentEnabled: { ...settings, coder: true },
      canEditComposerConfig: true,
      onToggleComposerSubagent: () => {},
    }),
  );

  expect(markup).toContain('aria-controls="workspace-agents-body"');
  expect(markup).toContain('aria-expanded="true"');
  expect(markup).toContain('aria-label="explore 已启用"');
  expect(markup).toContain('aria-label="coder 已启用"');
  expect(markup).not.toMatch(/role="switch"[^>]*disabled/);
});

test("agent orchestration defaults expanded for three subagents and collapsed for four", () => {
  const threeMarkup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      agentModelLabels: [label("explore"), label("coder"), label("reviewer")],
      subagentEnabled: { ...settings, coder: true },
      canEditComposerConfig: true,
      onToggleComposerSubagent: () => {},
    }),
  );

  expect(threeMarkup).toContain('aria-controls="workspace-agents-body"');
  expect(threeMarkup).toContain('aria-expanded="true"');
  expect(threeMarkup).toContain('id="workspace-agents-body"');

  const fourMarkup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      agentModelLabels: [label("explore"), label("coder"), label("reviewer"), label("tester")],
      subagentEnabled: { ...settings, coder: true },
      canEditComposerConfig: true,
      onToggleComposerSubagent: () => {},
    }),
  );

  expect(fourMarkup).toContain('aria-controls="workspace-agents-body"');
  expect(fourMarkup).toContain('aria-expanded="false"');
  expect(fourMarkup).not.toContain('id="workspace-agents-body"');
});

test("agy builtin reference expands by default when count is at most three", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      showAntigravityBuiltinReference: true,
    }),
  );

  expect(markup).toContain('aria-controls="workspace-agy-agents-body"');
  expect(markup).toContain('aria-expanded="true"');
  expect(markup).toContain('id="workspace-agy-agents-body"');
});

test("agent orchestration is hidden when the snapshot only has the main agent", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      agentModelLabels: [label("main", true)],
    }),
  );

  expect(markup).not.toContain("智能体编排");
});

test("ACP Grok agents roster is read-only (no switches)", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      grokAgentsRoster: {
        builtins: ["explore"],
        agents: [
          {
            name: "verifier",
            description: "Validate completed work",
            readonly: true,
            isBackground: false,
            source: "project",
            layout: "grok",
            filePath: "/repo/.grok/agents/verifier.md",
          },
        ],
      },
    }),
  );

  expect(markup).toContain('aria-controls="workspace-grok-agents-body"');
  expect(markup).toContain('id="workspace-grok-agents-body"');
  expect(markup).toContain("verifier");
  expect(markup).toContain("explore");
  expect(markup).toContain("只读");
  expect(markup).not.toContain('type="checkbox"');
});

test("ACP Grok roster hides Eco fake subagent toggles even if labels are passed", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      agentModelLabels: [label("explore"), label("coder")],
      subagentEnabled: { ...settings, coder: true },
      canEditComposerConfig: true,
      onToggleComposerSubagent: () => {},
      grokAgentsRoster: {
        builtins: ["explore"],
        agents: [],
      },
    }),
  );

  expect(markup).toContain('aria-controls="workspace-grok-agents-body"');
  expect(markup).not.toContain('aria-controls="workspace-agents-body"');
  expect(markup).not.toContain('type="checkbox"');
});

test("Multi-Agents run status is rendered inside workspace cards", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      multiAgentsRuns: [],
      multiAgentsLoadError: "offline",
    }),
  );

  expect(markup).toContain('aria-controls="workspace-multi-agents-runs-body"');
  expect(markup).toContain('id="workspace-multi-agents-runs-body"');
  expect(markup).toContain("读取 Multi-Agents 状态失败：offline");
});

test("Multi-Agents run card renders minimal header and dot-grid canvas while planning", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      multiAgentsRuns: [
        {
          id: "run_1",
          sourceThreadId: "thr_1",
          workspacePath: "/repo",
          status: "planning",
          createdAt: "2026-11-30T10:00:00.000Z",
          updatedAt: "2026-11-30T10:00:00.000Z",
          config: {
            id: "cfg_1",
            name: "本地模型",
            mode: "sessions",
            maxConcurrency: 2,
            agentKeys: [],
            members: [],
          },
          tasks: [],
        },
      ],
    }),
  );

  expect(markup).toContain("multi-agents-run-summary-top");
  expect(markup).toContain("multi-agents-canvas-svg");
  expect(markup).toContain("本地模型");
  expect(markup).toContain("待拆分");
  expect(markup).toContain("待派发");
  expect(markup).not.toContain('class="multi-agents-tasks"');
});

test("workspace Skills render as a collapsible section", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      skills: [
        {
          name: "local-skill",
          description: "Local skill",
          source: "project",
          directory: "/repo/.agents/skills/local-skill",
          skillFilePath: "/repo/.agents/skills/local-skill/SKILL.md",
          settingsKey: "project:agents:.agents/skills/local-skill/SKILL.md",
          layout: "agents",
          sdkReady: true,
        },
      ],
      composerSkillsEnabled: {
        "project:agents:.agents/skills/local-skill/SKILL.md": true,
      },
      canEditComposerConfig: true,
      onToggleComposerSkill: () => {},
    }),
  );

  expect(markup).toContain("workspace-skills-body");
  expect(markup).toContain("local-skill");
  expect(markup).toContain('aria-label="local-skill 已启用"');
});

test("session integrations expand by default when there are only two items", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      integrationAvailability: {
        integrations: [
          { id: "browser", enabled: true, available: true },
          {
            id: "imageGeneration",
            enabled: true,
            available: true,
            activeProfileName: "默认配置",
          },
        ],
      },
      composerIntegrationSettings: { browser: true, imageGeneration: false },
      canEditComposerConfig: true,
      onToggleComposerIntegration: () => {},
    }),
  );

  expect(markup).toContain('id="workspace-integrations-body"');
  expect(markup).toContain('aria-controls="workspace-integrations-body"');
  expect(markup).toContain("集成");
  expect(markup).toContain("浏览器");
  expect(markup).toContain("创意绘画");
  expect(markup).toContain("默认配置");
  expect(markup).toContain("1/2");
});

test("approved plan card shows title only without body preview", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      approvedPlan: {
        threadId: "thr_1",
        userPrompt: "做桌面 Beta",
        analysis: "analysis body",
        plan: "## 实现计划：桌面端首个 Beta 发布方案\n\n1. 打包\n2. 分发\n3. 反馈",
        workspacePath: "/repo",
        worktreePath: "/repo",
        planFilePath: ".claude/plans/beta.md",
      },
      onOpenPlan: () => {},
    }),
  );

  expect(markup).toContain("桌面端首个 Beta 发布方案");
  expect(markup).toContain("workspace-plan-card-trigger");
  expect(markup).toContain("workspace-plan-card-copy");
  expect(markup).toContain('aria-label="复制完整计划"');
  expect(markup).not.toContain(".claude/plans/beta.md");
  expect(markup).not.toContain("1. 打包");
  expect(markup).not.toContain("打开右侧面板查看完整计划");
});

test("browser instances render title plus hostname meta", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      browserInstances: [
        {
          id: "b1",
          title: "DeepSeek | 深度求索",
          url: "https://chat.deepseek.com/",
          faviconUrl: "https://chat.deepseek.com/favicon.ico",
        },
      ],
      onOpenBrowser: () => {},
    }),
  );

  expect(markup).toContain("浏览器");
  expect(markup).toContain("DeepSeek | 深度求索");
  expect(markup).toContain("chat.deepseek.com");
  expect(markup).toContain("workspace-browser-card-trigger");
  expect(markup).toContain('src="https://chat.deepseek.com/favicon.ico"');
  expect(markup).toContain("workspace-resource-row-favicon");
});

test("Agent Bash processes render as a stoppable workspace card", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      codexBackgroundTerminals: [
        {
          codexThreadId: "codex-thread",
          threadId: "thr_1",
          itemId: "item-bash",
          processId: "process-bash",
          workspacePath: "/repo",
          command: "bun run dev",
          osPid: 56282,
          cpuPercent: 2.5,
          rssKb: 208320,
        },
      ],
      onStopCodexBackgroundTerminal: async () => {},
    }),
  );

  expect(markup).toContain('aria-controls="workspace-agent-bash-body"');
  expect(markup).toContain("Agent Bash");
  expect(markup).toContain("bun run dev");
  expect(markup).toContain("PID 56282");
  expect(markup).toContain("CPU 2.5%");
  expect(markup).toContain("203 MB");
  expect(markup).toContain('aria-label="停止 Agent Bash 进程"');
  expect(markup).toContain("workspace-agent-bash-card-trigger");
});

test("Claude background Bash tasks render as a stoppable workspace card", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      claudeBackgroundTasks: [
        {
          threadId: "thr_1",
          taskId: "claude-task-1",
          workspacePath: "/repo",
          label: "bun run dev",
          status: "running",
          taskType: "local_bash",
        },
      ],
      onStopClaudeBackgroundTask: async () => {},
    }),
  );

  expect(markup).toContain('aria-controls="workspace-claude-bash-body"');
  expect(markup).toContain("Claude Bash");
  expect(markup).toContain("bun run dev");
  expect(markup).toContain("taskId claude-task-1");
  expect(markup).toContain('aria-label="停止 Agent Bash 进程"');
});

test("PI Bash tasks render their own card and stop control alongside Claude", () => {
  const markup = renderToStaticMarkup(createElement(WorkspaceFloatingCards, {
    hasActiveThread: true,
    piBashTasks: [{ threadId: "pi", taskId: "pi-bash", workspacePath: "/tmp", label: "PI sleep", taskType: "bash", status: "running" }],
    claudeBackgroundTasks: [{ threadId: "claude", taskId: "claude-bash", workspacePath: "/tmp", label: "Claude sleep", taskType: "local_bash", status: "running", isBackgrounded: false }],
    onStopPiBashTask: async () => {},
    onStopClaudeBackgroundTask: async () => {},
  }));
  expect(markup).toContain("PI Bash");
  expect(markup).toContain("Claude Bash");
  expect(markup).toContain("PI sleep");
  expect(markup).toContain("Claude sleep");
  expect(markup.match(/aria-label="停止 Agent Bash 进程"/g)).toHaveLength(2);
});

test("image generation tasks render as a workspace card and open the task panel", () => {
  const artifact: ImageGenerationArtifact = {
    id: "image_1",
    threadId: "thr_1",
    status: "completed",
    prompt: "一张城市夜景",
    parameters: { size: "1024x1024" },
    provider: "openai",
    profileName: "默认配置",
    model: "gpt-image-2",
    workspacePath: "/repo",
    generationRoot: "/repo/.eco/images",
    images: [],
    createdAt: "2026-08-10T10:00:00.000Z",
    updatedAt: "2026-08-10T10:00:00.000Z",
  };
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      imageArtifacts: [artifact],
      onOpenImageArtifact: () => {},
    }),
  );

  expect(markup).toContain('id="workspace-image-artifacts-body"');
  expect(markup).toContain("一张城市夜景");
  expect(markup).toContain("已完成");
  expect(markup).toContain("workspace-image-artifact-trigger");
});

test("a running workspace unlocks only the MCP and integration switches", () => {
  const markup = renderToStaticMarkup(
    createElement(WorkspaceFloatingCards, {
      hasActiveThread: true,
      canEditComposerConfig: false,
      canEditComposerTools: true,
      agentModelLabels: [label("explore")],
      subagentEnabled: settings,
      onToggleComposerSubagent: () => {},
      mcpServers: [{
        id: "test", name: "example", enabled: true, transport: "stdio", command: "example",
        argsJson: "[]", envJson: "{}", headersJson: "{}", allowedTools: "", createdAt: "", updatedAt: "",
      }],
      composerMcpSettings: { example: false },
      onToggleComposerMcpServer: () => {},
      integrationAvailability: {
        integrations: [
          { id: "browser", enabled: true, available: true },
          { id: "tts", enabled: false, available: false },
        ],
      },
      composerIntegrationSettings: { browser: false, tts: false },
      onToggleComposerIntegration: () => {},
    }),
  );
  const switches = markup.match(/<button[^>]*role="switch"[^>]*>/g) ?? [];
  expect(switches).toHaveLength(4);
  expect(switches.filter((button) => !button.includes("disabled"))).toHaveLength(2);
  expect(switches.find((button) => button.includes("example"))).not.toContain("disabled");
  expect(switches.find((button) => button.includes("浏览器"))).not.toContain("disabled");
  expect(switches.find((button) => button.includes("explore"))).toContain("disabled");
});
