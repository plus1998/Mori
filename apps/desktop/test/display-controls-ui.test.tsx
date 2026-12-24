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
