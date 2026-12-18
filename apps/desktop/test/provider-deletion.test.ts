import { expect, test } from "bun:test";
import {
  collectProviderDeleteReferences,
} from "../src/main/provider-deletion";
import type { ThreadSummary } from "../src/shared/ipc";

const PROVIDER_ID = "provider-a";

test("only live threads are a provider deletion source, not retired presets", () => {
  expect(collectProviderDeleteReferences(PROVIDER_ID, [])).toEqual([]);
});

test("only active queued or running threads block deletion", () => {
  const threads = [
    threadWithProvider("queued", "queued-thread"),
    threadWithProvider("running", "running-thread"),
    threadWithProvider("idle", "idle-thread"),
    threadWithProvider("completed", "completed-thread"),
    threadWithProvider("failed", "failed-thread"),
  ];

  expect(collectProviderDeleteReferences(PROVIDER_ID, threads)).toEqual([
    { kind: "active_thread", id: "queued-thread", name: "queued-thread" },
    { kind: "active_thread", id: "running-thread", name: "running-thread" },
  ]);
});

test("detects active thread overrides and ignores unrelated providers", () => {
  const matchingOverride = threadWithOverride("running", "matching", PROVIDER_ID);
  const unrelated = threadWithOverride("running", "unrelated", "provider-b");

  expect(
    collectProviderDeleteReferences(PROVIDER_ID, [matchingOverride, unrelated]),
  ).toEqual([{ kind: "active_thread", id: "matching", name: "matching" }]);
});

function threadWithProvider(status: ThreadSummary["status"], id: string): ThreadSummary {
  return {
    id,
    title: id,
    status,
    runtimeConfig: {
      resolvedOrchestrationSnapshot: {
        mainAgent: {
          modelRef: { providerId: PROVIDER_ID, modelId: "model-a" },
        },
        agents: [],
      },
    },
  } as unknown as ThreadSummary;
}

function threadWithOverride(status: ThreadSummary["status"], id: string, providerId: string): ThreadSummary {
  return {
    id,
    title: id,
    status,
    runtimeConfig: {
      mainAgentModelOverride: {
        providerId,
        modelId: "model-a",
      },
    },
  } as unknown as ThreadSummary;
}
