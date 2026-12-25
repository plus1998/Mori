import { expect, test } from "bun:test";
import { ACP_CORE_CAPABILITIES, type AcpAgentId, CORE_KINDS, isCoreKind } from "../src/core-runtime";

test("CORE_KINDS includes acp and excludes first-class grok", () => {
  expect(CORE_KINDS).toContain("acp");
  expect(CORE_KINDS).not.toContain("grok");
});

test("isCoreKind accepts acp and rejects grok", () => {
  expect(isCoreKind("acp")).toBe(true);
  expect(isCoreKind("grok")).toBe(false);
});

test("AcpAgentId MVP is grok", () => {
  const id: AcpAgentId = "grok";
  expect(id).toBe("grok");
});

test("ACP_CORE_CAPABILITIES advertises plan/ask and eco planApproval", () => {
  expect(ACP_CORE_CAPABILITIES.toolApproval).toBe("unsupported");
  expect(ACP_CORE_CAPABILITIES.planApproval).toBe("eco");
  expect(ACP_CORE_CAPABILITIES.sessionModes).toEqual(["agent", "plan", "ask"]);
});
