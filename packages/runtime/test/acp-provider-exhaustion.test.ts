import { expect, test } from "bun:test";
import {
  isAcpProviderExhaustionMessage,
  isAcpUnstartedProviderFailure,
  isAntigravityErrorMessage,
  splitAcpProviderExhaustion,
  splitAntigravityErrorMessage,
} from "../src/acp-provider-exhaustion.js";

test("detects Cursor RetriableError / resource_exhausted envelopes", () => {
  expect(isAcpProviderExhaustionMessage("Error: RetriableError: [resource_exhausted] Error")).toBe(true);
  expect(isAcpProviderExhaustionMessage("ConnectError: [resource_exhausted] Error")).toBe(true);
  expect(isAcpProviderExhaustionMessage("Error: T: [resource_exhausted] Error")).toBe(true);
  expect(isAcpProviderExhaustionMessage("Working on your request.")).toBe(false);
});

test("detects HTTP/2 keepalive ping timeout RetriableError envelopes", () => {
  const message = "Error: RetriableError: [internal] HTTP/2 keepalive ping timed out after 5000ms";
  expect(isAcpProviderExhaustionMessage(message)).toBe(true);
  expect(
    isAcpUnstartedProviderFailure({
      agentText: message,
      sawTool: false,
      sawThought: false,
    }),
  ).toBe(true);
});

test("splits trailing exhaustion from a real assistant body", () => {
  expect(splitAcpProviderExhaustion("Error: RetriableError: [resource_exhausted] Error")).toEqual({
    body: "",
    envelope: "Error: RetriableError: [resource_exhausted] Error",
  });
  expect(
    splitAcpProviderExhaustion("I'll inspect the login page.\n\nError: T: [resource_exhausted] Error"),
  ).toEqual({
    body: "I'll inspect the login page.",
    envelope: "Error: T: [resource_exhausted] Error",
  });
  expect(splitAcpProviderExhaustion("I'll inspect the login page.")).toBeNull();
});

test("zero-output exhaustion is unstarted; tools, thoughts, or a real body are not", () => {
  expect(
    isAcpUnstartedProviderFailure({
      agentText: "Error: RetriableError: [resource_exhausted] Error",
      sawTool: false,
      sawThought: false,
    }),
  ).toBe(true);
  expect(
    isAcpUnstartedProviderFailure({
      agentText: "",
      sawTool: false,
      sawThought: false,
    }),
  ).toBe(true);
  expect(
    isAcpUnstartedProviderFailure({
      agentText: "Error: RetriableError: [resource_exhausted] Error",
      sawTool: true,
      sawThought: false,
    }),
  ).toBe(false);
  expect(
    isAcpUnstartedProviderFailure({
      agentText: "I'll inspect the login page.",
      sawTool: false,
      sawThought: false,
    }),
  ).toBe(false);
});

test("detects Antigravity upstream error envelopes without matching ordinary warning prose", () => {
  const err400 = "⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.";
  expect(isAntigravityErrorMessage(err400)).toBe(true);
  expect(isAntigravityErrorMessage("⚠️ RESOURCE_EXHAUSTED (code 429): Quota exceeded.")).toBe(true);
  expect(isAntigravityErrorMessage("⚠ HTTP 503 Service Unavailable")).toBe(true);
  expect(isAntigravityErrorMessage("⚠ transport error (InvalidArgument, HTTP 400)")).toBe(true);
  expect(isAntigravityErrorMessage("⚠ Agent execution terminated due to error.")).toBe(true);

  // Must stay distinct from Cursor's auto-retry exhaustion classifier.
  expect(isAcpProviderExhaustionMessage(err400)).toBe(false);

  // Ordinary assistant prose using warning icons must not be misclassified.
  expect(isAntigravityErrorMessage("⚠ 注意：修改前请先备份数据库")).toBe(false);
  expect(isAntigravityErrorMessage("⚠ Warning: this action is irreversible.")).toBe(false);
  expect(isAntigravityErrorMessage(`${err400}\n\n这是对报错原因的解释说明。`)).toBe(false);
});

test("splits standalone and trailing Antigravity error envelopes and classifies unstarted status", () => {
  const err400 = "⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.";
  expect(splitAntigravityErrorMessage(err400)).toEqual({
    body: "",
    envelope: err400,
    error: "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
  });
  expect(splitAntigravityErrorMessage(`已完成前两步查询。\n\n${err400}`)).toEqual({
    body: "已完成前两步查询。",
    envelope: err400,
    error: "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
  });
  expect(splitAntigravityErrorMessage(`${err400}\n\n这是普通分析说明。`)).toBeNull();
  expect(
    isAcpUnstartedProviderFailure({
      agentText: err400,
      sawTool: false,
      sawThought: false,
    }),
  ).toBe(true);
  expect(
    isAcpUnstartedProviderFailure({
      agentText: err400,
      sawTool: true,
      sawThought: false,
    }),
  ).toBe(false);
});
