import fs from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

/** Exercise the normal chat's actual Add connection action. Only the two
 * synthetic providers and one GET-only loopback catalog are used. */
export async function runQuickConnectionScenario(page: Page, root: string) {
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const pathname = new URL(request.url).pathname;
      requests.push(request.method + " " + pathname);
      if (request.method !== "GET" || pathname !== "/v1/models") {
        return new Response("unexpected fixture request", { status: 404 });
      }
      return Response.json({ object: "list", data: [{ id: "quick-connection-new-model", object: "model", owned_by: "fixture" }] });
    },
  });
  try {
    const address = `http://127.0.0.1:${server.port}`;
    await page.evaluate(async baseUrl => {
      const eco = window.eco!;
      await eco.saveProvider({
        id: "quick-connection-existing-provider", name: "已有隔离服务商", baseUrl,
        version: "v1", apiCompat: "openai_responses", defaultModel: "", enabled: true,
      });
      await eco.saveCandidateModel({
        id: "quick-connection-existing-candidate", providerId: "quick-connection-existing-provider",
        modelId: "quick-connection-existing-model", displayName: "已有隔离模型", endpointId: "default",
      });
    }, address);
    await page.getByRole("button", { name: "新对话", exact: true }).first().click();
    const composer = page.locator(".composer-model-trigger").filter({ visible: true }).first();
    await expect(composer).toBeVisible();
    await composer.click();
    const picker = page.locator(".composer-main-model-picker[role=dialog]").filter({ visible: true });
    await expect(picker).toBeVisible();
    await picker.getByText("已有隔离服务商", { exact: true }).first().click();
    await picker.getByRole("button", { name: "已有隔离模型", exact: true }).click();
    await expect(composer).toHaveAttribute("aria-label", /quick-connection-existing-model/);
    const before = await page.evaluate(async () => {
      const eco = window.eco!;
      const [threads, workflow, models] = await Promise.all([eco.listThreads(), eco.getWorkflowSettings(), eco.getModelSettings()]);
      return {
        threads: threads.map(({ id, coreKind, runtimeConfig, status }) => ({ id, coreKind, runtimeConfig, status })).sort((a,b)=>a.id.localeCompare(b.id)),
        workflow, providers: models.providers.map(p=>p.id).sort(),
      };
    });
    const selectedLabel = await composer.innerText();
    const selectedAria = await composer.getAttribute("aria-label");
    const open = async () => {
      if (!await picker.isVisible()) await composer.click();
      await expect(picker.getByRole("button", { name: "添加账号或服务商", exact: true })).toBeVisible();
      await picker.getByRole("button", { name: "添加账号或服务商", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "你希望先使用哪种方式接入？", exact: true });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    let dialog = await open();
    await expect(dialog.getByRole("button", { name: /已有账号订阅/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /通过 API 接入|通过API接入/ })).toBeVisible();
    await page.screenshot({ path: path.join(root, "quick-connection-entry.png") });
    await dialog.getByRole("button", { name: /返回|上一步/, exact: false }).first().click();
    await expect(dialog).toBeHidden();
    expect(await composer.innerText()).toBe(selectedLabel);
    expect(await composer.getAttribute("aria-label")).toBe(selectedAria);
    expect(await page.evaluate(async () => (await window.eco!.getModelSettings()).providers.map(p=>p.id).sort())).toEqual(before.providers);

    dialog = await open();
    await dialog.getByRole("button", { name: /通过 API 接入|通过API接入/ }).click();
    await dialog.getByRole("button", { name: /中转站/ }).click();
    await dialog.getByRole("textbox", { name: "服务商名称", exact: true }).fill("快速连接隔离服务商");
    await dialog.getByRole("textbox", { name: "API 地址", exact: true }).fill(address + "/v1");
    await page.screenshot({ path: path.join(root, "quick-connection-api.png") });
    await dialog.getByRole("button", { name: "保存并获取模型", exact: true }).click();
    await expect(dialog.getByRole("combobox", { name: "选择模型", exact: true })).toBeVisible({ timeout: 15000 });
    const provisional = await page.evaluate(async () =>
      (await window.eco!.getModelSettings()).providers.filter(p=>p.name==="快速连接隔离服务商").map(p=>p.id));
    expect(provisional).toHaveLength(1);
    // Back out after the provider was actually saved, before saving a model.
    // Re-enter the same shared wizard and resume the exact provider, not a
    // second same-name provider. Each Back uses the real visible control.
    for (let count=0; count<5 && await dialog.isVisible(); count++) {
      await dialog.getByRole("button", { name: /返回|上一步/ }).first().click();
    }
    await expect(dialog).toBeHidden();
    expect(await composer.getAttribute("aria-label")).toBe(selectedAria);
    dialog = await open();
    await dialog.getByRole("button", { name: /通过 API 接入|通过API接入/ }).click();
    await dialog.getByRole("button", { name: /中转站/ }).click();
    await expect(dialog.getByText("快速连接隔离服务商", { exact: true })).toBeVisible({timeout:15000});
    const resumed = await page.evaluate(async () =>
      (await window.eco!.getModelSettings()).providers.filter(p=>p.name==="快速连接隔离服务商").map(p=>p.id));
    expect(resumed).toEqual(provisional);
    const choose = dialog.getByRole("combobox", { name: "选择模型", exact: true });
    if (!await choose.isVisible()) await dialog.getByRole("button", { name: "重新获取模型", exact: true }).click();
    await expect(choose).toBeVisible({ timeout: 15000 });
    await choose.click();
    await page.getByRole("option", { name: "quick-connection-new-model", exact: true }).click();
    await dialog.getByRole("button", { name: "保存并返回", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 15000 });
    expect(await composer.innerText()).toBe(selectedLabel);
    expect(await composer.getAttribute("aria-label")).toBe(selectedAria);
    const after = await page.evaluate(async () => {
      const eco = window.eco!;
      const [threads, workflow, models, catalog] = await Promise.all([eco.listThreads(), eco.getWorkflowSettings(), eco.getModelSettings(), eco.listGitCommitModelOptions({ includePricing: false })]);
      const added = models.providers.filter(p=>p.name==="快速连接隔离服务商");
      return {
        threads: threads.map(({ id, coreKind, runtimeConfig, status }) => ({ id, coreKind, runtimeConfig, status })).sort((a,b)=>a.id.localeCompare(b.id)),
        workflow, providers: models.providers.map(p=>p.id).sort(), added,
        candidates: catalog.options.filter(c=>c.providerId===added[0]?.id && c.modelId==="quick-connection-new-model").length,
      };
    });
    expect(after.providers.length).toBe(before.providers.length + 1);
    expect(after.added).toHaveLength(1);
    expect(after.added[0]?.id).toBe(provisional[0]);
    expect(after.candidates).toBe(1);
    expect(after.threads).toEqual(before.threads);
    expect(after.workflow).toEqual(before.workflow);
    expect(requests.length).toBeGreaterThanOrEqual(1);
    expect(requests.length).toBeLessThanOrEqual(2);
    expect(requests.every(request=>request==="GET /v1/models")).toBe(true);
    await page.screenshot({ path: path.join(root, "quick-connection-complete.png") });
    await fs.writeFile(path.join(root, "quick-connection-reconciliation.json"), JSON.stringify({
      closedWithoutWriting: true, originalModelUnchanged: true, threadRoutesUnchanged: true,
      workflowUnchanged: true, oneNewProvider: true, oneNewCandidate: true, sameProviderAfterReentry: true, requests,
    }, null, 2));
    process.stdout.write("PASS daily quick connection: same shared flow, original selected model and all conversation routes unchanged\n");
  } finally {
    server.stop(true);
  }
}
