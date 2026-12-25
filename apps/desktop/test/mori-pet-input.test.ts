import { afterEach, expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  DEFAULT_MORI_ASSISTANT_SETTINGS,
  EGO_LITE_GUIDE_URL,
  MORI_ASSISTANT_CHANNELS,
} from "../src/shared/mori-assistant";

type WindowOpenHandler = (details: { url: string }) => { action: string };
const openedExternal: string[] = [];

let registeredShortcut: (() => void) | undefined;
let workArea = { x: 0, y: 0, width: 1920, height: 1080 };
let cursor = { x: 0, y: 0 };
let idleSeconds = 0;
let cursorReads = 0;
const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => idleSeconds });
class PetWindow extends EventEmitter {
  messages: Array<{ channel: string; value: unknown }> = [];
  // Each window installs its own handler with its own `mode` closed over, so the
  // handler is kept per instance instead of in a shared slot the last window wins.
  windowOpenHandler: WindowOpenHandler | undefined;
  webContents = Object.assign(new EventEmitter(), {
    id: 42,
    setWindowOpenHandler: (handler: WindowOpenHandler) => {
      this.windowOpenHandler = handler;
    },
    send: (channel: string, value: unknown) => this.messages.push({ channel, value }),
  });
  options: Record<string, unknown>;
  bounds: { x: number; y: number; width: number; height: number };
  ignored: boolean[] = [];
  destroyed = false;
  visible = false;
  focusCalls = 0;
  hideCalls = 0;
  constructor(options: Record<string, unknown>) {
    super();
    this.options = options;
    this.bounds = {
      x: 0,
      y: 0,
      width: Number(options.width),
      height: Number(options.height),
    };
  }
  setIgnoreMouseEvents(value: boolean) {
    this.ignored.push(value);
  }
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return this.visible;
  }
  getBounds() {
    return this.bounds;
  }
  setBounds(value: typeof this.bounds) {
    this.bounds = value;
    this.emit("resize");
  }
  setPosition(x: number, y: number) {
    this.bounds = { ...this.bounds, x, y };
    this.emit("move");
  }
  showInactive() {
    this.visible = true;
    this.emit("show");
  }
  show() {
    this.visible = true;
    this.emit("show");
  }
  hide() {
    this.visible = false;
    this.hideCalls++;
    this.emit("hide");
  }
  focus() {
    this.focusCalls++;
  }
  async loadFile() {}
  async loadURL() {}
  destroy() {
    this.destroyed = true;
    this.visible = false;
    this.emit("closed");
  }
}
mock.module("electron", () => ({
  app: {},
  powerMonitor,
  BrowserWindow: PetWindow,
  globalShortcut: {
    register(_accelerator: string, callback: () => void) {
      registeredShortcut = callback;
      return true;
    },
    unregister() { registeredShortcut = undefined; },
  },
  Menu: { buildFromTemplate: (items: unknown[]) => ({ items }) },
  Tray: class extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
  },
  screen: {
    getCursorScreenPoint: () => { cursorReads++; return cursor; },
    getPrimaryDisplay: () => ({ workArea }),
    getDisplayNearestPoint: () => ({ workArea }),
  },
  shell: {
    openExternal: async (url: string) => {
      openedExternal.push(url);
    },
  },
}));
const { MoriAssistantWindows } = await import("../src/main/mori-assistant-windows");
const instances: InstanceType<typeof MoriAssistantWindows>[] = [];
afterEach(() => {
  for (const instance of instances.splice(0)) instance.close();
  openedExternal.length = 0;
});
async function setup(idle = 0, showMain = async () => {}) {
  cursor = { x: 0, y: 0 };
  idleSeconds = idle;
  cursorReads = 0;
  const windows = new MoriAssistantWindows({
    preload: "test",
    renderer: "test",
    store: { state: { ballPosition: { x: 0, y: 0 } }, save: async () => {} } as never,
    showMain,
    reportError: (error) => {
      throw error;
    },
  });
  instances.push(windows);
  await windows.showBall(64);
  const ball = (windows as unknown as { ball: PetWindow }).ball;
  return { windows, ball };
}

