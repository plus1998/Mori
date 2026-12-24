import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { useTranslation } from "react-i18next";
import {
  AntigravityAccounts,
  buildAntigravityQuotaArgs,
  isAntigravityVersionAtLeast,
} from "../src/main/antigravity-accounts";
import {
  parseAntigravityAcpUsageMarkdown,
  parseAntigravityQuota,
  parseCachedAntigravityQuota,
} from "../src/main/antigravity-quota";
import {
  AntigravityQuotaControl,
  AntigravityQuotaPopoverBody,
  resolveDefaultAntigravityQuotaTab,
} from "../src/renderer/AntigravityQuotaControl";
import {
  QuotaMeterWindows,
  buildAntigravityMeterWindows,
  resolveAntigravityQuotaGroupVendors,
} from "../src/renderer/CodexQuotaPoolDialog";
import { renderLocalized } from "./i18n-test";

const quotaOutput = (remaining: unknown = 0.9988) => JSON.stringify({
  status: "SUCCESS",
  response: "Gemini Models\tFive Hour Limit Remaining\t100%",
  command: {
    name: "usage",
    data: {
      groups: [
        { name: "Gemini Models", buckets: [
          { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: remaining, reset_time: "2026-11-29T09:33:12Z" },
        ] },
        { name: "Claude and GPT models", buckets: [
          { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
        ] },
      ],
    },
  },
});

test("reads precise structured quotas and omits the epoch reset sentinel", () => {
  const fetchedAt = Date.parse("2026-11-29T05:00:00Z");
  expect(parseAntigravityQuota(quotaOutput(), fetchedAt)).toEqual({
    fetchedAt,
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.9988,
        resetAt: Date.parse("2026-11-29T09:33:12Z"),
      },
      {
        id: "3p-weekly",
        group: "Claude and GPT models",
        name: "Weekly Limit Remaining",
        window: "weekly",
        remainingFraction: 1,
      },
    ],
  });
});

test("rejects malformed quotas and ordinary agy print output", () => {
  for (const output of [quotaOutput(1.5), quotaOutput(null), '{"status":"SUCCESS","response":"unknown command"}']) {
    expect(() => parseAntigravityQuota(output, 0)).toThrow("invalid quota response");
  }
});

test("preserves AGY 1.5.28+/1.5.29+ counted, unavailable, and informational quota buckets without fabricating zero", () => {
  const fetchedAt = Date.parse("2026-12-20T04:00:00Z");
  const partial = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.75 },
              { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly" },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              {
                id: "3p-daily",
                name: "Daily Messages",
                window: "daily",
                remaining_amount: 12,
                reset_time: "2026-12-21T00:00:00Z",
              },
            ],
          },
          {
            name: "Workspace Shared Pool",
            buckets: [],
          },
        ],
      },
    },
  });
  const parsed = parseAntigravityQuota(partial, fetchedAt);
  expect(parsed).toEqual({
    fetchedAt,
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.75,
      },
    ],
    countedBuckets: [
      {
        id: "3p-daily",
        group: "Claude and GPT models",
        name: "Daily Messages",
        window: "daily",
        remainingAmount: 12,
        resetAt: Date.parse("2026-12-21T00:00:00Z"),
      },
    ],
    unavailableBuckets: [
      {
        id: "gemini-weekly",
        group: "Gemini Models",
        name: "Weekly Limit Remaining",
        window: "weekly",
      },
    ],
    informationalGroups: ["Workspace Shared Pool"],
  });
  expect(parseCachedAntigravityQuota(parsed)).toEqual(parsed);

  // An empty groups array still fails explicitly.
  const emptyGroups = JSON.stringify({
    status: "SUCCESS",
    command: { name: "usage", data: { groups: [] } },
  });
  expect(() => parseAntigravityQuota(emptyGroups, fetchedAt)).toThrow("did not report any quota windows");
});

