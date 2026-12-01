import { expect, test } from "bun:test";
import {
  coreSupportsFollowUpEscalate,
  coreSupportsMidTurnFollowUp,
  coreUsesInterruptForSteer,
  resolveFollowUpDeliveryModeForCore,
} from "../src/shared/thread-follow-up-core";

test("coreSupportsMidTurnFollowUp is Claude, Codex, PI, and Antigravity ACP", () => {
  expect(coreSupportsMidTurnFollowUp("claude")).toBe(true);
  expect(coreSupportsMidTurnFollowUp("codex")).toBe(true);
  expect(coreSupportsMidTurnFollowUp("acp")).toBe(false);
  expect(coreSupportsMidTurnFollowUp("acp", "cursor")).toBe(false);
  expect(coreSupportsMidTurnFollowUp("acp", "antigravity")).toBe(true);
  expect(coreSupportsMidTurnFollowUp("pi")).toBe(true);
  expect(coreSupportsMidTurnFollowUp(undefined)).toBe(false);
});

test("Cursor ACP follow-up steer uses interrupt; Claude/Codex/PI/Antigravity ACP keep native mid-turn steer", () => {
  expect(coreSupportsFollowUpEscalate("acp")).toBe(true);
  expect(coreSupportsFollowUpEscalate("acp", "cursor")).toBe(true);
  expect(coreSupportsFollowUpEscalate("acp", "antigravity")).toBe(true);
  expect(coreSupportsFollowUpEscalate("claude")).toBe(true);
  expect(coreSupportsFollowUpEscalate("codex")).toBe(true);
  expect(coreSupportsFollowUpEscalate("pi")).toBe(true);
  expect(coreSupportsFollowUpEscalate(undefined)).toBe(false);
  expect(coreUsesInterruptForSteer("acp")).toBe(true);
  expect(coreUsesInterruptForSteer("acp", "cursor")).toBe(true);
  expect(coreUsesInterruptForSteer("acp", "antigravity")).toBe(false);
  expect(coreUsesInterruptForSteer("claude")).toBe(false);
  expect(coreUsesInterruptForSteer("codex")).toBe(false);
  expect(coreUsesInterruptForSteer("pi")).toBe(false);
  expect(resolveFollowUpDeliveryModeForCore("acp", "steer")).toBe("steer");
  expect(resolveFollowUpDeliveryModeForCore("acp", "queue")).toBe("queue");
  expect(resolveFollowUpDeliveryModeForCore("acp", "steer", "antigravity")).toBe("steer");
  expect(resolveFollowUpDeliveryModeForCore("acp", "queue", "antigravity")).toBe("queue");
  expect(resolveFollowUpDeliveryModeForCore("claude", "steer")).toBe("steer");
  expect(resolveFollowUpDeliveryModeForCore("codex", "steer")).toBe("steer");
  expect(resolveFollowUpDeliveryModeForCore("pi", "steer")).toBe("steer");
  expect(resolveFollowUpDeliveryModeForCore("pi", "queue")).toBe("queue");
  expect(resolveFollowUpDeliveryModeForCore(undefined, "steer")).toBe("queue");
});