function getPanel(windows: InstanceType<typeof MoriAssistantWindows>): PetWindow {
  return (windows as unknown as { panel: PetWindow }).panel;
}

test("file sharing recognizes the live floating panel, never the pet or a closed panel", async () => {
  const { windows, ball } = await setup();
  expect(windows.isPanelSender(ball.webContents.id)).toBe(false);
  await windows.showPanel();
  const panel = getPanel(windows);
  panel.webContents.id = 101;
  expect(windows.isPanelSender(panel.webContents.id)).toBe(true);
  expect(windows.isPanelSender(ball.webContents.id)).toBe(false);
  panel.destroy();
  expect(windows.isPanelSender(panel.webContents.id)).toBe(false);
});

test("the Mori global shortcut opens the floating conversation panel", async () => {
  const showMain = mock(async () => {});
  const { windows, ball } = await setup(0, showMain);
  await windows.apply({ ...DEFAULT_MORI_ASSISTANT_SETTINGS, enabled: true, floatingEnabled: true });
  ball.bounds = { x: 800, y: 700, width: 64, height: 64 };
  expect(registeredShortcut).toBeDefined();
  registeredShortcut?.();
  await Bun.sleep(10);
  const panel = getPanel(windows);
  expect(panel).toBeInstanceOf(PetWindow);
  expect(panel.visible).toBe(true);
  expect(panel.focusCalls).toBe(1);
  expect(showMain).not.toHaveBeenCalled();
  // The panel is an ordinary opaque window, unlike the transparent pet and notice windows.
  expect(panel.options.transparent).toBe(false);
  expect(panel.options.hasShadow).toBe(true);
  expect(panel.options.resizable).toBe(true);
  expect(panel.options.backgroundColor).toBeUndefined();
  expect(panel.options.width).toBe(430);
  expect(panel.options.height).toBe(640);
  // The pet ball anchors the panel above it, right-aligned with the ball.
  expect(panel.bounds.x + panel.bounds.width).toBe(ball.bounds.x + ball.bounds.width);
  expect(panel.bounds.y).toBe(ball.bounds.y - 640 - 12);
  // The X button only hides the panel, keeping its conversation alive.
  const close = { prevented: false, preventDefault() { this.prevented = true; } };
  panel.emit("close", close);
  expect(close.prevented).toBe(true);
  expect(panel.visible).toBe(false);
  expect(panel.destroyed).toBe(false);
  // A second shortcut press shows the panel again; the same creation is reused.
  registeredShortcut?.();
  await Bun.sleep(10);
  expect(getPanel(windows)).toBe(panel);
  expect(panel.destroyed).toBe(false);
  expect(panel.visible).toBe(true);
  expect(panel.focusCalls).toBe(2);
  // togglePanel collapses an open panel and reopens a hidden one.
  await windows.togglePanel();
  expect(panel.visible).toBe(false);
  await windows.togglePanel();
  expect(panel.visible).toBe(true);
  windows.hidePanel();
  expect(panel.visible).toBe(false);
  // Disabling the assistant destroys the panel instead of keeping it around.
  await windows.apply({ ...DEFAULT_MORI_ASSISTANT_SETTINGS, enabled: false });
  expect(panel.destroyed).toBe(true);
  expect((windows as unknown as { panel: PetWindow | undefined }).panel).toBeUndefined();
});

