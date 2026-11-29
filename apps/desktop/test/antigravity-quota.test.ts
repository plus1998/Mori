import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { AntigravityAccounts } from "../src/main/antigravity-accounts";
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
      async () => ({}),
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
