import { expect, test } from "bun:test";
import { applyAcpGrokEnableSave, reconcileAcpGrokEnabled } from "../src/main/acp-grok-availability";

test("rising-edge enable rejected when probe fails", () => {
  expect(() =>
    applyAcpGrokEnableSave({
      nextEnabled: true,
      current: {},
      probe: { available: false, reasonKey: "handshakeFailed", detail: "auth" },
      probeFailedMessage: "probe-failed",
    }),
  ).toThrow("probe-failed");
});

test("already-enabled + probe fails → disables (and can keep other save fields)", () => {
  const patch = applyAcpGrokEnableSave({
    nextEnabled: true,
    current: { acpAgentsEnabled: { grok: true }, defaultCoreKind: "acp" },
    probe: { available: false, reasonKey: "missingCli" },
    probeFailedMessage: "probe-failed",
  });
  expect(patch).toEqual({ acpGrokEnabled: false, defaultCoreKind: "claude" });
  const otherFields = { sessionMode: "agent", contextWindowLimitTokens: 128_000 };
  expect({ ...otherFields, ...patch }).toMatchObject({
    sessionMode: "agent",
    contextWindowLimitTokens: 128_000,
    acpGrokEnabled: false,
    defaultCoreKind: "claude",
  });
});

test("disable falls back default core from acp", () => {
  expect(
    applyAcpGrokEnableSave({
      nextEnabled: false,
      current: { acpAgentsEnabled: { grok: true }, defaultCoreKind: "acp" },
      probe: { available: true },
      probeFailedMessage: "probe-failed",
    }),
  ).toEqual({ acpGrokEnabled: false, defaultCoreKind: "claude" });
});

test("post-save reconcile must reuse rising-edge probe (no-op when available)", () => {
  const probe = { available: true } as const;
  const applied = applyAcpGrokEnableSave({
    nextEnabled: true,
    current: {},
    probe,
    probeFailedMessage: "probe-failed",
  });
  expect(applied).toEqual({ acpGrokEnabled: true });
  // Same probe that passed rising-edge must not clear enable (re-probe flake risk).
  expect(
    reconcileAcpGrokEnabled({
      acpGrokEnabled: true,
      defaultCoreKind: "acp",
      probe,
    }),
  ).toBeUndefined();
});
