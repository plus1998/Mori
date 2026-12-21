import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GROK_AGENT_ROOTS,
  GROK_BUILTIN_SUBAGENT_TYPES,
  type GrokAgentInfo,
  type GrokAgentLayout,
  type GrokAgentSource,
  type GrokAgentsListResult,
  mergeGrokAgentsByPrecedence,
  parseGrokAgentFrontmatter,
  resolveGrokAgentName,
} from "../shared/grok-agents";

export async function listDiscoveredGrokAgents(
  workspacePath?: string,
  options: { homedir?: string } = {},
): Promise<GrokAgentsListResult> {
  const homedir = options.homedir ?? os.homedir();
  const ordered: GrokAgentInfo[] = [];

  for (const root of GROK_AGENT_ROOTS) {
    ordered.push(...(await scanAgentsDirectory(path.join(homedir, root.rel), "user", root.layout)));
  }

  if (workspacePath?.trim()) {
    const resolved = path.resolve(workspacePath.trim());
    for (const root of GROK_AGENT_ROOTS) {
      ordered.push(...(await scanAgentsDirectory(path.join(resolved, root.rel), "project", root.layout)));
    }
  }

  return {
    ...(workspacePath?.trim() ? { workspacePath: path.resolve(workspacePath.trim()) } : {}),
    agents: mergeGrokAgentsByPrecedence(ordered),
    builtins: GROK_BUILTIN_SUBAGENT_TYPES,
    scannedAt: new Date().toISOString(),
  };
}

async function scanAgentsDirectory(
  directory: string,
  source: GrokAgentSource,
  layout: GrokAgentLayout,
): Promise<GrokAgentInfo[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }

  const agents: GrokAgentInfo[] = [];
  for (const entry of entries) {
    const entryName = String(entry.name);
    if (!entry.isFile() || !entryName.toLowerCase().endsWith(".md")) {
      continue;
    }
    const filePath = path.join(directory, entryName);
    let content: string;
    try {
      content = await fs.readFile(filePath, "utf8");
    } catch {
      continue;
    }
    const frontmatter = parseGrokAgentFrontmatter(content);
    const name = resolveGrokAgentName(frontmatter.name, filePath);
    if (!name) {
      continue;
    }
    agents.push({
      name,
      description: frontmatter.description,
      ...(frontmatter.model ? { model: frontmatter.model } : {}),
      readonly: frontmatter.readonly,
      isBackground: frontmatter.isBackground,
      source,
      layout,
      filePath,
    });
  }
  return agents;
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "ENOENT",
  );
}