test("the floating panel stays inside the display work area", async () => {
  workArea = { x: 0, y: 0, width: 300, height: 200 };
  try {
    const { windows, ball } = await setup();
    ball.bounds = { x: 290, y: 190, width: 64, height: 64 };
    await windows.showPanel();
    const panel = getPanel(windows);
    expect(panel.bounds.width).toBe(300);
    expect(panel.bounds.height).toBe(200);
    expect(panel.bounds.x).toBeGreaterThanOrEqual(workArea.x);
    expect(panel.bounds.y).toBeGreaterThanOrEqual(workArea.y);
    expect(panel.bounds.x + panel.bounds.width).toBeLessThanOrEqual(workArea.x + workArea.width);
    expect(panel.bounds.y + panel.bounds.height).toBeLessThanOrEqual(workArea.y + workArea.height);
    // Without a pet the panel anchors to the display under the cursor.
    ball.destroy();
    await windows.showPanel();
    expect(panel.bounds.x).toBeGreaterThanOrEqual(workArea.x);
    expect(panel.bounds.y).toBeGreaterThanOrEqual(workArea.y);
    expect(panel.bounds.x + panel.bounds.width).toBeLessThanOrEqual(workArea.x + workArea.width);
    expect(panel.bounds.y + panel.bounds.height).toBeLessThanOrEqual(workArea.y + workArea.height);
  } finally {
    workArea = { x: 0, y: 0, width: 1920, height: 1080 };
  }
});

test("transparent pixels pass through, frame changes restore input, and dragging retains capture outside the pet", async () => {
  const { windows, ball } = await setup();
  const alpha = new Uint8Array(64 * 64);
  cursor = { x: 32, y: 32 };
  windows.setPetHitMap({ width: 64, height: 64, alpha });
  expect(ball.ignored.at(-1)).toBe(true);
  alpha[32 * 64 + 32] = 255;
  windows.setPetHitMap({ width: 64, height: 64, alpha });
  expect(ball.ignored.at(-1)).toBe(false);
  const calls = ball.ignored.length;
  windows.setPetHitMap({ width: 64, height: 64, alpha });
  expect(ball.ignored).toHaveLength(calls); // No repeated native calls while the result is unchanged.
  windows.setPetDragging(true);
  cursor = { x: -100, y: -100 };
  windows.setPetHitMap({ width: 64, height: 64, alpha });
  expect(ball.ignored.at(-1)).toBe(false);
  windows.setPetDragging(false);
  expect(ball.ignored.at(-1)).toBe(true);
});

test("resizing maps screen DIP coordinates back into the mask, and reload clears stale input", async () => {
  const { windows, ball } = await setup();
  const alpha = new Uint8Array(64 * 64);
  alpha[32 * 64 + 32] = 255;
  await windows.showBall(128);
  cursor = { x: ball.bounds.x + 64, y: ball.bounds.y + 64 };
  windows.setPetHitMap({ width: 64, height: 64, alpha });
  expect(ball.ignored.at(-1)).toBe(false);
  expect(windows.isPetSender(42)).toBe(true);
  expect(windows.isPetSender(43)).toBe(false);
  ball.webContents.emit("did-start-loading");
  expect(ball.ignored.at(-1)).toBe(true);
  expect(() => windows.setPetHitMap({ width: 64, height: 64, alpha: new Uint8Array(1) })).toThrow("无效");
});

test("gaze continues through transparent padding and into the body without an idle gap at any pet size", async () => {
  const { windows, ball } = await setup();
  for (const size of [64, 128, 192]) {
    await windows.showBall(size);
    const center = { x: ball.bounds.x + size / 2, y: ball.bounds.y + size / 2 };
    const alpha = new Uint8Array(size * size);
    alpha[(size / 2) * size + size / 2] = 255;
    windows.setPetHitMap({ width: size, height: size, alpha });
    ball.messages.length = 0;
    // Approach from outside, cross the old circular cutoff, then touch the body.
    for (const dx of [-size, -size / 2, -size / 4, -1, 0]) {
      cursor = { x: center.x + dx, y: center.y };
      await Bun.sleep(140);
      const direction = ball.messages.filter((m) => m.channel === MORI_ASSISTANT_CHANNELS.petLook).at(-1);
      expect(direction?.value).toBe(12);
      expect(ball.ignored.at(-1)).toBe(dx !== 0);
    }
    cursor = { x: center.x - 600, y: center.y };
    await Bun.sleep(140);
    expect(
      ball.messages.filter((m) => m.channel === MORI_ASSISTANT_CHANNELS.petLook).at(-1)?.value,
    ).toBeNull();
  }
});