test("parses and renders AGY 1.5.29+/1.5.31+ ACP /usage markdown with counted, unavailable, and informational entries", () => {
  const fetchedAt = Date.parse("2026-12-20T04:00:00Z");
  const markdown = [
    "### Quota",
    "- **Gemini Models**",
    "  - Five Hour Limit Remaining: 91% (resets 2026-12-20 09:00 UTC)",
    "  - Weekly Limit Remaining: Quota info unavailable",
    "- **Claude and GPT models**",
    "  - Daily Messages: 12 remaining (resets 2026-12-21 00:00 UTC)",
    "- **Workspace Shared Pool**",
  ].join("\n");
  const parsed = parseAntigravityAcpUsageMarkdown(markdown, fetchedAt);
  expect(parsed).toEqual({
    fetchedAt,
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.91,
        resetAt: Date.parse("2026-12-20T09:00:00Z"),
      },
    ],
    countedBuckets: [
      {
        id: "3p-daily-messages",
        group: "Claude and GPT models",
        name: "Daily Messages",
        window: "daily-messages",
        remainingAmount: 12,
        resetAt: Date.parse("2026-12-21T00:00:00Z"),
      },
    ],
    unavailableBuckets: [
      {
        id: "gemini-weekly",
        group: "Gemini Models",
        name: "Weekly Limit Remaining",
        window: "weekly",
      },
    ],
    informationalGroups: ["Workspace Shared Pool"],
  });

  const geminiPopover = renderLocalized(
    createElement(AntigravityQuotaPopoverBody, {
      accountName: "大号",
      quota: parsed,
      activeTab: "gemini",
      onSelectTab: () => {},
      loading: false,
      onRefresh: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );
  expect(geminiPopover).toContain("剩余 91%");
  expect(geminiPopover).toContain("暂未提供百分比额度");

  const otherPopover = renderLocalized(
    createElement(AntigravityQuotaPopoverBody, {
      accountName: "大号",
      quota: parsed,
      activeTab: "other",
      onSelectTab: () => {},
      loading: false,
      onRefresh: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );
  expect(otherPopover).toContain("剩余 12 次");
  expect(otherPopover).toContain("Workspace Shared Pool");
  expect(otherPopover).toContain("共享额度池（无独立计量窗口）");

  // Composer mini pill shows counted remaining amount when percentage is absent for the active vendor group.
  const countedMini = renderLocalized(
    createElement(AntigravityQuotaControl, {
      accountId: "A",
      initialQuota: parsed,
      model: { id: "claude-sonnet-5-5" },
    }),
    "zh-CN",
  );
  expect(countedMini).toContain('class="codex-quota-mini-value">12');
  expect(countedMini).toContain("剩余 12 次");
});

test("composer quota shows only the selected model group's percentage and mini bars", () => {
  const initialQuota = parseAntigravityQuota(quotaOutput(0), Date.now());
  const [gemini, claudeGpt] = initialQuota.windows;
  if (!gemini || !claudeGpt) throw new Error("Expected both Antigravity quota groups");
  initialQuota.windows.push(
    { ...gemini, id: "gemini-weekly", window: "weekly", remainingFraction: 0.7494 },
    { ...claudeGpt, id: "3p-5h", window: "5h" },
  );
  const render = (model: { id: string; displayName?: string } | undefined, quota = initialQuota) => renderLocalized(
    createElement(AntigravityQuotaControl, { accountId: "A", initialQuota: quota, model }), "zh-CN",
  );

  for (const model of [{ id: "claude-sonnet-5-5" }, { id: "model-123", displayName: "GPT 5" }]) {
    const html = render(model);
    expect(html).toContain('class="codex-quota-mini-value">100%');
    expect(html.match(/style="width:100%"/g)).toHaveLength(2);
  }
  const geminiHtml = render({ id: "gemini-4-neon" });
  expect(geminiHtml).toContain('class="codex-quota-mini-value">0%');
  expect(geminiHtml).toContain('style="width:74.9%"');
  expect(geminiHtml).not.toContain('style="width:100%"');

  const roundedHtml = render({ id: "gemini-4-neon" }, {
    ...initialQuota,
    windows: [{ ...gemini, id: "gemini-weekly", window: "weekly", remainingFraction: 0.9847 }],
  });
  expect(roundedHtml).toContain('class="codex-quota-mini-value">98%');
  expect(roundedHtml).not.toContain("98.47%");

  for (const model of [undefined, { id: "unknown-model" }]) {
    const html = render(model);
    expect(html).toContain("当前模型暂无额度信息");
    expect(html).toContain('class="codex-quota-mini-value">—');
  }
  const missingGroup = render({ id: "claude-sonnet-5-5" }, { ...initialQuota, windows: [gemini] });
  expect(missingGroup).toContain("当前模型暂无额度信息");
  expect(missingGroup).toContain('class="codex-quota-mini-value">—');
});

test("composer prefers five-hour quota unless weekly remaining is below 10%", () => {
  const quota = parseAntigravityQuota(quotaOutput(0.92), Date.now());
  const [gemini] = quota.windows;
  if (!gemini) throw new Error("Expected Gemini quota");
  for (const [weekly, expected] of [[0.52, 92], [0.1, 92], [0.0999, 10], [0, 0]] as const) {
    const windows = [{ ...gemini, id: "gemini-weekly", window: "weekly", remainingFraction: weekly }, gemini];
    const html = renderLocalized(createElement(AntigravityQuotaControl, {
      accountId: "A", initialQuota: { ...quota, windows }, model: { id: "gemini-4-neon" },
    }), "zh-CN");
    expect(html).toContain(`class="codex-quota-mini-value">${expected}%`);
    expect(html).toContain(`剩余 ${expected}%`);
  }
});

test("quota popover tabs default to active model group and switch between Gemini and other models", () => {
  expect(resolveDefaultAntigravityQuotaTab({ id: "gemini-4-neon" })).toBe("gemini");
  expect(resolveDefaultAntigravityQuotaTab({ id: "claude-opus-5-5" })).toBe("other");
  expect(resolveDefaultAntigravityQuotaTab({ id: "model-123", displayName: "GPT 5" })).toBe("other");
  expect(resolveDefaultAntigravityQuotaTab(undefined)).toBe("gemini");

  const quota = parseAntigravityQuota(quotaOutput(0.82), Date.parse("2026-12-15T07:41:00Z"));
  const geminiTabHtml = renderLocalized(
    createElement(AntigravityQuotaPopoverBody, {
      accountName: "大号",
      quota,
      activeTab: "gemini",
      onSelectTab: () => {},
      loading: false,
      onRefresh: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );
  expect(geminiTabHtml).toContain("Gemini 模型");
  expect(geminiTabHtml).toContain("其他模型");
  expect(geminiTabHtml).toContain("Gemini Models");
  expect(geminiTabHtml).toContain("剩余 82%");
  expect(geminiTabHtml).not.toContain("Claude and GPT models");

  const otherTabHtml = renderLocalized(
    createElement(AntigravityQuotaPopoverBody, {
      accountName: "大号",
      quota,
      activeTab: "other",
      onSelectTab: () => {},
      loading: false,
      onRefresh: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );
  expect(otherTabHtml).toContain("Claude and GPT models");
  expect(otherTabHtml).toContain("剩余 100%");
  expect(otherTabHtml).not.toContain("Gemini Models");
});

test("orders 5-hour quota above weekly quota in popover, parsed JSON, and cached payloads", () => {
  const fetchedAt = Date.parse("2026-12-21T07:51:47Z");
  const reversedJson = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.79 },
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.98 },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.6 },
              { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.9 },
            ],
          },
        ],
      },
    },
  });
  const parsed = parseAntigravityQuota(reversedJson, fetchedAt);
  expect(parsed.windows.map(w => w.id)).toEqual(["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]);

  const unsortedCached = {
    fetchedAt,
    windows: [
      { id: "gemini-weekly", group: "Gemini Models", name: "Weekly Limit Remaining", window: "weekly", remainingFraction: 0.79 },
      { id: "gemini-5h", group: "Gemini Models", name: "Five Hour Limit Remaining", window: "5h", remainingFraction: 0.98 },
      { id: "3p-weekly", group: "Claude and GPT models", name: "Weekly Limit Remaining", window: "weekly", remainingFraction: 0.6 },
      { id: "3p-5h", group: "Claude and GPT models", name: "Five Hour Limit Remaining", window: "5h", remainingFraction: 0.9 },
    ],
  };
  expect(parseCachedAntigravityQuota(unsortedCached)?.windows.map(w => w.id)).toEqual([
    "gemini-5h",
    "gemini-weekly",
    "3p-5h",
    "3p-weekly",
  ]);

  // Even when a caller passes an unsorted quota directly, the popover renders 5h above weekly.
  for (const tab of ["gemini", "other"] as const) {
    const html = renderLocalized(
      createElement(AntigravityQuotaPopoverBody, {
        accountName: "大号",
        quota: unsortedCached,
        activeTab: tab,
        onSelectTab: () => {},
        loading: false,
        onRefresh: () => {},
        onDismiss: () => {},
      }),
      "zh-CN",
    );
    const fiveHourIndex = html.indexOf("5 小时额度");
    const weeklyIndex = html.indexOf("周额度");
    expect(fiveHourIndex).toBeGreaterThan(-1);
    expect(weeklyIndex).toBeGreaterThan(-1);
    expect(fiveHourIndex).toBeLessThan(weeklyIndex);
  }
});

