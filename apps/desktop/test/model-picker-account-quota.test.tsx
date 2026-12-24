import { expect, test } from "bun:test";
import type { TFunction } from "i18next";
import { createElement } from "react";
import {
  antigravityPickerQuotaEntries,
  codexPickerQuotaEntries,
  ModelPickerAccountQuota,
} from "../src/renderer/ModelPickerAccountQuota";
import { renderLocalized } from "./i18n-test";

const t = ((key: string, params?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    "settings.openaiAccounts.weeklyQuota": "周额度",
    "settings.openaiAccounts.monthlyQuota": "月额度",
    "settings.openaiAccounts.windowHours": `${params?.count} 小时额度`,
    "settings.openaiAccounts.quotaWindow": "额度窗口",
    "settings.openaiAccounts.quotaResetUnknown": "重置时间未知",
    "settings.openaiAccounts.quotaResetDueShort": "待刷新",
    "settings.openaiAccounts.quotaResetAtShort": `${params?.time} 重置`,
    "antigravityQuota.countedRemaining": `剩余 ${params?.count} 次`,
    "antigravityQuota.bucketUnavailable": "暂未提供百分比额度",
  };
  return map[key] ?? key;
}) as unknown as TFunction;

test("codexPickerQuotaEntries maps primary/secondary windows to remaining percentages", () => {
  const entries = codexPickerQuotaEntries(
    {
      fetchedAt: 1_000_000,
      rateLimit: {
        primaryWindow: { limitWindowSeconds: 18_000, usedPercent: 0, resetAt: 0, resetAfterSeconds: 3_600 },
        secondaryWindow: {
          limitWindowSeconds: 604_800,
          usedPercent: 1,
          resetAt: 2_000,
          resetAfterSeconds: 0,
        },
      },
    } as never,
    t,
  );
  expect(entries).toEqual([
    { key: "codex:0", label: "5 小时额度", remaining: 100, resetAt: 4_600_000 },
    { key: "codex:1", label: "周额度", remaining: 99, resetAt: 2_000_000 },
  ]);
});

test("antigravityPickerQuotaEntries filters by vendor group and orders 5h before weekly", () => {
  const entries = antigravityPickerQuotaEntries(
    {
      fetchedAt: 1_000,
      windows: [
        {
          id: "g-week",
          group: "gemini models",
          name: "Gemini",
          window: "weekly",
          remainingFraction: 0.99,
          resetAt: 9_000,
        },
        { id: "c-5h", group: "claude and gpt models", name: "Claude", window: "5h", remainingFraction: 0.5 },
        {
          id: "g-5h",
          group: "gemini models",
          name: "Gemini",
          window: "5h",
          remainingFraction: 0.42,
          resetAt: 5_000,
        },
      ],
      countedBuckets: [
        { id: "g-count", group: "gemini models", name: "Gemini", window: "weekly", remainingAmount: 3 },
      ],
    },
    "gemini models",
    t,
  );
  expect(entries.map((entry) => entry.key)).toEqual(["g-5h", "g-week", "g-count"]);
  expect(entries[0]).toMatchObject({ label: "5 小时额度", remaining: 42, resetAt: 5_000 });
  expect(entries[2]).toMatchObject({ label: "周额度", valueText: "剩余 3 次" });
});

test("antigravityPickerQuotaEntries prefixes groups when no vendor group filters", () => {
  const entries = antigravityPickerQuotaEntries(
    {
      fetchedAt: 1_000,
      windows: [
        { id: "a", group: "gemini models", name: "Gemini", window: "5h", remainingFraction: 1 },
        { id: "b", group: "claude and gpt models", name: "Claude", window: "5h", remainingFraction: 1 },
      ],
    },
    undefined,
    t,
  );
  expect(entries.map((entry) => entry.label)).toEqual([
    "gemini models · 5 小时额度",
    "claude and gpt models · 5 小时额度",
  ]);
});

test("ModelPickerAccountQuota renders bars, reset lines and low-remaining state like the Codex picker", () => {
  const markup = renderLocalized(
    createElement(ModelPickerAccountQuota, {
      entries: [
        { key: "a", label: "5 小时额度", remaining: 100, resetAt: 1_800_000_000_000 },
        { key: "b", label: "周额度", remaining: 8, resetAt: 1_800_000_000_000 },
      ],
      now: 1_700_000_000_000,
    }),
    "zh-CN",
  );
  expect(markup).toContain("composer-main-model-picker-account-quota");
  expect(markup).toContain("5 小时额度");
  expect(markup).toContain(">100%<");
  expect(markup).toContain(">8%<");
  expect(markup).toContain("is-limited");
  expect(markup).toContain('role="meter"');
  expect(markup).toContain("重置");
});

test("ModelPickerAccountQuota shows refresh failure and idle states", () => {
  const failed = renderLocalized(
    createElement(ModelPickerAccountQuota, { entries: [], error: "boom" }),
    "zh-CN",
  );
  expect(failed).toContain("Codex 额度刷新失败");
  const idle = renderLocalized(createElement(ModelPickerAccountQuota, { entries: [] }), "zh-CN");
  expect(idle).toContain("额度未获取");
});