test("idle pets pause animation and reduce cursor polling; screen lock stops it until unlock", async () => {
  const { windows, ball } = await setup(120);
  expect(ball.messages.filter((m) => m.channel === MORI_ASSISTANT_CHANNELS.petPaused).at(-1)?.value).toBe(true);
  const before = cursorReads;
  await Bun.sleep(520);
  expect(cursorReads - before).toBeLessThanOrEqual(3);
  powerMonitor.emit("lock-screen");
  const lockedReads = cursorReads;
  await Bun.sleep(280);
  expect(cursorReads).toBe(lockedReads);
  powerMonitor.emit("suspend");
  powerMonitor.emit("resume");
  expect(cursorReads).toBe(lockedReads); // Resume alone cannot bypass a still-locked screen.
  idleSeconds = 0;
  powerMonitor.emit("unlock-screen");
  expect(cursorReads).toBeGreaterThan(lockedReads);
  expect(ball.messages.filter((m) => m.channel === MORI_ASSISTANT_CHANNELS.petPaused).at(-1)?.value).toBe(false);
  windows.close();
  expect(powerMonitor.listenerCount("lock-screen")).toBe(0);
  expect(powerMonitor.listenerCount("resume")).toBe(0);
});

test("the panel opens the Ego Lite guide outside the app and denies everything else", async () => {
  const { windows } = await setup();
  await windows.showPanel();
  const panel = getPanel(windows);
  const ball = (windows as unknown as { ball: PetWindow }).ball;
  expect(panel.windowOpenHandler).toBeDefined();
  expect(ball.windowOpenHandler).toBeDefined();

  // The guide URL is the one window the panel is allowed to hand to the browser.
  expect(panel.windowOpenHandler?.({ url: EGO_LITE_GUIDE_URL })).toEqual({ action: "deny" });
  await Bun.sleep(0);
  expect(openedExternal).toEqual([EGO_LITE_GUIDE_URL]);

  // Every other target stays denied and never reaches the outside world.
  expect(panel.windowOpenHandler?.({ url: "https://example.test/elsewhere" })).toEqual({ action: "deny" });
  await Bun.sleep(0);
  expect(openedExternal).toEqual([EGO_LITE_GUIDE_URL]);

  // The pet window shares the handler but not the mode, so it opens nothing.
  expect(ball.windowOpenHandler?.({ url: EGO_LITE_GUIDE_URL })).toEqual({ action: "deny" });
  await Bun.sleep(0);
  expect(openedExternal).toEqual([EGO_LITE_GUIDE_URL]);
});

test("floating assistant windows use toolbar type on Windows so they stay out of the taskbar", async () => {
  const { windows, ball } = await setup();
  await windows.showPanel();
  const panel = getPanel(windows);
  windows.showNotice({ title: "提示", body: "完成", threadId: "thr_1" }, "completion");
  await Bun.sleep(10);
  const notice = (windows as unknown as { noticeWindow: PetWindow | undefined }).noticeWindow;
  expect(notice).toBeInstanceOf(PetWindow);
  for (const win of [ball, panel, notice!]) {
    expect(win.options.skipTaskbar).toBe(true);
    expect(win.options.type).toBe(process.platform === "win32" ? "toolbar" : undefined);
  }
});

test("pet reminders survive transient notices and stale clicks until individually acknowledged", async () => {
  const { windows } = await setup();
  try {
    const content = { title: "提醒", body: "手表充电", threadId: "thr_1" };
    windows.showNotice(content, "reminder");
    await Bun.sleep(10);
    const first = windows.currentNotice!;
    expect(Reflect.get(windows, "noticeTimer")).toBeUndefined();
    windows.showNotice({ ...content, body: "开会" }, "reminder");
    await Bun.sleep(0);
    const second = windows.currentNotice!;
    expect(second.pending).toBe(1);
    expect(windows.takeNotice(first.id)).toBeUndefined();
    windows.showNotice(content, "approval");
    await Bun.sleep(0);
    expect(Reflect.get(windows, "noticeTimer")).toBeDefined();
    expect(windows.currentNotice?.pending).toBe(2);
    windows.takeNotice(windows.currentNotice!.id);
    await Bun.sleep(0);
    expect(windows.currentNotice).toEqual(second);
    windows.takeNotice(second.id);
    await Bun.sleep(0);
    expect(windows.currentNotice).toEqual(first);
    windows.takeNotice(first.id);
    expect(windows.currentNotice).toBeUndefined();
  } finally {
    windows.close();
  }
});

