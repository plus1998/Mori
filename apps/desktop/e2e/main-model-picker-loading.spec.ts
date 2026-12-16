import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

function fixtureUrl(query = ""): string {
  const rendererUrl = process.env.ECO_MAIN_MODEL_PICKER_TEST_URL ??
    JSON.parse(readFileSync(new URL("../.e2e-env.json", import.meta.url), "utf8")).rendererUrl;
  return new URL(`/e2e/fixtures/main-model-picker.html${query}`, rendererUrl).href;
}

test("overflowing Login accounts can be scrolled by mouse and keyboard without selecting an account", async ({ page }) => {
  await page.goto(fixtureUrl("?manyLoginAccounts"));
  await page.locator(".composer-model-trigger").click();
  const accounts = page.getByRole("group", { name: "Accounts", exact: true });
  await expect(accounts.getByRole("button")).toHaveCount(6);
  await expect(accounts).toHaveCSS("scrollbar-width", "auto");
  expect(await accounts.evaluate((list) => list.scrollWidth)).toBeGreaterThan(
    await accounts.evaluate((list) => list.clientWidth),
  );

  const scrollLeft = () => accounts.evaluate((list) => list.scrollLeft);
  await accounts.hover();
  await page.mouse.wheel(0, 360);
  await expect.poll(scrollLeft).toBeGreaterThan(0);

  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(accounts).toBeFocused();
  const beforeKey = await scrollLeft();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(scrollLeft).toBeLessThan(beforeKey);
  await expect(accounts.getByRole("button", { pressed: true })).toHaveAccessibleName(/^Local Login account/);
});

test("Login Fast remains selected across panel reopen and thinking-effort changes", async ({ page }) => {
  await page.goto(fixtureUrl());
  const trigger = page.locator(".composer-model-trigger");
  await trigger.click();
  const fast = page.getByRole("button", { name: /^Speed: / });
  await expect(fast).toBeEnabled();
  await fast.click();
  const fastBadge = page.locator(".composer-model-fast-badge");
  await expect(fastBadge).toBeVisible();
  await expect(fastBadge).toHaveText("");
  await expect(fastBadge.locator("svg")).toBeVisible();
  await expect(fastBadge).toHaveAttribute("aria-label", "Fast");
  await expect(fastBadge).toHaveCSS("animation-name", "none");
  await expect(fastBadge.locator("svg")).toHaveCSS("animation-name", "none");
  const effort = page.getByRole("slider");
  await effort.focus();
  await effort.press("End");
  await expect(fast).toHaveAttribute("aria-pressed", "true");
  await trigger.click();
  await trigger.click();
  await expect(fast).toHaveAttribute("aria-pressed", "true");
  await fast.click();
  await expect(page.locator(".composer-model-fast-badge")).toHaveCount(0);
});

for (const query of ["?readOnly", "?noFast"]) {
  test(`Login Fast is disabled for ${query}`, async ({ page }) => {
    await page.goto(fixtureUrl(query));
    await page.locator(".composer-model-trigger").click();
    await expect(page.getByRole("button", { name: /^Speed: / })).toBeDisabled();
    await expect(page.locator(".composer-model-fast-badge")).toHaveCount(0);
  });
}

test("Login Fast is hidden for OAuth and custom providers and is cleared when switching providers", async ({ page }) => {
  await page.goto(fixtureUrl("?custom"));
  await page.locator(".composer-model-trigger").click();
  const fast = page.getByRole("button", { name: /^Speed: / });
  await fast.click();
  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).click();
  await expect(fast).toHaveCount(0);
  await page.getByRole("button", { name: "Custom provider", exact: true }).click();
  await expect(fast).toHaveCount(0);
  await page.getByRole("button", { name: "Custom local model", exact: true }).click();
  await expect(page.locator(".composer-model-fast-badge")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as {
    pickerLastSelection(): { providerId: string; serviceTier?: string };
  }).pickerLastSelection())).toMatchObject({ providerId: "custom-provider" });
  expect(await page.evaluate(() => (window as unknown as {
    pickerLastSelection(): { serviceTier?: string };
  }).pickerLastSelection().serviceTier)).toBeUndefined();
});

