import { expect, test } from "bun:test";
import { GATEWAY_AGENT_CORE_HEADER, readGatewayAgentCore } from "../src/upstream/user-agent.js";

test("Harness attribution remains available independently of the User-Agent", () => {
  expect(readGatewayAgentCore(new Headers({ [GATEWAY_AGENT_CORE_HEADER]: "  PI " }))).toBe("pi");
  expect(readGatewayAgentCore(new Headers({ [GATEWAY_AGENT_CORE_HEADER]: "claude" }))).toBe("claude");
  expect(readGatewayAgentCore(new Headers({ [GATEWAY_AGENT_CORE_HEADER]: "codex" }))).toBe("codex");
  expect(readGatewayAgentCore(new Headers({ [GATEWAY_AGENT_CORE_HEADER]: "other" }))).toBeUndefined();
  expect(readGatewayAgentCore(new Headers())).toBeUndefined();
});
