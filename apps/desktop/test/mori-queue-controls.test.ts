import { expect, test } from "bun:test";
import { readQueueControl, readQueueEdit, readQueueReorder } from "../src/shared/mori-queue-control";

test("Mori queue edit, withdraw, steer and reorder require the originally observed revisions", () => {
  const base = { assistantId: "personal", followUpId: "first", expectedContentVersion: 2 };
  expect(readQueueControl(base)).toEqual(base);
  expect(readQueueEdit({ ...base, prompt: "更正出发日期" }).expectedContentVersion).toBe(2);
  for (const invalid of [0, -1, undefined, 1.5, "2"])
    expect(() => readQueueControl({ ...base, expectedContentVersion: invalid })).toThrow();
  const order = {
    assistantId: "personal",
    followUpIds: ["second", "first"],
    expectedVersions: { first: 2, second: 1 },
  };
  expect(readQueueReorder(order)).toEqual(order);
  for (const bad of [
    { ...order, expectedVersions: { first: 2 } },
    { ...order, expectedVersions: { first: 2, second: 0 } },
    { ...order, followUpIds: ["first", "first"] },
    { ...order, expectedVersions: { first: 2, second: 1, other: 5 } },
  ])
    expect(() => readQueueReorder(bad)).toThrow();
});
