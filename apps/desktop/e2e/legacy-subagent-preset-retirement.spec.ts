import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "./fixtures/electron-app";
import { resolveUnpackagedUserDataDir } from "./helpers/feed-skeleton";


const suffix = process.env.ECO_DEV_USER_DATA_SUFFIX ?? "";
const isolatedProfile = /^LegacyRetirement-[a-z0-9]+$/i.test(suffix)
  ? resolveUnpackagedUserDataDir(suffix) : undefined;
test.skip(!isolatedProfile, "Requires a new isolated LegacyRetirement-* Electron profile.");
const dbPath = isolatedProfile ? path.join(isolatedProfile, "eco-coding.sqlite") : "";
const providerId = "legacy-retirement-fixture";
const blocked = "fixture-live-binding";
const removable = "fixture-old-preset-binding";
const presetId = "fixture-old-coding-preset";
let workspace: string;
let ownsProfile = false;

test.beforeAll(async () => {
  if (!isolatedProfile) return;
  await mkdir(path.dirname(isolatedProfile), { recursive: true });
  // Refuse to seed or clean an existing personalized profile, even with a matching name.
  await mkdir(isolatedProfile, { recursive: false });
  ownsProfile = true;
  workspace = await mkdtemp(path.join(tmpdir(), "mori-retired-roles-workspace-"));
  execFileSync("bun", [fileURLToPath(new URL("./helpers/seed-legacy-subagent-retirement.ts", import.meta.url)),
    dbPath, providerId, blocked, removable, presetId], { stdio: "inherit" });
});

test.afterAll(async () => {
  if (workspace) await rm(workspace, { recursive: true, force: true });
  if (ownsProfile && isolatedProfile) await rm(isolatedProfile, { recursive: true, force: true });
});

test("retired presets stay on disk but cannot select, register or block a formal model", async ({ ecoPage: page }) => {
  const settings = await page.evaluate(() => window.eco.getModelSettings());
  expect(settings.routeProfiles).toEqual([]);
  expect(settings.subagentOrchestrations).toEqual([]);
  expect(await page.evaluate(() => [
    "testRouteProfile", "saveRouteProfile", "deleteRouteProfile", "saveSubagentOrchestration", "deleteSubagentOrchestration",
  ].filter((key) => key in window.eco))).toEqual([]);
  expect(await page.evaluate((id) => window.eco.listCandidateModels(id).then((rows) => rows.map((row) => row.modelId)), providerId))
    .toEqual(["formal-model", "formal-but-only-old-binding"]);
  const roster = await page.evaluate(({ workspacePath, id, activeModelId, oldId }) => {
    const oldRequest = {
      workspacePath, coreKind: "codex" as const,
      mainModel: { providerId: id, modelId: "formal-model", candidateModelId: activeModelId },
      orchestrationId: oldId, // Older desktop/mobile selector payload, intentionally ignored.
    };
    return window.eco.getProjectSubagentSettings(oldRequest);
  }, { workspacePath: workspace, id: providerId, activeModelId: blocked, oldId: presetId });
  expect(roster.definitions.some((def) => def.source === "codex-native" && def.agentKey === "explorer")).toBe(true);
  expect(roster.definitions.some((def) => def.name === "Old role preset")).toBe(false);
  expect(await page.evaluate((id) => window.eco.listCandidateReferences(id), removable)).toEqual([]);
  expect(await page.evaluate((id) => window.eco.deleteCandidateModel(id), removable)).toEqual({ ok: true });
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    expect(db.prepare("SELECT name FROM route_profiles WHERE id=?").get(presetId)?.name).toBe("Old model preset");
    expect(db.prepare("SELECT id FROM subagent_orchestrations WHERE id=?").get(presetId)?.id).toBe(presetId);
  } finally { db.close(); }
});

test("current workflow bindings still independently block deletion through desktop IPC", async ({ ecoPage: page }) => {
  const refs = await page.evaluate(async ({ activeModelId, id }) => {
    const workflow = await window.eco.getWorkflowSettings();
    await window.eco.saveWorkflowSettings({ ...workflow, defaultAuxiliaryModel: {
      providerId: id, modelId: "formal-model", candidateModelId: activeModelId,
    } });
    return window.eco.listCandidateReferences(activeModelId);
  }, { activeModelId: blocked, id: providerId });
  expect(refs).toContain("辅助模型");
  await expect(page.evaluate((id) => window.eco.deleteCandidateModel(id), blocked)).rejects.toThrow(/辅助模型/);
});

test("the modern project roster remains independently editable for each project", async ({ ecoPage: page }) => {
  const rootA = path.join(workspace, "A"), rootB = path.join(workspace, "B");
  await Promise.all([mkdir(rootA), mkdir(rootB)]);
  const result = await page.evaluate(async ({ rootA, rootB, activeModelId, id }) => {
    const req = { workspacePath: rootA, coreKind: "codex" as const,
      mainModel: { providerId: id, modelId: "formal-model", candidateModelId: activeModelId } };
    const before = await window.eco.getProjectSubagentSettings(req);
    const explorer = before.definitions.find(def => def.agentKey === "explorer" && def.source === "codex-native");
    if (!explorer) throw new Error("Missing genuine native role");
    const saved = await window.eco.saveProjectSubagentSettings({ ...req, expectedRevision: before.revision,
      roles: before.roles.map(role => role.roleId === explorer.roleId ? { ...role, enabled: false } : role) });
    const [a, b] = await Promise.all([window.eco.getProjectSubagentSettings(req),
      window.eco.getProjectSubagentSettings({ ...req, workspacePath: rootB })]);
    return { a: a.roles.find(role => role.roleId === explorer.roleId)?.enabled,
      b: b.roles.find(role => role.roleId === explorer.roleId)?.enabled, revision: saved.revision };
  }, { rootA, rootB, activeModelId: blocked, id: providerId });
  expect(result).toEqual({ a: false, b: true, revision: 1 });
});
