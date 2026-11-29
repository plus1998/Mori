import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listDiscoveredAntigravityAgents } from "../src/main/antigravity-agents-discovery";
import {
  ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES,
  parseAntigravityAgentFrontmatter,
  resolveAntigravityAgentName,
} from "../src/shared/antigravity-agents";

async function writeAgent(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

test("parses Antigravity YAML frontmatter including multiline description and defaults", () => {
  const parsed = parseAntigravityAgentFrontmatter(`---
name: release-auditor
description: >-
  Audits release manifests
  and verifies tests.
model: flash
permissionMode: plan
mainAgent: true
subagent: true
---
# Body
`);
  expect(parsed).toEqual({
    name: "release-auditor",
    description: "Audits release manifests and verifies tests.",
    model: "flash",
    permissionMode: "plan",
    mainAgent: true,
    subagent: true,
  });

  const defaults = parseAntigravityAgentFrontmatter("No frontmatter");
  expect(defaults).toEqual({
    name: "",
    description: "",
    mainAgent: true,
    subagent: true,
  });
});

test("derives fallback name from flat file stem or nested <dir>/agent.md", () => {
  expect(resolveAntigravityAgentName("", "/ws/.agents/agents/security-review.md")).toBe("security-review");
  expect(resolveAntigravityAgentName("", "/ws/.agents/agents/code-auditor/agent.md")).toBe("code-auditor");
  expect(resolveAntigravityAgentName("custom-name", "/ws/.agents/agents/ignored/agent.md")).toBe("custom-name");
});

test("discovers Antigravity subagents across account and workspace roots with precedence and subagent filtering", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-agents-test-"));
  const accountDir = path.join(base, "agy_00000000-0000-4000-8000-000000000001");
  const repoRoot = path.join(base, "repo");
  const nestedWs = path.join(repoRoot, "packages", "app");
  try {
    await fs.mkdir(path.join(repoRoot, ".git"), { recursive: true });
    await fs.mkdir(nestedWs, { recursive: true });

    // Account-level agents (lowest -> highest: antigravity-cli/agents < agents < config/agents)
    await writeAgent(
      path.join(accountDir, "antigravity-cli", "agents", "shared.md"),
      "---\nname: shared\ndescription: from cli\nmodel: flash\n---\n",
    );
    await writeAgent(
      path.join(accountDir, "config", "agents", "shared.md"),
      "---\nname: shared\ndescription: from account config\nmodel: pro\n---\n",
    );
    await writeAgent(
      path.join(accountDir, "config", "agents", "account-only", "agent.md"),
      "---\ndescription: nested account agent\n---\n",
    );
    await writeAgent(
      path.join(accountDir, "config", "agents", "main-only.md"),
      "---\nname: main-only\ndescription: main only\nmainAgent: true\nsubagent: false\n---\n",
    );

    // Workspace-level agents override account-level and repo-root agents
    await writeAgent(
      path.join(repoRoot, ".agents", "agents", "shared.md"),
      "---\nname: shared\ndescription: from repo root\npermissionMode: plan\n---\n",
    );
    await writeAgent(
      path.join(nestedWs, ".agents", "agents", "shared", "agent.md"),
      "---\nname: shared\ndescription: from nested workspace\nmodel: gemini-3.8-flash\npermissionMode: plan\n---\n",
    );
    // Higher precedence can disable subagent eligibility on an overridden agent
    await writeAgent(
      path.join(nestedWs, ".agents", "agents", "disabled-here.md"),
      "---\nname: disabled-here\nsubagent: false\n---\n",
    );
    await writeAgent(
      path.join(accountDir, "config", "agents", "disabled-here.md"),
      "---\nname: disabled-here\nsubagent: true\n---\n",
    );
    // Unrelated Cursor agent dir must NOT be picked up for Antigravity
    await writeAgent(
      path.join(nestedWs, ".cursor", "agents", "cursor-only.md"),
      "---\nname: cursor-only\ndescription: cursor agent\n---\n",
    );

    const result = await listDiscoveredAntigravityAgents({
      accountId: "agy_00000000-0000-4000-8000-000000000001",
      accountDir,
      workspacePath: nestedWs,
    });

    expect(result.builtins).toEqual(ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES);
    expect(result.agents.map((a) => a.name)).toEqual(["account-only", "shared"]);

    const accountOnly = result.agents.find((a) => a.name === "account-only");
    expect(accountOnly).toMatchObject({
      source: "account",
      rootRel: "config/agents",
      description: "nested account agent",
    });

    const shared = result.agents.find((a) => a.name === "shared");
    expect(shared).toMatchObject({
      source: "project",
      rootRel: ".agents/agents",
      description: "from nested workspace",
      model: "gemini-3.8-flash",
      permissionMode: "plan",
    });
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
