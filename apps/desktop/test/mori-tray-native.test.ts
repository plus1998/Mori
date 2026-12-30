import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { decodePngToRgba } from "../scripts/png-rgba.mjs";
import { EventEmitter } from "node:events";
import {
  MORI_TRAY_COMPACT_HEIGHT,
  MORI_TRAY_EXPANDED_HEIGHT,
  MORI_TRAY_WIDTH,
  assertMoriTrayExpandedArg,
  computeTrayPanelBounds,
  computeTrayPanelFallbackBounds,
  interpolateTrayHeight,
  MoriTrayController,
  moriTrayIconVariant,
  moriTrayUnreadCount,
  shouldShowMoriTray,
  type MoriTrayDisplay,
  type MoriTrayRect,
} from "../src/main/mori-tray";
import {
  MORI_TRAY_BADGE_RGB,
  formatMoriTrayBadgeLabel,
  renderMoriTrayIconRgba,
} from "../src/main/mori-tray-icon";
import type { MoriTrayState } from "../src/shared/mori-tray";

const display: MoriTrayDisplay = { workArea: { x: 0, y: 25, width: 1440, height: 875 } };

function makeState(overrides: Partial<MoriTrayState> = {}): MoriTrayState {
  return {
    enabled: true,
    assistants: [{ id: "personal" } as MoriTrayState["assistants"][number]],
    unreadThreadIds: [],
    unreadAssistantIds: [],
    ...overrides,
  };
}

class FakeWindow extends EventEmitter {
  bounds: MoriTrayRect = { x: 0, y: 0, width: MORI_TRAY_WIDTH, height: MORI_TRAY_COMPACT_HEIGHT };
  boundsHistory: MoriTrayRect[] = [];
  visible = false;
  destroyed = false;
  focused = false;
  focusCalls = 0;
  hideCalls = 0;
  title = "";
  setTitle(title: string) { this.title = title; }
  throwOnSetBounds = false;
  workspaceVisibilityCalls: Array<{ value: boolean; options?: { visibleOnFullScreen?: boolean; skipTransformProcessType?: boolean } }> = [];
  setVisibleOnAllWorkspaces(value: boolean, options?: { visibleOnFullScreen?: boolean; skipTransformProcessType?: boolean }) {
    this.workspaceVisibilityCalls.push({ value, ...(options ? { options } : {}) });
  }
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === "focus") this.focused = true;
    if (event === "blur") this.focused = false;
    return super.emit(event, ...args);
  }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  isFocused() { return this.focused; }
  show() { this.visible = true; this.emit("show"); }
  hide() { this.visible = false; this.hideCalls++; this.emit("hide"); }
  focus() { this.focusCalls++; }
  destroy() { this.destroyed = true; this.visible = false; this.emit("closed"); }
  setBounds(bounds: MoriTrayRect) {
    if (this.throwOnSetBounds) throw new Error("setBounds failed");
    this.bounds = bounds; this.boundsHistory.push({ ...bounds });
  }
  getBounds() { return this.bounds; }
}

class FakeTray extends EventEmitter {
  images: unknown[] = [];
  popups: unknown[] = [];
  destroyed = false;
  constructor(public bounds: MoriTrayRect) { super(); }
  isDestroyed() { return this.destroyed; }
  setImage(image: unknown) { this.images.push(image); }
  tooltip = "";
  setToolTip(tooltip: string) { this.tooltip = tooltip; }
  getBounds() { return this.bounds; }
  popUpContextMenu(menu: unknown) { this.popups.push(menu); }
  destroy() { this.destroyed = true; }
}

function setup(overrides: Partial<ConstructorParameters<typeof MoriTrayController>[0]> = {}) {
  const trays: FakeTray[] = [];
  const windows: FakeWindow[] = [];
  const controller = new MoriTrayController({
    platform: "darwin",
    loadIcon: (variant) => `icon:${variant}`,
    createTray: (icon) => {
      const tray = new FakeTray({ x: 1200, y: 0, width: 22, height: 22 });
      tray.images.push(icon);
      trays.push(tray);
      return tray;
    },
    buildContextMenu: (handlers) => ({ handlers }),
    createWindow: async () => {
      const win = new FakeWindow();
      windows.push(win);
      return win;
    },
    getDisplayForPoint: () => display,
    getCursorPoint: () => ({ x: 720, y: 400 }),
    showMain: async () => {},
    quit: () => {},
    reportError: (error) => { throw error; },
    blurHideDelayMs: 20,
    animationDurationMs: 40,
    animationFrameMs: 10,
    ...overrides,
  });
  return { controller, trays, windows };
}

