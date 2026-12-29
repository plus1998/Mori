import { expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";

/** Exercise the actual inner scroll viewport using a wheel, then ensure its last item can be reached. */
export async function assertSidebarHeaderPinned(page: Page, lastRow: Locator, root: string, screenshot: string) {
  const sidebar = page.locator(".mori-codex-sidebar");
  const body = sidebar.locator(".mori-sidebar-body");
  await expect(lastRow).toBeAttached();
  await expect(body).toBeVisible();
  await body.evaluate(el => { el.scrollTop = 0; });
  const measure = () => sidebar.evaluate(el => {
    const rect = (name: string) => {
      const box = el.querySelector(name)!.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const viewport = el.querySelector<HTMLElement>(".mori-sidebar-body")!;
    const ancestors = [];
    for (let node: HTMLElement | null = el; node && node.id !== "workspace-cards-panel"; node = node.parentElement) {
      ancestors.push({scrollTop: node.scrollTop, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight});
    }
    return {
      header: rect(".mori-sidebar-header"),
      avatar: rect(".mori-sidebar-hero-avatar"),
      name: rect(".mori-sidebar-hero-name"),
      tabs: rect(".mori-sidebar-tabs"),
      viewport: rect(".mori-sidebar-body"),
      scrollTop: viewport.scrollTop, scrollHeight: viewport.scrollHeight, clientHeight: viewport.clientHeight,
      ancestors, mainScroll: document.querySelector(".mori-messages")!.scrollTop,
    };
  });
  // Wait for the shared card's entrance/resize transition to settle using actual geometry.
  await expect.poll(async () => {
    const geom = await measure();
    return geom.clientHeight > 80 && geom.scrollHeight > geom.clientHeight + 40;
  }).toBe(true);
  const before = await measure();
  await body.hover();
  await page.mouse.wheel(0, 480);
  await expect.poll(async () => (await measure()).scrollTop).toBeGreaterThan(0);
  const scrolled = await measure();
  await lastRow.scrollIntoViewIfNeeded();
  await expect(lastRow).toBeInViewport();
  const after = await measure();
  const last = (await lastRow.boundingBox())!;
  for (const geom of [scrolled, after]) {
    for (const key of ["header","avatar","name","tabs","viewport"] as const) {
      for (const field of ["x","y","width","height"] as const) {
        expect(Math.abs(geom[key][field] - before[key][field])).toBeLessThanOrEqual(1);
      }
    }
    expect(geom.ancestors.every(node => node.scrollTop === 0)).toBe(true);
    expect(geom.mainScroll).toBe(before.mainScroll);
    expect(geom.viewport.y).toBeGreaterThanOrEqual(geom.header.y + geom.header.height);
  }
  expect(last.y).toBeGreaterThanOrEqual(after.viewport.y - 1);
  expect(last.y + last.height).toBeLessThanOrEqual(after.viewport.y + after.viewport.height + 1);
  expect(after.scrollTop).toBeGreaterThan(0);
  await expect(sidebar.locator(".mori-sidebar-hero-avatar")).toBeInViewport();
  await expect(sidebar.getByRole("tablist")).toBeInViewport();
  await page.screenshot({path: path.join(root, screenshot)});
  return {before, scrolled, after, last};
}
