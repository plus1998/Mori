import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  isTerminalTaskTabId,
  parseTerminalTaskTabId,
  terminalTaskTabId,
} from "../src/renderer/task-panel-tabs";
import {
  normalizeTerminalPlacement,
  persistTerminalPlacement,
  readStoredTerminalPlacement,
  TERMINAL_PLACEMENT_STORAGE_KEY,
} from "../src/renderer/terminal-placement-preferences";

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

test("terminal placement defaults to the bottom panel", () => {
  expect(normalizeTerminalPlacement(undefined)).toBe("bottom");
  expect(normalizeTerminalPlacement("side")).toBe("side");
  expect(normalizeTerminalPlacement("nonsense")).toBe("bottom");
  expect(readStoredTerminalPlacement()).toBe("bottom");
});

test("terminal placement round-trips through storage", () => {
  persistTerminalPlacement("side");
  expect(storage.get(TERMINAL_PLACEMENT_STORAGE_KEY)).toBe("side");
  expect(readStoredTerminalPlacement()).toBe("side");

  persistTerminalPlacement("bottom");
  expect(readStoredTerminalPlacement()).toBe("bottom");
});

test("a corrupt stored value falls back to the bottom panel", () => {
  storage.set(TERMINAL_PLACEMENT_STORAGE_KEY, JSON.stringify({ placement: "side" }));
  expect(readStoredTerminalPlacement()).toBe("bottom");
});

test("side-placed terminal tabs encode and parse individual terminal ids", () => {
  const taskTabId = terminalTaskTabId("tab-1");
  expect(taskTabId).toBe("terminal:tab-1");
  expect(isTerminalTaskTabId(taskTabId)).toBe(true);
  expect(parseTerminalTaskTabId(taskTabId)).toBe("tab-1");

  expect(isTerminalTaskTabId("terminal:")).toBe(false);
  expect(parseTerminalTaskTabId("terminal:")).toBeUndefined();
  expect(isTerminalTaskTabId("browser:page-1")).toBe(false);
  expect(parseTerminalTaskTabId("browser:page-1")).toBeUndefined();
});