describe("tray template icons", () => {
  const packaging = path.resolve(import.meta.dir, "../packaging");
  test("all four variants exist, are monochrome black, and unread adds a top-right numeric badge", () => {
    const load = (name: string) => decodePngToRgba(fs.readFileSync(path.join(packaging, name)));
    const idle = load("mori-tray@2x.png");
    const unread = load("mori-tray-unread@2x.png");
    expect([idle.width, idle.height]).toEqual([44, 44]);
    expect([unread.width, unread.height]).toEqual([44, 44]);
    expect([load("mori-tray.png").width, load("mori-tray-unread.png").width]).toEqual([22, 22]);
    for (const img of [idle, unread]) {
      for (let i = 0; i < img.data.length; i += 4) {
        if (img.data[i + 3]! > 10) expect([img.data[i], img.data[i + 1], img.data[i + 2]]).toEqual([0, 0, 0]);
      }
    }
    const alphaAt = (img: typeof idle, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]!;
    // Top-right badge ring area is empty on idle and filled on unread (cutout numeral sits in the center)
    expect(alphaAt(idle, 39, 10)).toBe(0);
    expect(alphaAt(unread, 39, 10)).toBe(255);
    // Solid left sprout leaf is present on both idle and unread
    expect(alphaAt(idle, 16, 12)).toBe(255);
    expect(alphaAt(unread, 16, 12)).toBe(255);
    // Fine Bud body outline is present along the lower-left quadrant
    let bodyPixels = 0;
    for (let y = 26; y < 42; y++) {
      for (let x = 6; x < 24; x++) {
        if (alphaAt(idle, x, y) > 128) bodyPixels++;
      }
    }
    expect(bodyPixels).toBeGreaterThan(20);
  });

  test("dynamic unread icon renders mint-teal badge and white numeral for dark/light appearances", () => {
    expect(formatMoriTrayBadgeLabel(0)).toBe("");
    expect(formatMoriTrayBadgeLabel(1)).toBe("1");
    expect(formatMoriTrayBadgeLabel(9)).toBe("9");
    expect(formatMoriTrayBadgeLabel(10)).toBe("9+");

    const darkOne = renderMoriTrayIconRgba({ size: 44, unreadCount: 1, appearance: "dark" });
    const lightNinePlus = renderMoriTrayIconRgba({ size: 44, unreadCount: 12, appearance: "light" });
    const pixelAt = (img: typeof darkOne, x: number, y: number) => {
      const o = (y * img.width + x) * 4;
      return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!, img.data[o + 3]!] as const;
    };
    // Mint-teal (#26CFA0) bubble fill near the right edge of the badge
    const [mr, mg, mb, ma] = pixelAt(darkOne, 39, 10);
    expect([mr, mg, mb, ma]).toEqual([...MORI_TRAY_BADGE_RGB, 255]);
    // White numeral stroke in the center of the "1" badge
    const [wr, wg, wb, wa] = pixelAt(darkOne, 34, 10);
    expect([wr, wg, wb, wa]).toEqual([255, 255, 255, 255]);
    // Wide 9+ pill badge is also mint-teal in light mode
    const [lr, lg, lb, la] = pixelAt(lightNinePlus, 40, 10);
    expect([lr, lg, lb, la]).toEqual([...MORI_TRAY_BADGE_RGB, 255]);
  });
});

