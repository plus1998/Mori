/**
 * Native roles from the pinned v0.177.4 App Server:
 * https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/agent/role.rs#L315-L370
 *
 * The embedded explorer.toml is empty in this release. None of these roles
 * supply a developer prompt or lock a model. Do not derive their defaults from
 * Mori's template library, invent models, or add them to any shared home directory.
 */
export const CODEX_NATIVE_SUBAGENTS = [
  { key: "default", templateId: "builtin.codex.native.default",
    description: "Handles general delegated tasks." },
  { key: "explorer", templateId: "builtin.codex.native.explorer",
    description: "Investigates a focused question about the codebase." },
  { key: "worker", templateId: "builtin.codex.native.worker",
    description: "Implements a change, fixes a bug, or works on tests within an assigned scope." },
] as const;

export function isCodexNativeSubagent(templateId: string, agentKey: string): boolean {
  return CODEX_NATIVE_SUBAGENTS.some(role => role.templateId === templateId && role.key === agentKey);
}
