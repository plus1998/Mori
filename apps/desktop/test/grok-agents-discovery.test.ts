import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listDiscoveredGrokAgents } from "../src/main/grok-agents-discovery";
import {
  type GrokAgentInfo,
  mergeGrokAgentsByPrecedence,
  parseGrokAgentFrontmatter,
  resolveGrokAgentName,
} from "../src/shared/grok-agents";

test("parseGrokAgentFrontmatter reads scalar and multiline description", () => {
  const parsed = parseGrokAgentFrontmatter(`---
name: verifier
description: |
  Validate completed work.
  Report gaps.
model: inherit
readonly: true
is_background: false
---

You verify work.
`);
  expect(parsed).toEqual({
    name: "verifier",
    description: "Validate completed work.\nReport gaps.",
    model: "inherit",
    readonly: true,
    isBackground: false,
  });
});

test("resolveGrokAgentName falls back to filename stem", () => {
  expect(resolveGrokAgentName("", "/tmp/.grok/agents/security-reviewer.md")).toBe("security-reviewer");
  expect(resolveGrokAgentName("custom", "/tmp/x.md")).toBe("custom");
});

test("mergeGrokAgentsByPrecedence keeps higher-priority duplicate names", () => {
  const low: GrokAgentInfo = {
    name: "verifier",
    description: "user",
    readonly: false,
    isBackground: false,
    source: "user",
    layout: "codex",
    filePath: "/u/.codex/agents/verifier.md",
  };
  const high: GrokAgentInfo = {
    name: "verifier",
    description: "project grok",
    readonly: true,
    isBackground: false,
    source: "project",
    layout: "grok",
    filePath: "/p/.grok/agents/verifier.md",
  };
  expect(mergeGrokAgentsByPrecedence([low, high])).toEqual([high]);
});

test("listDiscoveredGrokAgents scans project .grok/agents and prefers .grok over .claude", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "eco-grok-agents-"));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "eco-grok-agents-home-"));
  try {
    await fs.mkdir(path.join(tmp, ".grok", "agents"), { recursive: true });
    await fs.mkdir(path.join(tmp, ".claude", "agents"), { recursive: true });
    await fs.writeFile(
      path.join(tmp, ".claude", "agents", "verifier.md"),
      `---
name: verifier
description: From Claude dir
---
`,
    );
    await fs.writeFile(
      path.join(tmp, ".grok", "agents", "verifier.md"),
      `---
name: verifier
description: From Grok dir
model: fast
---
`,
    );
    await fs.writeFile(
      path.join(tmp, ".grok", "agents", "debugger.md"),
      `---
name: debugger
description: Debug failures
---
`,
    );

    const result = await listDiscoveredGrokAgents(tmp, { homedir: home });
    expect(result.workspacePath).toBe(path.resolve(tmp));
    expect(result.builtins).toContain("explore");
    expect(result.agents.map((a) => a.name).sort()).toEqual(["debugger", "verifier"]);
    const verifier = result.agents.find((a) => a.name === "verifier");
    expect(verifier?.description).toBe("From Grok dir");
    expect(verifier?.layout).toBe("grok");
    expect(verifier?.source).toBe("project");
    expect(verifier?.model).toBe("fast");
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("listDiscoveredGrokAgents prefers project over user for same name", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "eco-grok-agents-proj-"));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "eco-grok-agents-user-"));
  try {
    await fs.mkdir(path.join(home, ".grok", "agents"), { recursive: true });
    await fs.mkdir(path.join(tmp, ".grok", "agents"), { recursive: true });
    await fs.writeFile(
      path.join(home, ".grok", "agents", "auditor.md"),
      `---
name: auditor
description: User auditor
---
`,
    );
    await fs.writeFile(
      path.join(tmp, ".grok", "agents", "auditor.md"),
      `---
name: auditor
description: Project auditor
---
`,
    );

    const result = await listDiscoveredGrokAgents(tmp, { homedir: home });
    expect(result.agents).toHaveLength(1);
    expect(result.agents[0]?.description).toBe("Project auditor");
    expect(result.agents[0]?.source).toBe("project");
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  }
});