describe("computeTrayPanelBounds", () => {
  test("opens compact, centred under the icon below the menu bar", () => {
    expect(computeTrayPanelBounds({ trayBounds: { x: 1200, y: 0, width: 22, height: 22 }, display }))
      .toEqual({ x: 1041, y: 28, width: 340, height: 126 });
  });
  test("expanded keeps the same top and x, growing downward", () => {
    expect(computeTrayPanelBounds({ trayBounds: { x: 1200, y: 0, width: 22, height: 22 }, display, height: MORI_TRAY_EXPANDED_HEIGHT }))
      .toEqual({ x: 1041, y: 28, width: 340, height: 640 });
  });
  test("clamps at the right edge", () => {
    expect(computeTrayPanelBounds({ trayBounds: { x: 1420, y: 0, width: 22, height: 22 }, display }).x).toBe(1100);
  });
  test("handles negative-origin displays", () => {
    const left: MoriTrayDisplay = { workArea: { x: -1440, y: 25, width: 1440, height: 875 } };
    expect(computeTrayPanelBounds({ trayBounds: { x: -1440, y: 0, width: 22, height: 22 }, display: left }))
      .toEqual({ x: -1440, y: 28, width: 340, height: 126 });
    expect(computeTrayPanelBounds({ trayBounds: { x: -1440, y: 0, width: 22, height: 22 }, display: left, height: MORI_TRAY_EXPANDED_HEIGHT }))
      .toEqual({ x: -1440, y: 28, width: 340, height: 640 });
  });
  test("shrinks when the work area is smaller than the panel", () => {
    const small: MoriTrayDisplay = { workArea: { x: 0, y: 25, width: 300, height: 400 } };
    expect(computeTrayPanelBounds({ trayBounds: { x: 10, y: 0, width: 22, height: 22 }, display: small }))
      .toEqual({ x: 0, y: 28, width: 300, height: 126 });
    expect(computeTrayPanelBounds({ trayBounds: { x: 10, y: 0, width: 22, height: 22 }, display: small, height: MORI_TRAY_EXPANDED_HEIGHT }))
      .toEqual({ x: 0, y: 25, width: 300, height: 400 });
  });
  test("fractional tray bounds are rounded to integer panel bounds", () => {
    const bounds = computeTrayPanelBounds({ trayBounds: { x: 1200.5, y: 0.4, width: 22.5, height: 22.4 }, display });
    expect(bounds).toEqual({ x: 1042, y: 29, width: 340, height: 126 });
    expect(Number.isInteger(bounds.x) && Number.isInteger(bounds.y)).toBe(true);
  });
  test("fallback is top-centre, compact by default and expanded on request", () => {
    expect(computeTrayPanelFallbackBounds(display)).toEqual({ x: 550, y: 25, width: 340, height: 126 });
    expect(computeTrayPanelFallbackBounds(display, MORI_TRAY_EXPANDED_HEIGHT)).toEqual({ x: 550, y: 25, width: 340, height: 640 });
  });
});

describe("tray height animation helpers", () => {
  test("interpolateTrayHeight eases and clamps progress", () => {
    expect(interpolateTrayHeight(126, 640, 0)).toBe(126);
    expect(interpolateTrayHeight(126, 640, 1)).toBe(640);
    expect(interpolateTrayHeight(126, 640, -1)).toBe(126);
    expect(interpolateTrayHeight(126, 640, 2)).toBe(640);
    expect(interpolateTrayHeight(640, 126, 0.5)).toBeLessThan(640);
    expect(interpolateTrayHeight(640, 126, 0.5)).toBeGreaterThan(126);
  });
  test("assertMoriTrayExpandedArg accepts only booleans", () => {
    expect(assertMoriTrayExpandedArg(true)).toBe(true);
    expect(assertMoriTrayExpandedArg(false)).toBe(false);
    expect(() => assertMoriTrayExpandedArg("true")).toThrow();
    expect(() => assertMoriTrayExpandedArg(1)).toThrow();
    expect(() => assertMoriTrayExpandedArg(undefined)).toThrow();
  });
});

