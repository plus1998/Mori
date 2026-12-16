import type { UpstreamAgentCore } from "../shared/ipc";

/** Harness branding used both in gateway settings and the architecture diagram. */
export const AGENT_CORE_META = {
  codex: { name: "Codex", icon: "./agent-icons/codex.ico" },
  claude: { name: "Claude Code", icon: "./agent-icons/claude-code.ico" },
  pi: { name: "PI", icon: "./agent-icons/pi.svg" },
} satisfies Record<UpstreamAgentCore, { name: string; icon: string }>;