test("read-only picker allows browsing without saving or changing model settings", async ({ page }) => {
  await page.goto(fixtureUrl("?readOnly"));
  await page.locator(".composer-model-trigger").click();
  await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeDisabled();
  await expect(page.getByRole("slider")).toBeDisabled();
  await expect(page.locator(".composer-main-model-picker-add-provider")).toHaveCount(0);
  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Local OAuth account\b/ })).toBeEnabled();
  await page.getByRole("button", { name: /^Local OAuth account\b/ }).click();
  await expect(page.getByRole("button", { name: "OAuth local model", exact: true })).toBeDisabled();
  await page.locator(".composer-main-model-picker-search input").fill("OAuth");
  expect(await page.evaluate(() => (window as unknown as { pickerSelections(): number }).pickerSelections())).toBe(0);
});

test("read-only ACP picker blocks mouse and keyboard commits", async ({ page }) => {
  await page.goto(fixtureUrl("?readOnly&acp"));
  await page.locator(".composer-acp-model-trigger").click();
  await expect(page.locator(".composer-main-model-picker-models button")).toBeDisabled();
  await expect(page.locator(".model-cascade-clear")).toBeDisabled();
  await page.locator(".composer-main-model-picker-search input").fill("GPT");
  await page.locator(".composer-main-model-picker-search input").press("Enter");
  expect(await page.evaluate(() => (window as unknown as { pickerSelections(): number }).pickerSelections())).toBe(0);
});

for (const pending of ["custom", "oauth-accounts"]) {
  test(`Login local models do not wait for pending ${pending}`, async ({ page }) => {
    await page.goto(fixtureUrl(`?pending=${pending}`));
    await page.locator(".composer-model-trigger").click();
    await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeVisible();
  });
}

test("OAuth reads models for the selected account without blocking Login models", async ({ page }) => {
  await page.goto(fixtureUrl());
  await page.locator(".composer-model-trigger").click();
  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { pickerRemoteModelReads(): number }).pickerRemoteModelReads())).toBe(0);
  await page.getByRole("button", { name: /^Local OAuth account\b/ }).click();
  await expect(page.getByRole("button", { name: "OAuth local model", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { pickerRemoteModelReads(): number }).pickerRemoteModelReads())).toBe(1);
  await page.getByRole("button", { name: "ChatGPT Login", exact: true }).click();
  await page.getByRole("button", { name: /^Local Login account/ }).click();
  await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeVisible();
});

