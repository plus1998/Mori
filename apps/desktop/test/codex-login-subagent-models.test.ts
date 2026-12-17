import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { codexSubagentModelsFromMainCatalog } from "../src/main/codex-login-subagent-models";
import { CodexRemoteModelCatalogService, CODEX_MODELS_JSON_URL } from "../src/main/codex-model-catalog-remote";

test("the same local Codex main catalog supplies roles without a second account or network lookup", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-shared-codex-catalog-"));
  const cachePath = path.join(dir, "catalog.json");
  try {
    await writeFile(cachePath, JSON.stringify({
      version: 1, sourceUrl: CODEX_MODELS_JSON_URL, pricing: {},
      remote: [
        { modelId: "Fixture.Code", displayName: "Fixture Code", origin: "remote", hidden: false,
          defaultReasoningEffort: "persistent", reasoningEfforts: ["persistent", "medium", "medium", "unrecognized"] },
        { modelId: "hidden", displayName: "Hidden", origin: "remote", hidden: true, reasoningEfforts: ["high"] },
      ],
      manual: [{ modelId: "fixture-code", displayName: "Manual", origin: "manual", hidden: false, reasoningEfforts: [] }],
    }));
    let network = 0;
    const catalog = new CodexRemoteModelCatalogService({ cachePath, fetchImpl: (async () => {
      network++;
      throw new Error("test must not make a network request");
    }) as typeof fetch });
    expect(codexSubagentModelsFromMainCatalog(catalog.getLoadedModels())).toEqual([]);
    const main = await catalog.listModels();
    const children = codexSubagentModelsFromMainCatalog(catalog.getLoadedModels());
    expect(children.map(({ modelId }) => modelId)).toEqual(main.map(({ modelId }) => modelId));
    expect(children.find(({ modelId }) => modelId === "Fixture.Code")).toMatchObject({
      id: "cand-openai-fixture-code", supportedReasoningEfforts: ["persistent", "medium"], defaultReasoningEffort: "persistent",
    });
    expect(children.find(({ modelId }) => modelId === "fixture-code")).toEqual({
      id: "cand-openai-fixture-code", modelId: "fixture-code", displayName: "Manual",
    });
    expect(network).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a cold catalog cannot hold the visible SQLite roster open and one disk hydration serves concurrent views", async () => {
  const { createCodexSharedCatalogWarmup } = await import("../src/main/codex-login-subagent-models");
  const disk = Promise.withResolvers<import("../src/shared/models").CodexCatalogModelView[]>();
  let reads = 0;
  let refreshed = 0;
  let rejected = false;
  const ensure = createCodexSharedCatalogWarmup(() => { reads++; return disk.promise; },
    () => { refreshed++; }, () => { rejected = true; });
  const getRoster = () => {
    ensure();
    return { rows: ["Coder", "Reviewer"], choices: [] };
  };
  expect(getRoster().rows).toEqual(["Coder", "Reviewer"]);
  expect(getRoster().rows).toEqual(["Coder", "Reviewer"]);
  expect(refreshed).toBe(0);
  await Promise.resolve();
  expect(reads).toBe(1);
  disk.resolve([{ modelId: "test", displayName: "Test", reasoningEfforts: [], hidden: false, origin: "manual" }]);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(refreshed).toBe(1);
  expect(rejected).toBe(false);
});
