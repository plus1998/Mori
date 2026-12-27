import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { decodePngToRgba } from "../scripts/png-rgba.mjs";
import { EventEmitter } from "node:events";
import {
  computeTrayPanelBounds,
  computeTrayPanelFallbackBounds,
  MoriTrayController,
  moriTrayIconVariant,
  shouldShowMoriTray,
  type MoriTrayDisplay,
  type MoriTrayRect,
} from "../src/main/mori-tray";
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
  bounds: MoriTrayRect = { x: 0, y: 0, width: 360, height: 620 };
  visible = false;
  destroyed = false;
  focused = false;
  focusCalls = 0;
  hideCalls = 0;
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
  setBounds(bounds: MoriTrayRect) { this.bounds = bounds; }
  getBounds() { return this.bounds; }
}

class FakeTray extends EventEmitter {
  images: unknown[] = [];
  popups: unknown[] = [];
  destroyed = false;
  constructor(public bounds: MoriTrayRect) { super(); }
  isDestroyed() { return this.destroyed; }
  setImage(image: unknown) { this.images.push(image); }
  setToolTip() {}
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
    ...overrides,
  });
  return { controller, trays, windows };
}

describe("tray template icons", () => {
  const packaging = path.resolve(import.meta.dir, "../packaging");
  test("all four variants exist, are monochrome black, and unread adds a top-right dot", () => {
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
    expect(alphaAt(idle, 36, 7)).toBe(0);
    expect(alphaAt(unread, 36, 7)).toBe(255);
    expect(alphaAt(unread, 22, 30)).toBeGreaterThan(10); // stem
  });
});

describe("computeTrayPanelBounds", () => {
  test("centres under the icon below the menu bar", () => {
    expect(computeTrayPanelBounds({ trayBounds: { x: 1200, y: 0, width: 22, height: 22 }, display }))
      .toEqual({ x: 1031, y: 28, width: 360, height: 620 });
  });
  test("clamps at the right edge", () => {
    expect(computeTrayPanelBounds({ trayBounds: { x: 1420, y: 0, width: 22, height: 22 }, display }).x).toBe(1080);
  });
  test("handles negative-origin displays", () => {
    const left: MoriTrayDisplay = { workArea: { x: -1440, y: 25, width: 1440, height: 875 } };
    expect(computeTrayPanelBounds({ trayBounds: { x: -1440, y: 0, width: 22, height: 22 }, display: left }))
      .toEqual({ x: -1440, y: 28, width: 360, height: 620 });
  });
  test("shrinks when the work area is smaller than the panel", () => {
    const small: MoriTrayDisplay = { workArea: { x: 0, y: 25, width: 300, height: 400 } };
    expect(computeTrayPanelBounds({ trayBounds: { x: 10, y: 0, width: 22, height: 22 }, display: small }))
      .toEqual({ x: 0, y: 25, width: 300, height: 400 });
  });
  test("fractional tray bounds are rounded to integer panel bounds", () => {
    const bounds = computeTrayPanelBounds({ trayBounds: { x: 1200.5, y: 0.4, width: 22.5, height: 22.4 }, display });
    expect(bounds).toEqual({ x: 1032, y: 29, width: 360, height: 620 });
    expect(Number.isInteger(bounds.x) && Number.isInteger(bounds.y)).toBe(true);
  });
  test("fallback is top-centre", () => {
    expect(computeTrayPanelFallbackBounds(display)).toEqual({ x: 540, y: 25, width: 360, height: 620 });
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
  });
});

describe("MoriTrayController", () => {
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
    expect(windows[0]?.bounds).toEqual({ x: 1031, y: 28, width: 360, height: 620 });
    trays[0]?.emit("click");
    expect(windows[0]?.visible).toBe(false);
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

  test("non-darwin never creates a tray", () => {
    const { controller, trays } = setup({ platform: "linux" });
    controller.setState(makeState());
    expect(trays).toHaveLength(0);
    controller.close();
  });
});
