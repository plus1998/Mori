/**
 * Antigravity (`agy acp`) custom subagent discovery types and parsers.
 *
 * Antigravity loads Markdown custom agents with YAML frontmatter from:
 * - Account-isolated `--gemini-dir` roots (`antigravity-cli/agents`, `agents`, `config/agents`)
 * - Workspace roots (`_agent/agents`, `_agents/agents`, `.agent/agents`, `.agents/agents`)
 * supporting both `<name>.md` and `<name>/agent.md`.
 *
 * Eco only discovers these for a read-only session roster; `agy acp` loads and runs them.
 */

export type AntigravityAgentSource = "account" | "project";

/** Lowest → highest precedence within an account's isolated `--gemini-dir`. */
export const ANTIGRAVITY_ACCOUNT_AGENT_ROOTS = [
  "antigravity-cli/agents",
  "agents",
  "config/agents",
] as const;

/** Lowest → highest precedence within a workspace directory. */
export const ANTIGRAVITY_WORKSPACE_AGENT_ROOTS = [
  "_agent/agents",
  "_agents/agents",
  ".agent/agents",
  ".agents/agents",
] as const;

/** Google-documented Agy roles (https://antigravity.google/docs/subagents/#built-in-subagents).
 * Reference only: the ACP login/initialize handshake does not enumerate the
 * built-ins of a particular session. App/CLI-specific features are not added here. */
export const ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES = [
  "self",
  "research",
  "image-generator",
] as const;

export type AntigravityBuiltinSubagentType = (typeof ANTIGRAVITY_BUILTIN_SUBAGENT_TYPES)[number];

export interface AntigravityAgentInfo {
  name: string;
  description: string;
  model?: string;
  permissionMode?: string;
  mainAgent: boolean;
  subagent: boolean;
  source: AntigravityAgentSource;
  rootRel: string;
  filePath: string;
}

export interface AntigravityAgentsListResult {
  accountId?: string;
  workspacePath?: string;
  /** Deduped custom subagents (`subagent !== false`, project wins over account). */
  agents: AntigravityAgentInfo[];
  /** Google-documented built-in roles, not an ACP capability response. */
  builtins: readonly AntigravityBuiltinSubagentType[];
  scannedAt: string;
}

export type AntigravityAgentFrontmatter = {
  name: string;
  description: string;
  model?: string;
  permissionMode?: string;
  mainAgent: boolean;
  subagent: boolean;
};

export function parseAntigravityAgentFrontmatter(content: string): AntigravityAgentFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { name: "", description: "", mainAgent: true, subagent: true };
  }
  const block = match[1] ?? "";
  const name = readYamlScalar(block, "name");
  const description = readYamlString(block, "description");
  const model = readYamlScalar(block, "model") || undefined;
  const permissionMode = readYamlScalar(block, "permissionMode") || undefined;
  const mainAgent = readYamlBoolean(block, "mainAgent") ?? true;
  const subagent = readYamlBoolean(block, "subagent") ?? true;
  return {
    name,
    description,
    ...(model ? { model } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    mainAgent,
    subagent,
  };
}

/** Prefer frontmatter `name`; otherwise derive from `<name>.md` or `<name>/agent.md`. */
export function resolveAntigravityAgentName(frontmatterName: string, filePath: string): string {
  const fromFrontmatter = frontmatterName.trim();
  if (fromFrontmatter) {
    return fromFrontmatter;
  }
  const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  const fileName = segments.at(-1) ?? "";
  if (fileName.toLowerCase() === "agent.md") {
    return (segments.at(-2) ?? "").trim();
  }
  return fileName.replace(/\.md$/i, "").trim();
}

/**
 * Merge agents so higher-precedence entries win on `name` (case-insensitive),
 * then keep only agents eligible to be invoked as subagents (`subagent !== false`).
 * Call with lowest-priority entries first.
 */
export function mergeAntigravitySubagentsByPrecedence(
  entries: readonly AntigravityAgentInfo[],
): AntigravityAgentInfo[] {
  const byName = new Map<string, AntigravityAgentInfo>();
  for (const entry of entries) {
    const key = entry.name.trim().toLowerCase();
    if (!key) continue;
    byName.set(key, entry);
  }
  return Array.from(byName.values())
    .filter((entry) => entry.subagent)
    .sort((left, right) => left.name.localeCompare(right.name));
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function readYamlScalar(block: string, key: string): string {
  const match = block.match(new RegExp(`^${key}\\s*:\\s*(.*)$`, "m"));
  if (!match) return "";
  const raw = (match[1] ?? "").trim();
  if (!raw || raw.startsWith("|") || raw.startsWith(">")) return "";
  return unquoteYaml(raw);
}

function readYamlString(block: string, key: string): string {
  const lines = block.split(/\r?\n/);
  const pattern = new RegExp(`^${key}\\s*:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i]?.match(pattern);
    if (!match) continue;
    const raw = (match[1] ?? "").trim();
    if (raw === "|" || raw === "|-" || raw === ">" || raw === ">-") {
      const collected: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = lines[j] ?? "";
        if (!next.trim()) {
          collected.push("");
          continue;
        }
        if (!/^\s+/.test(next)) break;
        collected.push(next.trim());
      }
      return collected.join(raw.startsWith("|") ? "\n" : " ").trim();
    }
    return unquoteYaml(raw);
  }
  return "";
}

function readYamlBoolean(block: string, key: string): boolean | undefined {
  const raw = readYamlScalar(block, key).toLowerCase();
  if (raw === "true") return true;
  if (raw === "false") return false;
  return undefined;
}