test("an OAuth catalog failure is visible without blocking the Login catalog", async ({ page }) => {
  await page.goto(fixtureUrl("?pending=oauth-models"));
  await page.locator(".composer-model-trigger").click();
  await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).click();
  await page.getByRole("button", { name: /^Local OAuth account\b/ }).click();
  await expect(page.locator(".composer-main-model-picker-models")).toContainText("Loading");
  // Keyboard activation delivers the delayed failure without an outside pointer closing the panel.
  await page.getByRole("button", { name: "Fail OAuth catalog", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("OAuth catalog read failed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "ChatGPT Login", exact: true }).click();
  await page.getByRole("button", { name: /^Local Login account/ }).click();
  await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeVisible();
});

test("reopening retains already loaded local models while a new disk read is pending", async ({ page }) => {
  await page.goto(fixtureUrl());
  const trigger = page.locator(".composer-model-trigger");
  await trigger.click();
  await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Hold catalog reads", exact: true }).click();
  await trigger.click();
  await expect(page.getByRole("button", { name: "Login local model", exact: true })).toBeVisible();
});

test("Login refresh shows progress, preserves models on failure, and updates the open picker on retry", async ({ page }) => {
  await page.goto(fixtureUrl());
  await page.locator(".composer-model-trigger").click();
  const localModel = page.getByRole("button", { name: "Login local model", exact: true });
  const refresh = page.getByRole("button", { name: "Refresh models", exact: true });
  await expect(localModel).toBeVisible();
  await refresh.click();
  await expect(page.getByRole("button", { name: "Refreshing…", exact: true })).toBeDisabled();
  await page.evaluate(() => (window as unknown as { finishLoginRefresh(fail: boolean): void }).finishLoginRefresh(true));
  await expect(page.getByRole("alert")).toHaveText("Login refresh failed");
  await expect(localModel).toBeVisible();
  await refresh.click();
  await page.evaluate(() => (window as unknown as { finishLoginRefresh(fail: boolean): void }).finishLoginRefresh(false));
  await expect(page.getByRole("button", { name: "Login refreshed model", exact: true })).toBeVisible();
  await expect(localModel).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("OAuth refresh reloads models for the account selected in the open picker", async ({ page }) => {
  await page.goto(fixtureUrl());
  await page.locator(".composer-model-trigger").click();
  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh models", exact: true });
  await expect(refresh).toBeDisabled();
  await page.getByRole("button", { name: /^Local OAuth account\b/ }).click();
  await expect(page.getByRole("button", { name: "OAuth local model", exact: true })).toBeVisible();
  await refresh.click();
  await expect(page.getByRole("button", { name: "OAuth refreshed model", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { pickerRemoteModelReads(): number }).pickerRemoteModelReads())).toBe(2);
});

test("Cursor refresh updates the model list without closing the picker", async ({ page }) => {
  await page.goto(fixtureUrl("?acp"));
  await page.locator(".composer-acp-model-trigger").click();
  await expect(page.getByRole("button", { name: "GPT test", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Refresh models", exact: true }).click();
  await expect(page.getByRole("button", { name: "GPT refreshed", exact: true })).toBeVisible();
});

test("Login persistent icon locks the slider, preserves Fast and resets on an unsupported model", async ({ page }) => {
  await page.goto(fixtureUrl("?persistent"));
  const trigger = page.locator(".composer-model-trigger");
  await trigger.click();
  const persistent = page.getByRole("button", { name: "Persistent mode", exact: true });
  const slider = page.getByRole("slider");
  const fast = page.getByRole("button", { name: /^Speed: / });
  const selection = () => page.evaluate(() => (window as unknown as {
    pickerLastSelection(): { persistentMode?: boolean; thinkingEffort?: string; serviceTier?: string };
  }).pickerLastSelection());
  await expect(persistent).toHaveText("");
  await expect(persistent.locator("svg")).toBeVisible();
  await expect(persistent).toHaveAttribute("aria-pressed", "false");
  await expect(slider).toHaveAttribute("max", "1");
  await slider.press("End");
  await persistent.click();
  await expect(slider).toBeDisabled();
  await fast.click();
  await expect.poll(selection).toMatchObject({ persistentMode: true, thinkingEffort: "high", serviceTier: "fast" });
  await trigger.click();
  await expect(trigger.locator(".composer-model-label-effort svg")).toBeVisible();
  await trigger.click();
  await expect(persistent).toHaveAttribute("aria-pressed", "true");
  await persistent.click();
  await expect(slider).toBeEnabled();
  await expect(slider).toHaveValue("1");
  await expect(fast).toHaveAttribute("aria-pressed", "true");
  await expect.poll(selection).not.toHaveProperty("persistentMode");
  await persistent.click();
  await page.getByRole("button", { name: "Other Login model" }).click();
  await expect(persistent).toHaveCount(0);
  await expect.poll(selection).not.toHaveProperty("persistentMode");
});

test("Persistent is read-only when browsing and absent outside Login", async ({ page }) => {
  await page.goto(fixtureUrl("?persistent&readOnly"));
  await page.locator(".composer-model-trigger").click();
  const persistent = page.getByRole("button", { name: "Persistent mode", exact: true });
  await expect(persistent).toBeDisabled();
  await page.getByRole("button", { name: "ChatGPT OAuth", exact: true }).click();
  await expect(persistent).toHaveCount(0);
});

type HarnessFixture = Window & {
  pickerHarnessCalls(): { threadId: string; target: string }[];
  finishHarnessSwitch(fail: boolean): void;
  pickerRemoteModelReads(): number;
  pickerSelections(): number;
};

test("the conversation model picker keeps the current harness until handoff is accepted", async ({ page }) => {
  await page.goto(fixtureUrl("?harness&custom"));
  await page.locator(".composer-model-trigger").click();
  const search = page.getByRole("textbox", { name: "Search providers, accounts or models" });
  const harness = page.getByRole("button", { name: "Switch harness (current: Codex)" });
  await expect(search).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(harness).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const codex = page.getByRole("menuitemradio", { name: "Codex", exact: true });
  const claude = page.getByRole("menuitemradio", { name: "Claude Code", exact: true });
  await expect(codex).toBeFocused();
  await expect(codex).toHaveAttribute("aria-checked", "true");
  await expect(codex.locator("img")).toHaveAttribute("src", "./agent-icons/codex.ico");
  await expect(page.getByText("Only this conversation changes. Context is handed off when you send the next message.")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(claude).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(harness).toHaveAttribute("aria-busy", "true");
  await expect(codex).toHaveAttribute("aria-checked", "true");
  await page.evaluate(() => (window as HarnessFixture).finishHarnessSwitch(true));
  await expect(page.getByRole("alert")).toHaveText("Could not switch to Claude Code. Fixture handoff refused");
  await expect(codex).toHaveAttribute("aria-checked", "true");
  await claude.click();
  await page.evaluate(() => (window as HarnessFixture).finishHarnessSwitch(false));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".composer-model-trigger").click();
  await expect(page.getByRole("button", { name: "Switch harness (current: Claude Code)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ChatGPT Login", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Custom provider", exact: true })).toBeVisible();
  await expect(page.locator("[data-fixture-history]")).toHaveText("Previous turn stays in this conversation");
  expect(await page.evaluate(() => {
    const app = window as HarnessFixture;
    return { calls: app.pickerHarnessCalls(), remoteReads: app.pickerRemoteModelReads(), modelWrites: app.pickerSelections() };
  })).toEqual({
    calls: [
      { threadId: "fixture-thread", target: "claude" },
      { threadId: "fixture-thread", target: "claude" },
    ],
    remoteReads: 0,
    modelWrites: 0,
  });
});

test("a narrow ACP picker keeps search and unavailable harnesses accessible in Chinese", async ({ page }) => {
  await page.setViewportSize({ width: 334, height: 600 });
  await page.goto(fixtureUrl("?harness&acp&lang=zh&theme=dark"));
  await page.locator(".composer-acp-model-trigger").click();
  const search = page.locator(".composer-main-model-picker-search input");
  await search.fill("gpt");
  const chooser = page.getByRole("button", { name: "切换 Harness（当前：Grok）" });
  await expect(chooser.locator("img")).toHaveAttribute("src", "./agent-icons/grok.ico");
  await chooser.click();
  const pi = page.getByRole("menuitemradio", { name: /π/ });
  await expect(pi).toHaveAttribute("aria-disabled", "true");
  await pi.press("Enter");
  expect(await page.evaluate(() => (window as HarnessFixture).pickerHarnessCalls())).toHaveLength(0);
  const agy = page.getByRole("menuitemradio", { name: /Antigravity/ });
  await expect(agy).toHaveText(/加载该账号的模型目录/);
  const rects = await page.locator(".composer-main-model-picker").evaluate((panel) => {
    const childRect = (selector: string) => panel.querySelector(selector)!.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    const searchBounds = childRect(".composer-main-model-picker-search");
    const menuBounds = childRect(".composer-harness-menu");
    return [searchBounds.width, searchBounds.left >= bounds.left && searchBounds.right <= bounds.right,
      menuBounds.left >= bounds.left && menuBounds.right <= bounds.right];
  });
  expect(rects[0]).toBeGreaterThan(180);
  expect(rects.slice(1)).toEqual([true, true]);
  await page.keyboard.press("Escape");
  await expect(chooser).toBeFocused();
  await expect(search).toHaveValue("gpt");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a blocked conversation cannot switch and an unstarted draft changes only its own harness", async ({ page }) => {
  await page.goto(fixtureUrl("?harness&harnessBlocked"));
  await page.locator(".composer-model-trigger").click();
  await page.getByRole("button", { name: "Switch harness (current: Codex)" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Claude Code" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitemradio", { name: "Claude Code" }).press("Enter");
  expect(await page.evaluate(() => (window as HarnessFixture).pickerHarnessCalls())).toHaveLength(0);
  await page.goto(fixtureUrl("?harness&harnessDraft&custom"));
  await page.locator(".composer-model-trigger").click();
  await page.getByRole("button", { name: "Switch harness (current: Codex)" }).click();
  await expect(page.getByText("Only this new conversation changes. The global default stays the same.")).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Claude Code" }).click();
  await page.locator(".composer-model-trigger").click();
  await expect(page.getByRole("button", { name: "Switch harness (current: Claude Code)" })).toBeVisible();
  expect(await page.evaluate(() => (window as HarnessFixture).pickerHarnessCalls())).toHaveLength(0);
});

test("a prepared local Antigravity model can be selected without querying a remote catalog", async ({ page }) => {
  await page.goto(fixtureUrl("?harness&harnessAgyLocalCache"));
  await page.locator(".composer-model-trigger").click();
  await page.getByRole("button", { name: "Switch harness (current: Codex)" }).click();
  const agy = page.getByRole("menuitemradio", { name: "Antigravity" });
  await expect(agy).toBeEnabled();
  await agy.click();
  await page.evaluate(() => (window as HarnessFixture).finishHarnessSwitch(false));
  await page.locator(".composer-acp-model-trigger").click();
  await expect(page.getByRole("button", { name: "Switch harness (current: Antigravity)" })).toBeVisible();
  expect(await page.evaluate(() => {
    const app = window as HarnessFixture;
    return { requests: app.pickerHarnessCalls(), network: app.pickerRemoteModelReads() };
  })).toEqual({ requests: [{ threadId: "fixture-thread", target: "antigravity" }], network: 0 });
});
