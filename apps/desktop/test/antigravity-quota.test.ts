import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import {
  AntigravityAccounts,
  buildAntigravityQuotaArgs,
  isAntigravityVersionAtLeast,
} from "../src/main/antigravity-accounts";
import { parseAntigravityQuota, parseCachedAntigravityQuota } from "../src/main/antigravity-quota";
import { AntigravityQuotaControl } from "../src/renderer/AntigravityQuotaControl";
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

  for (const model of [undefined, { id: "unknown-model" }]) {
    const html = render(model);
    expect(html).toContain("当前模型暂无额度信息");
    expect(html).toContain('class="codex-quota-mini-value">—');
  }
  const missingGroup = render({ id: "claude-sonnet-5-5" }, { ...initialQuota, windows: [gemini] });
  expect(missingGroup).toContain("当前模型暂无额度信息");
  expect(missingGroup).toContain('class="codex-quota-mini-value">—');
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
  try {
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
      async () => { throw new Error("unexpected login page"); },
    );

    const listed = await manager.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.quota).toEqual(agedQuota);

    if (process.platform === "darwin") {
      // Non-forced queryQuota returns the persisted cache even when older than 60s without invoking agy.
      const queried = await manager.queryQuota(accountId, false, generation);
      expect(queried).toEqual(agedQuota);
    }
  } finally {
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
      async () => { throw new Error("unexpected login page"); },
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
    const accounts = new AntigravityAccounts(root, async () => ({ env: {} }), async () => {
      throw new Error("unexpected login page");
    });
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