describe("shouldShowMoriTray / icon variant", () => {
  test("only darwin with enabled assistants", () => {
    expect(shouldShowMoriTray({ platform: "darwin", state: makeState() })).toBe(true);
    expect(shouldShowMoriTray({ platform: "win32", state: makeState() })).toBe(false);
    expect(shouldShowMoriTray({ platform: "darwin", state: makeState({ enabled: false }) })).toBe(false);
    expect(shouldShowMoriTray({ platform: "darwin", state: makeState({ assistants: [] }) })).toBe(false);
    expect(shouldShowMoriTray({ platform: "darwin", state: undefined })).toBe(false);
  });
  test("unread when any unread id exists", () => {
    expect(moriTrayIconVariant(makeState())).toBe("idle");
    expect(moriTrayIconVariant(makeState({ unreadThreadIds: ["t1"] }))).toBe("unread");
    expect(moriTrayIconVariant(makeState({ unreadAssistantIds: ["personal"] }))).toBe("unread");
    expect(moriTrayUnreadCount(makeState())).toBe(0);
    expect(moriTrayUnreadCount(makeState({ unreadThreadIds: ["t1", "t2"] }))).toBe(2);
    expect(moriTrayUnreadCount(makeState({ unreadAssistantIds: ["personal"] }))).toBe(1);
  });
});

