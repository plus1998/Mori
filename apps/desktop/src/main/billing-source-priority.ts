import type { BillingUsageSource } from "../shared/ipc";
import type { UsageLedgerSource } from "./usage-ledger";

const ANTIGRAVITY_FIRST_SOURCE_PRIORITY = ["antigravity", "proxy", "sdk", "codex", "pi"] as const;

export const DEFAULT_BILLING_SOURCE_PRIORITY: readonly BillingUsageSource[] = ["sdk", "proxy", "codex", "pi"];
export const PROXY_FIRST_BILLING_SOURCE_PRIORITY: readonly BillingUsageSource[] = [
  "proxy",
  "sdk",
  "codex",
  "pi",
];
export const CODEX_FIRST_BILLING_SOURCE_PRIORITY: readonly BillingUsageSource[] = [
  "codex",
  "proxy",
  "sdk",
  "pi",
];
export const PI_FIRST_BILLING_SOURCE_PRIORITY: readonly BillingUsageSource[] = [
  "pi",
  "proxy",
  "sdk",
  "codex",
];

export const DEFAULT_LEDGER_SOURCE_PRIORITY: readonly UsageLedgerSource[] = ["sdk", "proxy", "codex", "pi"];
export const PROXY_FIRST_LEDGER_SOURCE_PRIORITY: readonly UsageLedgerSource[] = [
  "proxy",
  "sdk",
  "codex",
  "pi",
];
export const CODEX_FIRST_LEDGER_SOURCE_PRIORITY: readonly UsageLedgerSource[] = [
  "codex",
  "proxy",
  "sdk",
  "pi",
];
export const PI_FIRST_LEDGER_SOURCE_PRIORITY: readonly UsageLedgerSource[] = ["pi", "proxy", "sdk", "codex"];

export function resolveBillingSourcePriority(
  sourceBreakdown: Partial<Record<BillingUsageSource, unknown>>,
): readonly BillingUsageSource[] {
  if (sourceBreakdown.antigravity) return ANTIGRAVITY_FIRST_SOURCE_PRIORITY;
  return sourceBreakdown.pi
    ? PI_FIRST_BILLING_SOURCE_PRIORITY
    : sourceBreakdown.codex
      ? CODEX_FIRST_BILLING_SOURCE_PRIORITY
      : sourceBreakdown.proxy
        ? PROXY_FIRST_BILLING_SOURCE_PRIORITY
        : DEFAULT_BILLING_SOURCE_PRIORITY;
}

export function resolveLedgerSourcePriority(
  sourceBreakdown: Partial<Record<UsageLedgerSource, unknown>>,
): readonly UsageLedgerSource[] {
  if (sourceBreakdown.antigravity) return ANTIGRAVITY_FIRST_SOURCE_PRIORITY;
  return sourceBreakdown.pi
    ? PI_FIRST_LEDGER_SOURCE_PRIORITY
    : sourceBreakdown.codex
      ? CODEX_FIRST_LEDGER_SOURCE_PRIORITY
      : sourceBreakdown.proxy
        ? PROXY_FIRST_LEDGER_SOURCE_PRIORITY
        : DEFAULT_LEDGER_SOURCE_PRIORITY;
}

export function selectPrimaryBillingSource(
  sourceBreakdown: Partial<Record<BillingUsageSource, unknown>>,
): BillingUsageSource | undefined {
  const priority = resolveBillingSourcePriority(sourceBreakdown);
  return priority.find((source) => sourceBreakdown[source]);
}