test("validates persisted cached quotas and rejects malformed payloads", () => {
  const valid = {
    fetchedAt: Date.parse("2026-11-29T05:00:00Z"),
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.75,
        resetAt: Date.parse("2026-11-29T09:33:12Z"),
      },
    ],
  };
  expect(parseCachedAntigravityQuota(valid)).toEqual(valid);
  expect(parseCachedAntigravityQuota({ ...valid, fetchedAt: 0 })).toBeUndefined();
  expect(parseCachedAntigravityQuota({ ...valid, windows: [] })).toBeUndefined();
  expect(parseCachedAntigravityQuota({
    ...valid,
    windows: [{ ...valid.windows[0], remainingFraction: 1.5 }],
  })).toBeUndefined();
});

// Cached and warm ACP queries require a discoverable CLI, but must never launch a cold process.
async function installQuotaTestCli(root: string) {
  const windows = process.platform === "win32";
  await fs.writeFile(path.join(root, windows ? "agy.exe" : "agy"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  process.env.PATH = root + path.delimiter + (process.env.PATH ?? "");
}

test("loads persisted quota in list() and serves aged cache on non-forced queryQuota()", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-quota-test-"));
  const accountId = "agy_00000000-0000-4000-8000-000000000001";
  const generation = "gen-1";
  const agedQuota = {
    fetchedAt: Date.now() - 10 * 60_000,
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.8,
      },
    ],
  };
  const previousPath = process.env.PATH;
  try {
    await installQuotaTestCli(root);
    const accountDir = path.join(root, accountId);
    const cliDir = path.join(accountDir, "antigravity-cli");
    await fs.mkdir(cliDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(accountDir, "profile.json"), JSON.stringify({ name: "Test AGY", proxyMode: "direct" }), { mode: 0o600 });
    await fs.writeFile(path.join(accountDir, "verified"), generation, { mode: 0o600 });
    await fs.writeFile(path.join(cliDir, "antigravity-oauth-token"), "{}", { mode: 0o600 });
    const cacheKey = createHash("sha256").update(generation).digest("hex");
    await fs.writeFile(path.join(cliDir, `mori-quota-v1-${cacheKey}.json`), JSON.stringify(agedQuota), { mode: 0o600 });

    const manager = new AntigravityAccounts(
      root,
      async () => ({ env: {} }),
    );

    const listed = await manager.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.quota).toEqual(agedQuota);

    // Non-forced queryQuota returns the persisted cache even when older than 60s without invoking agy.
    const queried = await manager.queryQuota(accountId, false, generation);
    expect(queried).toEqual(agedQuota);
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("uses the catalog cache for an explicitly selected default model", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-model-cache-test-"));
  const accountId = "agy_00000000-0000-4000-8000-000000000001";
  const generation = "gen-1";
  const modelId = "gemini-pro";
  const catalog = {
    modelId,
    models: [{ id: modelId, displayName: "Gemini Pro" }],
    thinkingLevels: [{ value: "high", label: "High" }],
    currentThinkingLevel: "high",
  };
  try {
    const dir = path.join(root, accountId, "antigravity-cli");
    await fs.mkdir(dir, { recursive: true });
    const key = createHash("sha256").update(JSON.stringify([generation, undefined])).digest("hex");
    await fs.writeFile(path.join(dir, `mori-models-v1-${key}.json`), JSON.stringify(catalog));
    const accounts = new AntigravityAccounts(
      root,
      async () => { throw new Error("unexpected ACP launch"); },
    );
    accounts.assertReady = async () => generation;

    await expect(accounts.listModels(accountId, modelId)).resolves.toEqual(catalog);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("refresh drops old model catalogs after earlier thinking queries finish", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-refresh-test-"));
  const accountId = "agy_00000000-0000-4000-8000-000000000001";
  const dir = path.join(root, accountId, "antigravity-cli");
  const earlierQueryStarted = Promise.withResolvers<void>();
  const releaseEarlierQuery = Promise.withResolvers<void>();
  const model = "gemini-flash";
  const defaultModel = "gemini-pro";
  const catalog = (modelId: string, level: string) => ({
    modelId,
    models: [defaultModel, model].map(id => ({ id, displayName: id })),
    thinkingLevels: [{ value: level, label: level }],
    currentThinkingLevel: level,
  });
  let alternateQueries = 0;
  let refreshFails = false;
  try {
    await fs.mkdir(dir, { recursive: true });
    const accounts = new AntigravityAccounts(root, async () => ({ env: {} }));
    accounts.assertReady = async () => "gen-1";
    const catalogFetcher = accounts as unknown as {
      fetchModelCatalog: (
        id: string, generation: string, file: string, selected: string | undefined,
      ) => Promise<ReturnType<typeof catalog>>;
    };
    catalogFetcher.fetchModelCatalog = async (_id, _generation, file, selected) => {
      if (selected === undefined && refreshFails) throw new Error("refresh failed");
      const earlier = selected === model && ++alternateQueries === 1;
      if (earlier) {
        earlierQueryStarted.resolve();
        await releaseEarlierQuery.promise;
      }
      const data = catalog(selected ?? defaultModel, earlier ? "old" : "fresh");
      await fs.writeFile(file, JSON.stringify(data));
      return data;
    };

    const earlier = accounts.listModels(accountId, model);
    await earlierQueryStarted.promise;
    const refresh = accounts.listModels(accountId, undefined, true);
    const next = accounts.listModels(accountId, model);
    releaseEarlierQuery.resolve();

    expect((await earlier).currentThinkingLevel).toBe("old");
    expect((await refresh).modelId).toBe(defaultModel);
    expect((await next).currentThinkingLevel).toBe("fresh");
    refreshFails = true;
    await expect(accounts.listModels(accountId, undefined, true)).rejects.toThrow("refresh failed");
    expect((await accounts.listModels(accountId, model)).currentThinkingLevel).toBe("fresh");
    expect(alternateQueries).toBe(2);
  } finally {
    releaseEarlierQuery.resolve();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("selects dedicated agy usage --json subcommand on >= 1.5.22 and keeps -p /usage for older CLIs", () => {
  expect(isAntigravityVersionAtLeast("1.5.22", "1.5.22")).toBe(true);
  expect(isAntigravityVersionAtLeast("1.5.26", "1.5.22")).toBe(true);
  expect(isAntigravityVersionAtLeast("1.5.21", "1.5.22")).toBe(false);
  expect(isAntigravityVersionAtLeast(undefined, "1.5.22")).toBe(false);

  expect(buildAntigravityQuotaArgs("/tmp/usage.log", "1.5.26")).toEqual([
    "--log-file",
    "/tmp/usage.log",
    "usage",
    "--json",
  ]);
  expect(buildAntigravityQuotaArgs("/tmp/usage.log", "1.5.21")).toEqual([
    "-p",
    "/usage",
    "--output-format",
    "json",
    "--print-timeout",
    "30s",
    "--sandbox",
    "--log-file",
    "/tmp/usage.log",
  ]);
});

test("parses agy acp /usage markdown into structured quota windows and rejects malformed output", () => {
  const fetchedAt = Date.parse("2026-12-15T07:12:00Z");
  const sample = [
    "### Session",
    "- Context: 1200 / 1048576 tokens (0%)",
    "- Total tokens: 1200",
    "",
    "### Quota",
    "- **Gemini Models**",
    "  - Weekly Limit Remaining: 85% (resets 2026-12-21 07:34 UTC)",
    "  - Five Hour Limit Remaining: 44% (resets 2026-12-15 15:14 +0800)",
    "- **Claude and GPT models**",
    "  - Weekly Limit Remaining: 100%",
    "  - Five Hour Limit Remaining: 100%",
  ].join("\n");

  expect(parseAntigravityAcpUsageMarkdown(sample, fetchedAt)).toEqual({
    fetchedAt,
    windows: [
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.44,
        resetAt: Date.parse("2026-12-15T15:14:00+08:00"),
      },
      {
        id: "gemini-weekly",
        group: "Gemini Models",
        name: "Weekly Limit Remaining",
        window: "weekly",
        remainingFraction: 0.85,
        resetAt: Date.parse("2026-12-21T07:34:00Z"),
      },
      {
        id: "3p-5h",
        group: "Claude and GPT models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 1,
      },
      {
        id: "3p-weekly",
        group: "Claude and GPT models",
        name: "Weekly Limit Remaining",
        window: "weekly",
        remainingFraction: 1,
      },
    ],
  });

  // Local timezone abbreviation (Go `2006-01-02 15:04 MST`) resolves in the local OS timezone.
  const localSample = [
    "### Quota",
    "- **Gemini Models**",
    "  - Weekly Limit Remaining: 84% (resets 2026-12-21 15:34 CST)",
  ].join("\n");
  const parsedLocal = parseAntigravityAcpUsageMarkdown(localSample, fetchedAt);
  expect(parsedLocal.windows[0]?.resetAt).toBe(new Date(2026, 11, 21, 15, 34, 0).getTime());

  // Rejects missing/empty Quota section, out-of-range percentages, and unparseable reset times.
  for (const bad of [
    "",
    "### Session\n- Total tokens: 0",
    "### Quota\n",
    "### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 120%",
    "### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 80% (resets soon)",
  ]) {
    expect(() => parseAntigravityAcpUsageMarkdown(bad, fetchedAt)).toThrow();
  }
});

test("queryQuota prefers warm ACP /usage fast path and updates cache + broadcasts onQuotaChange", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-fast-quota-test-"));
  const accountId = "agy_00000000-0000-4000-8000-000000000002";
  const generation = "gen-fast-1";
  const broadcasted: unknown[] = [];
  let proxyCalls = 0;
  const previousPath = process.env.PATH;
  try {
    await installQuotaTestCli(root);
    const accountDir = path.join(root, accountId);
    const cliDir = path.join(accountDir, "antigravity-cli");
    await fs.mkdir(cliDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(accountDir, "profile.json"), JSON.stringify({ name: "Fast AGY", proxyMode: "direct" }), { mode: 0o600 });
    await fs.writeFile(path.join(accountDir, "verified"), generation, { mode: 0o600 });
    await fs.writeFile(path.join(cliDir, "antigravity-oauth-token"), "{}", { mode: 0o600 });

    const manager = new AntigravityAccounts(
      root,
      async () => {
        proxyCalls += 1;
        return { env: {} };
      },
      (event) => broadcasted.push(event),
      undefined,
      undefined,
      async (id, gen) => {
        expect(id).toBe(accountId);
        expect(gen).toBe(generation);
        return [
          "### Session",
          "- Context: 0 / 1048576 tokens (0%)",
          "",
          "### Quota",
          "- **Gemini Models**",
          "  - Weekly Limit Remaining: 84% (resets 2026-12-21 07:34 UTC)",
          "  - Five Hour Limit Remaining: 97% (resets 2026-12-15 12:14 UTC)",
        ].join("\n");
      },
    );

    const [quota, concurrent] = await Promise.all([
      manager.queryQuota(accountId, "dispatch", generation),
      manager.queryQuota(accountId, "dispatch", generation),
    ]);
    expect(concurrent).toEqual(quota);
    expect(await manager.queryQuota(accountId, "dispatch", generation)).toEqual(quota);
    expect(proxyCalls).toBe(0);
    expect(quota.windows).toEqual([
      {
        id: "gemini-5h",
        group: "Gemini Models",
        name: "Five Hour Limit Remaining",
        window: "5h",
        remainingFraction: 0.97,
        resetAt: Date.parse("2026-12-15T12:14:00Z"),
      },
      {
        id: "gemini-weekly",
        group: "Gemini Models",
        name: "Weekly Limit Remaining",
        window: "weekly",
        remainingFraction: 0.84,
        resetAt: Date.parse("2026-12-21T07:34:00Z"),
      },
    ]);
    expect(broadcasted).toHaveLength(1);
    expect(broadcasted[0]).toMatchObject({ accountId, loginGeneration: generation, quota });
    await manager.queryQuota(accountId, true, generation);
    expect(broadcasted).toHaveLength(2);
    await expect(manager.queryQuota(accountId, "dispatch", "another-generation")).rejects.toThrow("sign-in changed");
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("refreshQuotaAfterUsage enforces 3-minute cooldown, uses warm ACP only, and stays silent on failure", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-post-usage-test-"));
  const accountId = "agy_00000000-0000-4000-8000-000000000003";
  const generation = "gen-post-1";
  const broadcasted: unknown[] = [];
  let proxyCalls = 0;
  let warmCalls = 0;
  let warmShouldFail = false;
  let remainingPercent = 82;
  const previousPath = process.env.PATH;
  try {
    await installQuotaTestCli(root);
    const accountDir = path.join(root, accountId);
    const cliDir = path.join(accountDir, "antigravity-cli");
    await fs.mkdir(cliDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(accountDir, "profile.json"), JSON.stringify({ name: "Auto AGY", proxyMode: "direct" }), { mode: 0o600 });
    await fs.writeFile(path.join(accountDir, "verified"), generation, { mode: 0o600 });
    await fs.writeFile(path.join(cliDir, "antigravity-oauth-token"), "{}", { mode: 0o600 });

    const manager = new AntigravityAccounts(
      root,
      async () => {
        proxyCalls += 1;
        return { env: {} };
      },
      (event) => broadcasted.push(event),
      undefined,
      undefined,
      async () => {
        warmCalls += 1;
        if (warmShouldFail) throw new Error("warm probe failed");
        return [
          "### Quota",
          "- **Gemini Models**",
          `  - Weekly Limit Remaining: ${remainingPercent}% (resets 2026-12-21 07:34 UTC)`,
        ].join("\n");
      },
    );

    const t0 = Date.parse("2026-12-15T08:00:00Z");
    const first = await manager.refreshQuotaAfterUsage(accountId, generation, { now: t0 });
    expect(first?.windows[0]?.remainingFraction).toBe(0.82);
    expect(warmCalls).toBe(1);
    expect(proxyCalls).toBe(0);
    expect(broadcasted).toHaveLength(1);

    // Within 3-minute cooldown: skipped without hitting ACP or fallback.
    remainingPercent = 80;
    const withinCooldown = await manager.refreshQuotaAfterUsage(accountId, generation, { now: t0 + 179_000 });
    expect(withinCooldown).toBeUndefined();
    expect(warmCalls).toBe(1);

    // After 3-minute cooldown: refreshes via warm ACP and broadcasts updated quota.
    const afterCooldown = await manager.refreshQuotaAfterUsage(accountId, generation, { now: t0 + 180_000 });
    expect(afterCooldown?.windows[0]?.remainingFraction).toBe(0.8);
    expect(warmCalls).toBe(2);
    expect(broadcasted).toHaveLength(2);

    // Warm probe failure after cooldown: silent undefined, no error broadcast, no cold fallback.
    warmShouldFail = true;
    const failed = await manager.refreshQuotaAfterUsage(accountId, generation, { now: t0 + 360_000 });
    expect(failed).toBeUndefined();
    expect(warmCalls).toBe(3);
    expect(proxyCalls).toBe(0);
    expect(broadcasted).toHaveLength(2);
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("quota pool renders vendor icons instead of long group names for Antigravity windows", () => {
  expect(resolveAntigravityQuotaGroupVendors("Gemini Models")).toEqual(["google"]);
  expect(resolveAntigravityQuotaGroupVendors("Claude and GPT models")).toEqual(["anthropic", "gpt"]);
  expect(resolveAntigravityQuotaGroupVendors("Claude Models")).toEqual(["anthropic"]);
  expect(resolveAntigravityQuotaGroupVendors("GPT Models")).toEqual(["gpt"]);
  expect(resolveAntigravityQuotaGroupVendors("Custom Pool")).toEqual([]);

  const fetchedAt = Date.parse("2026-12-21T07:51:47Z");
  const quota = {
    fetchedAt,
    windows: [
      { id: "gemini-5h", group: "Gemini Models", name: "Five Hour Limit Remaining", window: "5h", remainingFraction: 1 },
      { id: "gemini-weekly", group: "Gemini Models", name: "Weekly Limit Remaining", window: "weekly", remainingFraction: 0.46 },
      { id: "3p-5h", group: "Claude and GPT models", name: "Five Hour Limit Remaining", window: "5h", remainingFraction: 1 },
      { id: "3p-weekly", group: "Claude and GPT models", name: "Weekly Limit Remaining", window: "weekly", remainingFraction: 0.69 },
      { id: "custom-5h", group: "Custom Pool", name: "Five Hour Limit Remaining", window: "5h", remainingFraction: 0.5 },
    ],
  };

  let windows: ReturnType<typeof buildAntigravityMeterWindows> = [];
  function CaptureWindows() {
    const { t } = useTranslation();
    windows = buildAntigravityMeterWindows(quota, t);
    return createElement(QuotaMeterWindows, { windows, now: fetchedAt });
  }
  const html = renderLocalized(createElement(CaptureWindows), "zh-CN");
  expect(windows[0]?.displayLabel).toBe("5 小时额度");
  expect(windows[0]?.label).toBe("Gemini Models · 5 小时额度");
  expect(windows[0]?.vendorIcons).toEqual(["google"]);
  expect(windows[2]?.displayLabel).toBe("5 小时额度");
  expect(windows[2]?.label).toBe("Claude and GPT models · 5 小时额度");
  expect(windows[2]?.vendorIcons).toEqual(["anthropic", "gpt"]);
  expect(windows[4]?.displayLabel).toBeUndefined();
  expect(windows[4]?.vendorIcons).toBeUndefined();
  expect(windows[4]?.label).toBe("Custom Pool · 5 小时额度");
  expect(html).toContain('src="./agent-icons/gemini.png"');
  expect(html).toContain('src="./agent-icons/claude-code.ico"');
  expect(html).toContain('src="./agent-icons/codex.ico"');
  expect(html).toContain('title="Gemini Models · 5 小时额度"');
  expect(html).toContain('title="Claude and GPT models · 5 小时额度"');
  expect(html).toContain('aria-label="Claude and GPT models · 5 小时额度"');
  expect(html).toContain('<span class="codex-pool-window-label-text">5 小时额度</span>');
  expect(html).toContain('<span class="codex-pool-window-label-text">周额度</span>');
  expect(html).toContain('<span class="codex-pool-window-label-text">Custom Pool · 5 小时额度</span>');
  expect(html).not.toContain('<span class="codex-pool-window-label-text">Claude and GPT models · 5 小时额度</span>');
});

test("invalidateQuotaAfterExhaustion evicts cached memory and disk quota and forces fresh dispatch telemetry", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-exhaust-"));
  const accountId = "agy_11111111-1111-4111-8111-111111111111";
  const generation = "gen-exhaust-1";
  const previousPath = process.env.PATH;
  let remainingPercent = 85;
  let warmQueries = 0;
  try {
    await installQuotaTestCli(root);
    const accountDir = path.join(root, accountId);
    const cliDir = path.join(accountDir, "antigravity-cli");
    await fs.mkdir(cliDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(accountDir, "profile.json"), JSON.stringify({ name: "Exhausted AGY", proxyMode: "direct" }), { mode: 0o600 });
    await fs.writeFile(path.join(accountDir, "verified"), generation, { mode: 0o600 });
    await fs.writeFile(path.join(cliDir, "antigravity-oauth-token"), "{}", { mode: 0o600 });

    const manager = new AntigravityAccounts(
      root,
      async () => ({ env: {} }),
      undefined,
      undefined,
      undefined,
      async () => {
        warmQueries += 1;
        return [
          "### Quota",
          "- **Gemini Models**",
          `  - Weekly Limit Remaining: ${remainingPercent}% (resets 2099-12-31 00:00 UTC)`,
        ].join("\n");
      },
    );

    // Initial dispatch populates memory + disk cache with 85% and far-future reset.
    const initial = await manager.queryQuota(accountId, "dispatch", generation);
    expect(initial.windows[0]?.remainingFraction).toBe(0.85);
    expect(warmQueries).toBe(1);

    // Without invalidation, dispatch reuses the stale 85% cache even after upstream drops to 0.
    remainingPercent = 0;
    const cachedBeforeInvalidation = await manager.queryQuota(accountId, "dispatch", generation);
    expect(cachedBeforeInvalidation.windows[0]?.remainingFraction).toBe(0.85);
    expect(warmQueries).toBe(1);

    // After runtime quota exhaustion, invalidation evicts cache and forces fresh 0% telemetry.
    await manager.invalidateQuotaAfterExhaustion(accountId, generation);
    const freshAfterInvalidation = await manager.queryQuota(accountId, "dispatch", generation);
    expect(freshAfterInvalidation.windows[0]?.remainingFraction).toBe(0);
    expect(warmQueries).toBe(2);
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    await fs.rm(root, { recursive: true, force: true });
  }
});
