import { expect, test } from "bun:test";
import { createElement } from "react";
import { DisplayControlsView } from "../src/renderer/DisplayControlsSection";
import { renderLocalized } from "./i18n-test";

function visibleText(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("display controls render graphical toggle tiles and mini monitor cards without verbose prose", () => {
  const markup = renderLocalized(
    createElement(DisplayControlsView, {
      state: {
        preventAutoLock: true,
        dimmed: false,
        brightnessAvailable: true,
        pendingRestores: 0,
        displays: [
          {
            id: 1,
            key: "d1",
            name: "内建视网膜显示器",
            internal: true,
            method: "backlight",
            status: "ready",
          },
          { id: 2, key: "d2", name: "Mi Monitor(1)", internal: false, method: "software", status: "ready" },
          {
            id: 3,
            key: "d3",
            name: "Mi Monitor(2)",
            internal: false,
            method: "software",
            status: "unsupported",
          },
        ],
      },
      recovery: "⇧⌘L",
      busy: false,
      error: "",
      onChange: () => undefined,
    }),
    "zh-CN",
  );
  const text = visibleText(markup);

  expect(markup).toContain('class="running-display-tiles"');
  expect(markup).toContain('role="switch"');
  expect(markup).toContain('class="running-display-tile is-active"');
  expect(markup).toContain('<kbd class="running-display-kbd">⇧⌘L</kbd>');
  expect(markup).toContain('class="running-display-monitors-grid"');
  expect(markup).toContain('class="running-display-monitor-card is-ready is-internal"');
  expect(markup).toContain('class="running-display-monitor-card is-ready is-external"');
  expect(markup).toContain('class="running-display-monitor-card is-unsupported is-external"');
  expect(markup).toContain('data-method="backlight"');
  expect(markup).toContain('data-method="software"');
  expect(text).toContain("内建视网膜显示器");
  expect(text).toContain("Mi Monitor(1)");
  expect(text).toContain("Mi Monitor(2)");

  // Verbose instruction paragraphs and text-only status columns are removed from visible copy.
  expect(text).not.toContain("说明与显示器详情");
  expect(text).not.toContain("保持桌面可操作");
  expect(text).not.toContain("同时调暗可控屏幕");
  expect(text).not.toContain("已检测到");
  expect(text).not.toContain("软件调暗不改变真实背光");
  expect(text).not.toContain("背光 · 可用");
  expect(text).not.toContain("软件调暗 · 可用");
});

test("dimmed state darkens ready monitor cards visually", () => {
  const markup = renderLocalized(
    createElement(DisplayControlsView, {
      state: {
        preventAutoLock: false,
        dimmed: true,
        brightnessAvailable: true,
        pendingRestores: 0,
        displays: [
          { id: 1, key: "d1", name: "Built-in", internal: true, method: "backlight", status: "dimmed" },
          { id: 2, key: "d2", name: "External", internal: false, method: "software", status: "ready" },
        ],
      },
      recovery: "⇧⌘L",
      busy: false,
      error: "",
      onChange: () => undefined,
    }),
    "en-US",
  );
  expect(markup).toContain('class="running-display-tile is-dim-tile is-active"');
  expect(markup).toContain('class="running-display-monitor-card is-dimmed is-internal"');
  expect(markup).toContain('class="running-display-monitor-card is-dimmed is-external"');
});

function powerState(displays: any[], powerControlAvailable?: boolean) {
  return {
    preventAutoLock: false,
    dimmed: false,
    brightnessAvailable: true,
    ...(powerControlAvailable === undefined ? {} : { powerControlAvailable }),
    pendingRestores: 0,
    displays,
  };
}
const twoReady = [
  { id: 1, key: "d1", name: "Built-in", internal: true, method: "backlight", status: "ready" },
  { id: 2, key: "d2", name: "External", internal: false, method: "software", status: "ready" },
];

test("power buttons render enabled for two online displays when power control available", () => {
  const markup = renderLocalized(createElement(DisplayControlsView, { state: powerState(twoReady, true), recovery: "⇧⌘L", busy: false, error: "", onChange: () => undefined }), "en-US");
  expect(markup.match(/running-display-power-btn/g)?.length).toBe(2);
  expect(markup).not.toContain('class="running-display-power-btn" disabled');
  expect(markup).not.toContain('class="running-display-power-btn" disabled=');
});

test("last online display power button disabled with keep-one hint; disabled display can be re-enabled", () => {
  const displays = [twoReady[0], { ...twoReady[1], status: "disabled" }];
  const markup = renderLocalized(createElement(DisplayControlsView, { state: powerState(displays, true), recovery: "⇧⌘L", busy: false, error: "", onChange: () => undefined }), "zh-CN");
  expect(markup).toContain('class="running-display-monitor-card is-disabled is-external"');
  expect(markup).toContain('title="至少需保留 1 块开启的显示器"');
  expect(markup).toContain('class="running-display-power-btn is-off"');
  // is-off button not disabled: its tag should not contain disabled
  const offBtn = markup.match(/<button[^>]*running-display-power-btn is-off[^>]*>/);
  expect(offBtn?.[0]).not.toContain("disabled");
  const zh = renderLocalized(createElement(DisplayControlsView, { state: powerState([twoReady[0]], true), recovery: "⇧⌘L", busy: false, error: "", onChange: () => undefined }), "en-US");
  expect(zh).toContain('title="At least one display must stay on"');
});

test("no power buttons when powerControlAvailable false or omitted", () => {
  for (const v of [false, undefined]) {
    const markup = renderLocalized(createElement(DisplayControlsView, { state: powerState(twoReady, v), recovery: "⇧⌘L", busy: false, error: "", onChange: () => undefined }), "en-US");
    expect(markup).not.toContain("running-display-power-btn");
  }
});

test("empty recovery shortcut does not show stale macOS shortcut in tooltips and pendingRestores keeps dim toggle enabled", () => {
  const markup = renderLocalized(
    createElement(DisplayControlsView, {
      state: {
        preventAutoLock: false,
        dimmed: false,
        brightnessAvailable: false,
        pendingRestores: 1,
        displays: [
          { id: 1, key: "d1", name: "External", internal: false, method: "software", status: "restorePending" },
        ],
      },
      recovery: "",
      busy: false,
      error: "",
      onChange: () => undefined,
    }),
    "zh-CN",
  );
  expect(markup).not.toContain("⌘⇧L");
  const dimTile = markup.match(/<button[^>]*is-dim-tile[^>]*>/);
  expect(dimTile?.[0]).not.toContain("disabled");
});