test("dismissNoticesByThread removes only matching kinds and attentionIds and refreshes pending badge and pet reaction", async () => {
  const { windows, ball } = await setup();
  try {
    // Queue reminder + completion on thr_1, approval (plan + bash) on thr_1, reminder on thr_2.
    windows.showNotice({ title: "提醒1", body: "a", threadId: "thr_1" }, "reminder");
    await Bun.sleep(10);
    const noticeWin = (windows as unknown as { noticeWindow: PetWindow | undefined }).noticeWindow!;
    windows.showNotice({ title: "提醒2", body: "b", threadId: "thr_2" }, "reminder");
    windows.showNotice({ title: "完成", body: "c", threadId: "thr_1", attentionId: "completed:thr_1" }, "completion");
    windows.showNotice({ title: "计划审批", body: "d", threadId: "thr_1", attentionId: "plan:thr_1" }, "approval");
    windows.showNotice({ title: "Bash审批", body: "e", threadId: "thr_1", attentionId: "bash:thr_1:t1" }, "approval");
    await Bun.sleep(0);

    // Current notice is completion on thr_1; 2 reminders are pending (thr_1 + thr_2).
    expect(windows.currentNotice?.kind).toBe("completion");
    expect(windows.currentNotice?.threadId).toBe("thr_1");
    expect(windows.currentNotice?.pending).toBe(2);

    ball.messages = [];
    noticeWin.messages = [];

    // 1. Viewing thr_1 dismisses completion + reminder on thr_1, leaving approval notices on thr_1 and thr_2 reminder intact.
    const removedViewed = windows.dismissNoticesByThread("thr_1", new Set(["completion", "reminder"]));
    await Bun.sleep(0);
    expect(removedViewed).toBe(2);
    expect(windows.currentNotice?.kind).toBe("approval");
    expect(windows.currentNotice?.attentionId).toBe("plan:thr_1");
    expect(windows.currentNotice?.pending).toBe(1);
    expect(ball.messages).toContainEqual({
      channel: MORI_ASSISTANT_CHANNELS.petReactionClear,
      value: "completion",
    });

    // 2. Dismissing only plan:thr_1 keeps bash:thr_1:t1 and does NOT clear the approval reaction yet.
    ball.messages = [];
    const removedPlan = windows.dismissNoticesByThread(
      "thr_1",
      new Set(["approval"]),
      new Set(["plan:thr_1"]),
    );
    await Bun.sleep(0);
    expect(removedPlan).toBe(1);
    expect(windows.currentNotice?.attentionId).toBe("bash:thr_1:t1");
    expect(ball.messages).not.toContainEqual({
      channel: MORI_ASSISTANT_CHANNELS.petReactionClear,
      value: "approval",
    });

    // 3. Removing a queued non-current notice refreshes the noticeWindow pending badge.
    noticeWin.messages = [];
    const removedOther = windows.dismissNoticesByThread("thr_2", new Set(["reminder"]));
    expect(removedOther).toBe(1);
    expect(windows.currentNotice?.pending).toBe(0);
    expect(noticeWin.messages).toContainEqual({
      channel: MORI_ASSISTANT_CHANNELS.changed,
      value: undefined,
    });

    // 4. Removing the last approval notice clears the approval reaction on the ball.
    ball.messages = [];
    const removedBash = windows.dismissNoticesByThread(
      "thr_1",
      new Set(["approval"]),
      new Set(["bash:thr_1:t1"]),
    );
    expect(removedBash).toBe(1);
    expect(windows.currentNotice).toBeUndefined();
    expect(ball.messages).toContainEqual({
      channel: MORI_ASSISTANT_CHANNELS.petReactionClear,
      value: "approval",
    });
  } finally {
    windows.close();
  }
});