describe("MoriTrayController", () => {
  test("locale refresh updates the actual tray and open popover without changing visibility", async () => {
    let title = "Mori Assistant";
    const { controller, trays, windows } = setup({ assistantLabel: () => title });
    controller.setState(makeState());
    expect(trays[0]?.tooltip).toBe("Mori Assistant");
    await controller.toggle();
    expect(windows[0]?.visible).toBe(true);
    title = "Mori 助理";
    controller.refreshLocale();
    expect(trays).toHaveLength(1);
    expect(windows).toHaveLength(1);
    expect(trays[0]?.tooltip).toBe(title);
    expect(windows[0]?.title).toBe(title);
    expect(windows[0]?.visible).toBe(true);
    title = "Mori Assistant";
    controller.refreshLocale();
    expect(windows[0]?.title).toBe(title);
    expect(trays[0]?.tooltip).toBe(title);
    controller.close();
  });

  test("creates one tray, updates icon on unread change, destroys when disabled", () => {
    const { controller, trays } = setup();
    controller.setState(makeState());
    controller.setState(makeState());
    expect(trays).toHaveLength(1);
    expect(trays[0]?.images).toEqual(["icon:idle"]);
    controller.setState(makeState({ unreadThreadIds: ["t1"] }));
    expect(trays[0]?.images).toEqual(["icon:idle", "icon:unread"]);
    controller.setState(makeState({ enabled: false }));
    expect(trays[0]?.destroyed).toBe(true);
    controller.close();
  });

  test("refreshes icon when unread count changes, caps redraws at 9+, and supports theme refresh", () => {
    let theme = "dark";
    const { controller, trays } = setup({
      loadIcon: (variant, unreadCount) => `${variant}:${unreadCount}:${theme}`,
    });
    controller.setState(makeState());
    controller.setState(makeState({ unreadThreadIds: ["t1"] }));
    controller.setState(makeState({ unreadThreadIds: ["t1", "t2"] }));
    controller.setState(makeState({ unreadThreadIds: Array.from({ length: 10 }, (_, i) => `t${i}`) }));
    controller.setState(makeState({ unreadThreadIds: Array.from({ length: 11 }, (_, i) => `t${i}`) }));
    expect(trays[0]?.images).toEqual([
      "idle:0:dark",
      "unread:1:dark",
      "unread:2:dark",
      "unread:10:dark",
    ]);
    theme = "light";
    controller.refreshIcon();
    expect(trays[0]?.images.at(-1)).toBe("unread:11:light");
    controller.close();
  });

  test("left click toggles and positions under the icon; right click does not toggle", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("right-click");
    expect(trays[0]?.popups).toHaveLength(1);
    expect(windows).toHaveLength(0);
    trays[0]?.emit("click");
    await Bun.sleep(10);
    expect(windows).toHaveLength(1);
    expect(windows[0]?.visible).toBe(true);
    expect(windows[0]?.focusCalls).toBe(1);
    expect(windows[0]?.bounds).toEqual({ x: 1041, y: 28, width: 340, height: 126 });
    trays[0]?.emit("click");
    expect(windows[0]?.visible).toBe(false);
    controller.close();
  });

  test("opening and repositioning the tray never transforms the app process type", async () => {
    const { controller, windows } = setup();
    controller.setState(makeState());
    await controller.show();
    controller.hide();
    await controller.show();
    const expected = { value: true, options: { visibleOnFullScreen: true, skipTransformProcessType: true } };
    expect(windows).toHaveLength(1);
    expect(windows[0]!.workspaceVisibilityCalls).toEqual([expected, expected]);
    controller.close();
  });

  test("second click during async creation cancels the pending show", async () => {
    let resolveWindow: ((win: FakeWindow) => void) | undefined;
    const { controller, trays } = setup({
      createWindow: () => new Promise((resolve) => { resolveWindow = resolve; }),
    });
    controller.setState(makeState());
    const first = controller.toggle();
    const second = controller.toggle();
    const win = new FakeWindow();
    resolveWindow?.(win);
    await first;
    await second;
    expect(win.visible).toBe(false);
    controller.close();
  });

  test("hide during async creation does not resurrect the window", async () => {
    let resolveWindow: ((win: FakeWindow) => void) | undefined;
    const { controller } = setup({
      createWindow: () => new Promise((resolve) => { resolveWindow = resolve; }),
    });
    controller.setState(makeState());
    const shown = controller.show();
    controller.hide();
    const win = new FakeWindow();
    resolveWindow?.(win);
    await shown;
    expect(win.visible).toBe(false);
    controller.close();
  });

  test("blur hides after the grace period, but blur after a programmatic hide is a no-op", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("blur");
    expect(win.visible).toBe(true); // grace period: file picker may return focus
    await Bun.sleep(40);
    expect(win.visible).toBe(false);
    const hides = win.hideCalls;
    win.emit("blur");
    await Bun.sleep(40);
    expect(win.hideCalls).toBe(hides);
    controller.close();
  });

  test("blur before click: click during the grace period hides immediately and reopens cleanly", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("blur");
    trays[0]?.emit("click"); // before the grace timer fires
    expect(win.visible).toBe(false);
    await Bun.sleep(40);
    expect(win.visible).toBe(false); // timer was cancelled, no double hide
    trays[0]?.emit("click");
    await Bun.sleep(10);
    expect(windows).toHaveLength(1);
    expect(win.visible).toBe(true);
    controller.close();
  });

  test("focus returning (file picker closed) cancels the pending blur hide", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("blur"); // <input type=file> picker steals focus
    win.emit("focus"); // picker closes, focus returns
    await Bun.sleep(40);
    expect(win.visible).toBe(true);
    controller.close();
  });

  test("close() during async creation destroys the late window instead of leaking it", async () => {
    let resolveWindow: ((win: FakeWindow) => void) | undefined;
    const { controller } = setup({
      createWindow: () => new Promise((resolve) => { resolveWindow = resolve; }),
    });
    controller.setState(makeState());
    const shown = controller.show();
    controller.close();
    const win = new FakeWindow();
    resolveWindow?.(win);
    await shown;
    expect(win.destroyed).toBe(true);
    expect(win.visible).toBe(false);
  });

  test("sheet-begin cancels a pending blur hide and sheet-end + focus keeps the popover open", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("blur");
    win.emit("sheet-begin"); // AXSheet file picker opens
    await Bun.sleep(40);
    expect(win.visible).toBe(true);
    win.emit("sheet-end");
    win.emit("focus"); // focus returns as the sheet closes
    await Bun.sleep(40);
    expect(win.visible).toBe(true);
    controller.close();
  });

  test("sheet-end without focus re-arms the blur hide", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("sheet-begin");
    win.emit("sheet-end");
    expect(win.visible).toBe(true);
    await Bun.sleep(40);
    expect(win.visible).toBe(false);
    controller.close();
  });

  test("sheet-end while already focused does not schedule a hide", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("sheet-begin");
    win.emit("focus"); // focus returns before sheet-end
    win.emit("sheet-end");
    await Bun.sleep(40);
    expect(win.visible).toBe(true);
    controller.close();
  });

  test("blur timer does not hide a window that became focused without a focus event", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    win.emit("blur");
    win.focused = true; // focus state changed, event not yet delivered
    await Bun.sleep(40);
    expect(win.visible).toBe(true);
    controller.close();
  });

  test("a failed window load clears creation so the next show retries", async () => {
    let attempts = 0;
    const { controller, trays, windows } = setup({
      createWindow: async () => {
        attempts++;
        if (attempts === 1) throw new Error("load failed");
        const win = new FakeWindow();
        windows.push(win);
        return win;
      },
    });
    controller.setState(makeState());
    await expect(controller.show()).rejects.toThrow("load failed");
    await controller.show();
    expect(attempts).toBe(2);
    expect(windows[0]?.visible).toBe(true);
    controller.close();
  });

  test("close event hides instead of destroying; close() destroys tray and window", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const event = { prevented: false, preventDefault() { this.prevented = true; } };
    win.emit("close", event);
    expect(event.prevented).toBe(true);
    expect(win.destroyed).toBe(false);
    expect(win.visible).toBe(false);
    controller.close();
    expect(trays[0]?.destroyed).toBe(true);
    expect(win.destroyed).toBe(true);
  });

  test("setExpanded animates downward with fixed top and x, then collapses", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    expect(win.bounds).toEqual({ x: 1041, y: 28, width: 340, height: 126 });
    win.boundsHistory.length = 0;
    await controller.setExpanded(true);
    expect(win.bounds).toEqual({ x: 1041, y: 28, width: 340, height: 640 });
    expect(controller.isPanelExpanded).toBe(true);
    expect(win.boundsHistory.length).toBeGreaterThan(1);
    expect(win.boundsHistory.every((b) => b.x === 1041 && b.y === 28 && b.width === 340)).toBe(true);
    const heights = win.boundsHistory.map((b) => b.height);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    await controller.setExpanded(false);
    expect(win.bounds.height).toBe(126);
    expect(controller.isPanelExpanded).toBe(false);
    controller.close();
  });

  test("setExpanded is idempotent at the target height", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    await controller.setExpanded(false);
    expect(windows[0]?.bounds.height).toBe(126);
    await controller.setExpanded(true);
    const calls = windows[0]?.boundsHistory.length;
    await controller.setExpanded(true);
    expect(windows[0]?.boundsHistory.length).toBe(calls);
    controller.close();
  });

  test("setExpanded rejects when hidden, before creation, or after close", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    await expect(controller.setExpanded(true)).rejects.toThrow();
    trays[0]?.emit("click");
    await Bun.sleep(10);
    controller.hide();
    expect(windows[0]?.visible).toBe(false);
    await expect(controller.setExpanded(true)).rejects.toThrow(/隐藏/);
    controller.close();
    await expect(controller.setExpanded(true)).rejects.toThrow();
  });

  test("quick switch cancels the in-flight animation and settles compact", async () => {
    const { controller, trays, windows } = setup({ animationDurationMs: 200, animationFrameMs: 10 });
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const expanding = controller.setExpanded(true);
    await Bun.sleep(30);
    const collapsing = controller.setExpanded(false);
    await expect(expanding).rejects.toThrow(/取消/);
    await collapsing;
    expect(win.bounds.height).toBe(126);
    expect(controller.isPanelExpanded).toBe(false);
    controller.close();
  });

  test("hide during animation cancels it, snaps compact, and reopening stays compact", async () => {
    const { controller, trays, windows } = setup({ animationDurationMs: 200, animationFrameMs: 10 });
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const expanding = controller.setExpanded(true);
    await Bun.sleep(30);
    controller.hide();
    await expect(expanding).rejects.toThrow(/隐藏/);
    expect(win.visible).toBe(false);
    expect(win.bounds.height).toBe(126);
    trays[0]?.emit("click");
    await Bun.sleep(10);
    expect(windows).toHaveLength(1);
    expect(win.visible).toBe(true);
    expect(win.bounds).toEqual({ x: 1041, y: 28, width: 340, height: 126 });
    controller.close();
  });

  test("blur during animation only delays the hide; a file-picker return lets it complete", async () => {
    const { controller, trays, windows } = setup({ animationDurationMs: 60, animationFrameMs: 10 });
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const expanding = controller.setExpanded(true);
    await Bun.sleep(20);
    win.emit("blur"); // picker steals focus mid-animation
    win.emit("sheet-begin");
    win.emit("focus"); // picker closes, focus returns
    await expanding; // must resolve, not reject
    expect(win.bounds.height).toBe(640);
    expect(win.visible).toBe(true);
    expect(controller.isPanelExpanded).toBe(true);
    await Bun.sleep(40);
    expect(win.visible).toBe(true);
    controller.close();
  });

  test("blur during animation without focus return hides after the grace period and cancels", async () => {
    const { controller, trays, windows } = setup({ animationDurationMs: 200, animationFrameMs: 10 });
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const expanding = controller.setExpanded(true);
    await Bun.sleep(30);
    win.emit("blur");
    expect(win.visible).toBe(true); // grace period: still animating
    const rejection = expect(expanding).rejects.toThrow(/隐藏/);
    await Bun.sleep(40);
    await rejection;
    expect(win.visible).toBe(false);
    expect(win.bounds.height).toBe(126);
    controller.close();
  });

  test("a native setBounds failure rejects the animation and clears its timer", async () => {
    const { controller, trays, windows } = setup({ animationDurationMs: 200, animationFrameMs: 10 });
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const expanding = controller.setExpanded(true);
    await Bun.sleep(30);
    win.throwOnSetBounds = true;
    await expect(expanding).rejects.toThrow("setBounds failed");
    const callsAfterFailure = win.boundsHistory.length;
    await Bun.sleep(50);
    expect(win.boundsHistory.length).toBe(callsAfterFailure); // timer cleared, no stray frames
    win.throwOnSetBounds = false;
    await controller.setExpanded(true); // controller recovers
    expect(win.bounds.height).toBe(640);
    controller.close();
  });

  test("a system hide event cancels the animation and reopens compact", async () => {
    const { controller, trays, windows } = setup({ animationDurationMs: 200, animationFrameMs: 10 });
    controller.setState(makeState());
    trays[0]?.emit("click");
    await Bun.sleep(10);
    const win = windows[0]!;
    const expanding = controller.setExpanded(true);
    await Bun.sleep(30);
    win.hide(); // bypasses controller.hide(), as an OS hide would
    await expect(expanding).rejects.toThrow(/隐藏/);
    expect(win.visible).toBe(false);
    expect(win.bounds.height).toBe(126);
    expect(controller.isPanelExpanded).toBe(false);
    trays[0]?.emit("click");
    await Bun.sleep(10);
    expect(win.visible).toBe(true);
    expect(win.bounds).toEqual({ x: 1041, y: 28, width: 340, height: 126 });
    controller.close();
  });

  test("expanded height is clamped to the owning display on small screens", async () => {
    const small: MoriTrayDisplay = { workArea: { x: 0, y: 25, width: 300, height: 400 } };
    const { controller, windows } = setup({
      getDisplayForPoint: () => small,
      createTray: (icon) => {
        const tray = new FakeTray({ x: 10, y: 0, width: 22, height: 22 });
        tray.images.push(icon);
        return tray;
      },
    });
    controller.setState(makeState());
    await controller.show();
    expect(windows[0]?.bounds).toEqual({ x: 0, y: 28, width: 300, height: 126 });
    await controller.setExpanded(true);
    expect(windows[0]?.bounds).toEqual({ x: 0, y: 28, width: 300, height: 397 });
    controller.close();
  });

  test("currentWindow identifies only the live popover for IPC admission", async () => {
    const { controller, trays, windows } = setup();
    controller.setState(makeState());
    expect(controller.currentWindow).toBeUndefined();
    trays[0]?.emit("click");
    await Bun.sleep(10);
    expect(controller.currentWindow).toBe(windows[0]);
    controller.close();
    expect(controller.currentWindow).toBeUndefined();
  });

  test("non-darwin never creates a tray", () => {
    const { controller, trays } = setup({ platform: "linux" });
    controller.setState(makeState());
    expect(trays).toHaveLength(0);
    controller.close();
  });
});
