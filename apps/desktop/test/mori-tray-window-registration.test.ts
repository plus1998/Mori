import { expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";

class FakeBrowserWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    id: 1,
    setWindowOpenHandler() {},
    send() {},
    on() {},
  });
  constructor(public options: Record<string, unknown> = {}) {
    super();
  }
  isDestroyed() { return false; }
}

mock.module("electron", () => ({
  app: {},
  powerMonitor: new EventEmitter(),
  BrowserWindow: FakeBrowserWindow,
  globalShortcut: { register: () => true, unregister() {} },
  Menu: { buildFromTemplate: (items: unknown[]) => ({ items }) },
  Tray: class extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
  },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
  },
  shell: { openExternal: async () => {} },
}));

const { isMoriAssistantWindow, registerMoriAssistantWindow } = await import("../src/main/mori-assistant-windows");

test("tray popover registered via registerMoriAssistantWindow is an assistant window", () => {
  const trayWindow = new FakeBrowserWindow({ width: 360, height: 620 });
  const other = new FakeBrowserWindow();
  expect(isMoriAssistantWindow(trayWindow)).toBe(false);
  registerMoriAssistantWindow(trayWindow);
  expect(isMoriAssistantWindow(trayWindow)).toBe(true);
  expect(isMoriAssistantWindow(other)).toBe(false);
});
