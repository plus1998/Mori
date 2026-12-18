import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ANTIGRAVITY_ACCOUNT_AGENT_ROOTS,
  ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES,
  ANTIGRAVITY_WORKSPACE_AGENT_ROOTS,
  type AntigravityAgentInfo,
  type AntigravityAgentSource,
  type AntigravityAgentsListResult,
  mergeAntigravitySubagentsByPrecedence,
  parseAntigravityAgentFrontmatter,
  resolveAntigravityAgentName,
} from "../shared/antigravity-agents";

export async function listDiscoveredAntigravityAgents(options: {
  includeShadowed?: boolean;
  accountId?: string;
  accountDir?: string;
  workspacePath?: string;
} = {}): Promise<AntigravityAgentsListResult> {
  const scanTasks: Array<Promise<AntigravityAgentInfo[]>> = [];

  if (options.accountDir?.trim()) {
    const accountDir = path.resolve(options.accountDir.trim());
    for (const rootRel of ANTIGRAVITY_ACCOUNT_AGENT_ROOTS) {
      scanTasks.push(scanAntigravityAgentsDir(path.join(accountDir, rootRel), "account", rootRel));
    }
  }

  let resolvedWorkspace: string | undefined;
  if (options.workspacePath?.trim()) {
    resolvedWorkspace = path.resolve(options.workspacePath.trim());
    const chain = await resolveWorkspaceDiscoveryChain(resolvedWorkspace);
    for (const ancestor of chain) {
      for (const rootRel of ANTIGRAVITY_WORKSPACE_AGENT_ROOTS) {
        scanTasks.push(scanAntigravityAgentsDir(path.join(ancestor, rootRel), "project", rootRel));
      }
    }
  }

  const ordered = (await Promise.all(scanTasks)).flat();

  return {
    ...(options.accountId ? { accountId: options.accountId } : {}),
    ...(resolvedWorkspace ? { workspacePath: resolvedWorkspace } : {}),
    agents: options.includeShadowed ? ordered : mergeAntigravitySubagentsByPrecedence(ordered),
    builtins: ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * Walk from the workspace up to its enclosing Git repository root (if any) and
 * return directories from lowest precedence (repo root) to highest (workspace).
 */
export async function resolveWorkspaceDiscoveryChain(workspaceDir: string): Promise<string[]> {
  const chain: string[] = [];
  let current = workspaceDir;
  for (;;) {
    chain.push(current);
    if (await pathExists(path.join(current, ".git"))) {
      return chain.reverse();
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return [workspaceDir];
    }
    current = parent;
  }
}

export async function scanAntigravityAgentsDir(
  directory: string,
  source: AntigravityAgentSource,
  rootRel: string,
): Promise<AntigravityAgentInfo[]> {
  let entries: import("node:fs").Dirent[];
  try {
    for (const candidate of [path.dirname(directory), directory]) {
      const entry = await fs.lstat(candidate);
      if (!entry.isDirectory() || entry.isSymbolicLink()) return [];
    }
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }

  entries.sort((left, right) => String(left.name).localeCompare(String(right.name)));
  const agents: AntigravityAgentInfo[] = [];

  for (const entry of entries) {
    const entryName = String(entry.name);
    let filePath: string | undefined;
    if (entry.isFile() && entryName.toLowerCase().endsWith(".md")) {
      filePath = path.join(directory, entryName);
    } else if (entry.isDirectory()) {
      filePath = await findNestedAgentMarkdown(path.join(directory, entryName));
    }
    if (!filePath) continue;

    let content: string;
    try {
      const file = await fs.open(filePath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size > 1_000_000) continue;
        const bytes = Buffer.alloc(info.size);
        const result = await file.read(bytes, 0, bytes.length, 0);
        if (result.bytesRead !== bytes.length) continue;
        content = bytes.toString("utf8");
      } finally { await file.close(); }
    } catch {
      continue;
    }

    const frontmatter = parseAntigravityAgentFrontmatter(content);
    const name = resolveAntigravityAgentName(frontmatter.name, filePath);
    if (!name) continue;

    agents.push({
      name,
      description: frontmatter.description,
      ...(frontmatter.model ? { model: frontmatter.model } : {}),
      ...(frontmatter.permissionMode ? { permissionMode: frontmatter.permissionMode } : {}),
      mainAgent: frontmatter.mainAgent,
      subagent: frontmatter.subagent,
      source,
      rootRel,
      filePath,
    });
  }

  return agents;
}

async function findNestedAgentMarkdown(subDir: string): Promise<string | undefined> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(subDir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const match = entries.find((entry) => entry.isFile() && String(entry.name).toLowerCase() === "agent.md");
  return match ? path.join(subDir, String(match.name)) : undefined;
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "ENOENT",
  );
}
