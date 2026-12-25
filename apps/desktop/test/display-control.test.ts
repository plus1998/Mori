import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DisplayControl } from "../src/main/display-control";
import { displayLevelsAreMinimum, type DisplayInfo, type DisplayLevels } from "../src/main/display-native";

interface Monitor extends DisplayInfo {
  levels: DisplayLevels;
  unsupported?: boolean;
  failDim?: boolean;
  failRestore?: boolean;
}

test("Windows async writes serialize toggles and finish restoring before disposal", async () => {
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let value = 0.7;
  let closed = false;
  const events: string[] = [];
  const controller = new DisplayControl("win32", undefined, () => ({
    async displays() {
      return [{ id: 1, key: "pnp:internal", name: "Internal", internal: true }];
    },
    async get() {
      return { method: "backlight", value };
    },
    async set(_id, levels) {
      if (levels.method !== "backlight") throw new Error("unexpected method");
      if (levels.value === 0) {
        enter();
        await gate;
      }
      value = levels.value;
      events.push(`write:${value}`);
    },
    dispose() {
      closed = true;
      events.push("closed");
    },
  }));
  const enabled = controller.toggle("dimmed");
  await entered;
  const disabled = controller.toggle("dimmed");
  const disposing = controller.dispose();
  expect(closed).toBe(false);
  release();
  expect((await enabled).dimmed).toBe(true);
  expect((await disabled).dimmed).toBe(false);
  await disposing;
  expect(events).toEqual(["write:0", "write:0.7", "closed"]);
  expect(value).toBe(0.7);
  await expect(controller.toggle("dimmed")).rejects.toThrow("closing");
});

function monitor(id: number, method: "backlight" | "software" = "backlight", value = 0.7): Monitor {
  return {
    id,
    key: `uuid-${id}`,
    name: `Display ${id}`,
    internal: id === 1,
    levels:
      method === "backlight"
        ? { method, value }
        : {
            method,
            red: new Float32Array([0, value, 1]),
            green: new Float32Array([0, value / 2, 0.9]),
            blue: new Float32Array([0, value / 3, 0.8]),
          },
  };
}

function clone(levels: DisplayLevels): DisplayLevels {
  return levels.method === "backlight"
    ? { ...levels }
    : {
        method: "software",
        red: levels.red.slice(),
        green: levels.green.slice(),
        blue: levels.blue.slice(),
      };
}

function createFixture(
  options: { activityFails?: boolean; brightnessFails?: boolean; shortcutFails?: boolean } = {},
  initial = [monitor(1)],
  platform: NodeJS.Platform = "darwin",
) {
  let monitors = initial;
  let refreshes = 0,
    releases = 0,
    registered = 0,
    unregistered = 0;
  const writes: number[] = [];
  const byId = (id: number) => {
    const display = monitors.find((display) => display.id === id);
    if (!display || display.unsupported) throw new Error(`display ${id} unavailable`);
    return display;
  };
  const controller = new DisplayControl(
    platform,
    () => ({
      refresh() {
        refreshes++;
        if (options.activityFails) throw new Error("activity denied");
      },
      release() {
        releases++;
      },
    }),
    () => {
      if (options.brightnessFails) throw new Error("brightness unavailable");
      return {
        displays: () => monitors.map(({ id, key, name, internal }) => ({ id, key, name, internal })),
        get: (id: number) => clone(byId(id).levels),
        set(id: number, value: DisplayLevels) {
          const display = byId(id);
          writes.push(id);
          if (displayLevelsAreMinimum(value) && display.failDim) {
            display.failDim = false;
            // Native failure can leave the monitor partly changed.
            display.levels = { method: "backlight", value: 0.1 };
            throw new Error("dimming write failed");
          }
          if (!displayLevelsAreMinimum(value) && display.failRestore) throw new Error("restoration failed");
          display.levels = clone(value);
        },
      };
    },
    {
      register() {
        if (options.shortcutFails) throw new Error("shortcut unavailable");
        registered++;
      },
      unregister() {
        unregistered++;
      },
    },
  );
  return {
    controller,
    writes,
    connected: (next: Monitor[]) => {
      monitors = next;
    },
    refreshes: () => refreshes,
    releases: () => releases,
    registered: () => registered,
    unregistered: () => unregistered,
  };
}

async function enabled(controller: DisplayControl, value = true) {
  return controller.set({ control: "dimmed", enabled: value });
}

for (const platform of ["darwin", "win32"] as const) {
  describe(`display controls on ${platform}`, () => {
    const fixture = (options: Parameters<typeof createFixture>[0] = {}, initial = [monitor(1)]) =>
      createFixture(options, initial, platform);
    test("remote state reads detect restored brightness and allow immediate reactivation", async () => {
      const display = monitor(1);
      const f = fixture({}, [display]);
      try {
        await enabled(f.controller);
        display.levels = { method: "backlight", value: 0.4 };
        const state = await f.controller.getState();
        expect(state.dimmed).toBe(false);
        expect(state.displays[0]?.status).toBe("ready");
        expect((await enabled(f.controller)).dimmed).toBe(true);
        await enabled(f.controller, false);
        expect(display.levels).toEqual({ method: "backlight", value: 0.4 });
      } finally {
        await f.controller.dispose();
      }
    });

    test("state reports actual minimum brightness even when changed outside Mori", async () => {
      const display = monitor(1, "backlight", 0);
      const f = fixture({}, [display]);
      try {
        expect((await f.controller.getState()).dimmed).toBe(true);
        display.levels = { method: "backlight", value: 0.2 };
        expect((await f.controller.getState()).dimmed).toBe(false);
      } finally {
        await f.controller.dispose();
      }
    });
    test("shortcut toggles use the existing lock and brightness recovery paths", async () => {
      const display = monitor(1);
      const f = fixture({}, [display]);
      try {
        expect((await f.controller.toggle("preventAutoLock")).preventAutoLock).toBe(true);
        expect((await f.controller.toggle("preventAutoLock")).preventAutoLock).toBe(false);
        expect((await f.controller.toggle("dimmed")).dimmed).toBe(true);
        expect(displayLevelsAreMinimum(display.levels)).toBe(true);
        expect(f.registered()).toBe(1);
        expect((await f.controller.toggle("dimmed")).dimmed).toBe(false);
        expect(display.levels).toEqual({ method: "backlight", value: 0.7 });
        expect(f.unregistered()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
    });

    test("independent controls release assertions and restore all display profiles on quit", async () => {
      const internal = monitor(1),
        external = monitor(2, "software"),
        appleExternal = monitor(3, "backlight", 0.4);
      const originalGamma = clone(external.levels);
      const f = fixture({}, [internal, external, appleExternal]);
      try {
        await f.controller.set({ control: "preventAutoLock", enabled: true });
        const state = await enabled(f.controller);
        expect(state.displays.map((d) => d.status)).toEqual(["dimmed", "dimmed", "dimmed"]);
        expect(state.displays.map((d) => d.method)).toEqual(["backlight", "software", "backlight"]);
        expect([internal, external, appleExternal].every((d) => displayLevelsAreMinimum(d.levels))).toBe(
          true,
        );
        expect(f.registered()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
      expect(internal.levels).toEqual({ method: "backlight", value: 0.7 });
      expect(appleExternal.levels).toEqual({ method: "backlight", value: 0.4 });
      expect(external.levels).toEqual(originalGamma);
      expect(f.releases()).toBe(1);
      expect(f.unregistered()).toBe(1);
    });

    test("repeated activation preserves each original brightness", async () => {
      const d = monitor(1),
        f = fixture({}, [d]);
      try {
        await enabled(f.controller);
        await enabled(f.controller);
        expect(f.registered()).toBe(1);
        await enabled(f.controller, false);
        expect(d.levels).toEqual({ method: "backlight", value: 0.7 });
      } finally {
        await f.controller.dispose();
      }
    });

    test("brightness up on one display restores the group and preserves its manual value", async () => {
      const internal = monitor(1),
        external = monitor(2, "software"),
        original = clone(external.levels);
      const f = fixture({}, [internal, external]);
      try {
        await enabled(f.controller);
        internal.levels = { method: "backlight", value: 0.2 };
        await f.controller.refresh();
        expect((await f.controller.getState()).dimmed).toBe(false);
        expect(internal.levels).toEqual({ method: "backlight", value: 0.2 });
        expect(external.levels).toEqual(original);
        expect(f.unregistered()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
    });

    test("disabling before polling preserves a manual brightness change", async () => {
      const d = monitor(1),
        f = fixture({}, [d]);
      try {
        await enabled(f.controller);
        d.levels = { method: "backlight", value: 0.4 };
        await enabled(f.controller, false);
        expect(d.levels).toEqual({ method: "backlight", value: 0.4 });
      } finally {
        await f.controller.dispose();
      }
    });

    test("unsupported displays remain visible and are never reported as dimmed", async () => {
      const unsupported = { ...monitor(2), unsupported: true },
        f = fixture({}, [monitor(1), unsupported]);
      try {
        const state = await enabled(f.controller);
        expect(state.displays[1]).toMatchObject({
          id: 2,
          status: "unsupported",
          error: "Error: display 2 unavailable",
        });
        expect(f.writes).toEqual([1]);
      } finally {
        await f.controller.dispose();
      }
    });

    test("no supported screens never registers a shortcut or changes any screen", async () => {
      const f = fixture({}, [{ ...monitor(2), unsupported: true }]);
      await expect(enabled(f.controller)).rejects.toThrow("No display supports");
      expect(f.registered()).toBe(0);
      expect(f.writes).toEqual([]);
      await f.controller.dispose();
    });

    test("failed recovery shortcut registration prevents all dimming", async () => {
      const f = fixture({ shortcutFails: true });
      await expect(enabled(f.controller)).rejects.toThrow("shortcut unavailable");
      expect(f.writes).toEqual([]);
      expect((await f.controller.getState()).dimmed).toBe(false);
      await f.controller.dispose();
    });

    test("activation failure rolls back earlier screens and a partially changed screen", async () => {
      const first = monitor(1),
        second = { ...monitor(2), failDim: true },
        f = fixture({}, [first, second]);
      try {
        await expect(enabled(f.controller)).rejects.toThrow("dimming write failed");
        expect(first.levels).toEqual({ method: "backlight", value: 0.7 });
        expect(second.levels).toEqual({ method: "backlight", value: 0.7 });
        expect(await f.controller.getState()).toMatchObject({ dimmed: false, pendingRestores: 0 });
        expect(f.unregistered()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
    });

    test("a failed restore does not prevent other screens from being restored; retry retains the original", async () => {
      const first = monitor(1),
        second = { ...monitor(2), failRestore: true },
        f = fixture({}, [first, second]);
      try {
        await enabled(f.controller);
        await expect(enabled(f.controller, false)).rejects.toThrow("restoration failed");
        expect(first.levels).toEqual({ method: "backlight", value: 0.7 });
        expect((await f.controller.getState()).pendingRestores).toBe(1);
        expect(f.unregistered()).toBe(0);
        second.failRestore = false;
        await f.controller.refresh();
        expect(second.levels).toEqual({ method: "backlight", value: 0.7 });
        expect((await f.controller.getState()).pendingRestores).toBe(0);
        expect(f.unregistered()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
    });

    test("hot-plugged screens join active dimming", async () => {
      const first = monitor(1),
        second = monitor(2, "software"),
        original = clone(second.levels),
        f = fixture({}, [first]);
      try {
        await enabled(f.controller);
        f.connected([first, second]);
        await f.controller.refresh();
        expect(displayLevelsAreMinimum(second.levels)).toBe(true);
        await enabled(f.controller, false);
        expect(second.levels).toEqual(original);
      } finally {
        await f.controller.dispose();
      }
    });

    test("failed quit restoration keeps recovery available for retry", async () => {
      const display = { ...monitor(1), failRestore: true };
      const f = fixture({}, [display]);
      await enabled(f.controller);
      await expect(f.controller.dispose()).rejects.toThrow("restoration failed");
      try {
        expect((await f.controller.getState()).pendingRestores).toBe(1);
        expect(f.unregistered()).toBe(0);
        display.failRestore = false;
        await enabled(f.controller, false);
        expect(display.levels).toEqual({ method: "backlight", value: 0.7 });
        expect(f.unregistered()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
    });

    test("disconnected screens restore on reconnect by UUID, never by a reused numeric id", async () => {
      const first = monitor(1),
        second = monitor(2, "software"),
        original = clone(second.levels),
        f = fixture({}, [first, second]);
      try {
        await enabled(f.controller);
        const unrelated = { ...monitor(2), key: "unrelated" };
        f.connected([first, unrelated]);
        await enabled(f.controller, false);
        expect(unrelated.levels).toEqual({ method: "backlight", value: 0.7 });
        expect((await f.controller.getState()).pendingRestores).toBe(1);
        second.id = 8;
        f.connected([first, unrelated, second]);
        await f.controller.refresh();
        expect(second.levels).toEqual(original);
        expect((await f.controller.getState()).pendingRestores).toBe(0);
      } finally {
        await f.controller.dispose();
      }
    });

    test("renewal failure reports the error and releases the assertion", async () => {
      const options = { activityFails: false },
        f = fixture(options);
      try {
        await f.controller.set({ control: "preventAutoLock", enabled: true });
        options.activityFails = true;
        await f.controller.refresh();
        expect(await f.controller.getState()).toMatchObject({
          preventAutoLock: false,
          error: "Error: activity denied",
        });
        expect(f.releases()).toBe(1);
      } finally {
        await f.controller.dispose();
      }
    });

    test("failure to keep active releases the newly created assertion", async () => {
      const f = fixture({ activityFails: true });
      await expect(f.controller.set({ control: "preventAutoLock", enabled: true })).rejects.toThrow(
        "activity denied",
      );
      expect(f.releases()).toBe(1);
      expect((await f.controller.getState()).preventAutoLock).toBe(false);
      await f.controller.dispose();
    });

    test("brightness API failures do not disable the independent lock control", async () => {
      const f = fixture({ brightnessFails: true });
      try {
        expect(await f.controller.set({ control: "preventAutoLock", enabled: true })).toMatchObject({
          preventAutoLock: true,
          brightnessAvailable: false,
          brightnessError: "Error: brightness unavailable",
        });
        await expect(enabled(f.controller)).rejects.toThrow("brightness unavailable");
      } finally {
        await f.controller.dispose();
      }
    });

    test("invalid payloads are rejected without touching native state", async () => {
      const f = fixture();
      await expect(f.controller.set({ control: "unknown", enabled: true } as never)).rejects.toThrow(
        "Invalid",
      );
      expect(f.refreshes()).toBe(0);
      expect(f.writes).toEqual([]);
      await f.controller.dispose();
    });

    test("other platforms never load macOS frameworks", async () => {
      const controller = new DisplayControl(
        "linux",
        () => {
          throw new Error("loaded native");
        },
        () => {
          throw new Error("loaded native");
        },
      );
      expect(await controller.getState()).toEqual({
        preventAutoLock: false,
        dimmed: false,
        brightnessAvailable: false,
        displays: [],
        pendingRestores: 0,
      });
      await expect(enabled(controller)).rejects.toThrow("require macOS or Windows");
      await controller.dispose();
    });
  });
}

function createPowerFixture(initial: Monitor[], platform: NodeJS.Platform = "darwin", disabledStorePath?: string) {
  let monitors = [...initial];
  const removed = new Map<number, Monitor>();
  const controller = new DisplayControl(
    platform,
    () => ({ refresh() {}, release() {} }),
    () => ({
      displays: () => monitors.map(({ id, key, name, internal }) => ({ id, key, name, internal })),
      get: (id: number) => {
        const d = monitors.find((m) => m.id === id) ?? removed.get(id);
        if (!d) throw new Error(`display ${id} unavailable`);
        return clone(d.levels);
      },
      set(id: number, value: DisplayLevels) {
        const d = monitors.find((m) => m.id === id) ?? removed.get(id);
        if (!d) throw new Error(`display ${id} unavailable`);
        d.levels = clone(value);
      },
      async setDisplayEnabled(id: number, enabled: boolean) {
        if (!enabled) {
          const idx = monitors.findIndex((m) => m.id === id);
          if (idx === -1) throw new Error(`display ${id} not online`);
          removed.set(id, monitors[idx]!); monitors.splice(idx, 1);
        } else {
          const d = removed.get(id);
          if (!d) throw new Error(`display ${id} not disabled`);
          removed.delete(id); monitors.push(d);
        }
      },
      isDisplayOnline: (id: number) => monitors.some((m) => m.id === id),
    }),
    { register() {}, unregister() {} },
    disabledStorePath,
  );
  return { controller, setMonitors: (next: Monitor[]) => { monitors = next; } };
}

describe("per-display power control", () => {
  for (const platform of ["darwin", "win32"] as const) {
    test(`${platform} disables and re-enables a single display`, async () => {
      const f = createPowerFixture([monitor(1), monitor(2)], platform);
      try {
        let state = await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
        expect(state.powerControlAvailable).toBe(true);
        expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("disabled");
        state = await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: true });
        expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("ready");
      } finally { await f.controller.dispose(); }
    });
  }

  test("last display cannot be disabled", async () => {
    const single = createPowerFixture([monitor(1)]);
    await expect(single.controller.set({ control: "displayPower", displayKey: "uuid-1", enabled: false })).rejects.toThrow("At least one display must remain enabled");
    await single.controller.dispose();
    const f = createPowerFixture([monitor(1), monitor(2)]);
    await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
    await expect(f.controller.set({ control: "displayPower", displayKey: "uuid-1", enabled: false })).rejects.toThrow("At least one display must remain enabled");
    await f.controller.dispose();
  });

  test("power control unavailable when native API omits setDisplayEnabled", async () => {
    const f = createFixture({}, [monitor(1)], "win32");
    expect((await f.controller.getState()).powerControlAvailable).toBe(false);
    await expect(f.controller.set({ control: "displayPower", displayKey: "uuid-1", enabled: false })).rejects.toThrow("not supported");
    await f.controller.dispose();
  });

  test("re-enable after restart passes persisted display key to native API", async () => {
    const dir = mkdtempSync(join(tmpdir(), "display-control-win-"));
    const store = join(dir, "disabled-displays.json");
    const calls: Array<{ id: number; enabled: boolean; key?: string }> = [];
    const d1 = { ...monitor(1), key: "wmi:DISPLAY\\INTERNAL_0" };
    const d2 = { ...monitor(2), key: "ddc:\\\\?\\DISPLAY#EXT#1#{guid}:0" };
    let online: Monitor[] = [d1, d2];
    const makeController = () =>
      new DisplayControl(
        "win32",
        () => ({ refresh() {}, release() {} }),
        () => ({
          displays: () => online.map(({ id, key, name, internal }) => ({ id, key, name, internal })),
          get: (id: number) => clone(online.find((m) => m.id === id)!.levels),
          set(id: number, value: DisplayLevels) { online.find((m) => m.id === id)!.levels = clone(value); },
          async setDisplayEnabled(id: number, enabled: boolean, key?: string) {
            calls.push({ id, enabled, key });
            if (!enabled) online = online.filter((m) => m.key !== key);
            else if (key === d2.key) online = [d1, d2];
          },
        }),
        { register() {}, unregister() {} },
        store,
      );
    try {
      const first = makeController();
      await first.set({ control: "displayPower", displayKey: d2.key, enabled: false });
      // Simulate process crash/restart without dispose: new controller reads persisted store.
      const restarted = makeController();
      const state = await restarted.set({ control: "displayPower", displayKey: d2.key, enabled: true });
      expect(state.displays.find((d) => d.key === d2.key)?.status).toBe("ready");
      expect(calls).toEqual([
        { id: 2, enabled: false, key: d2.key },
        { id: 2, enabled: true, key: d2.key },
      ]);
      await restarted.dispose();
      await first.dispose().catch(() => {});
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("dimming then disabling keeps dimmed and restores brightness on re-enable", async () => {
    const d1 = monitor(1), d2 = monitor(2);
    const f = createPowerFixture([d1, d2]);
    try {
      await f.controller.set({ control: "dimmed", enabled: true });
      let state = await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
      expect(state.dimmed).toBe(true); expect(state.pendingRestores).toBe(0);
      state = await f.controller.set({ control: "dimmed", enabled: false });
      expect(d1.levels).toEqual({ method: "backlight", value: 0.7 });
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("disabled");
      expect(state.pendingRestores).toBe(0);
      // Re-enabling dimming while a previously dimmed display is disabled must not be blocked.
      state = await f.controller.set({ control: "dimmed", enabled: true });
      expect(state.dimmed).toBe(true);
      state = await f.controller.set({ control: "dimmed", enabled: false });
      expect(d1.levels).toEqual({ method: "backlight", value: 0.7 });
      state = await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: true });
      expect(d2.levels).toEqual({ method: "backlight", value: 0.7 });
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("ready");
    } finally { await f.controller.dispose(); }
  });

  test("disabling then dimming keeps disabled display dimmed on re-enable", async () => {
    const d1 = monitor(1), d2 = monitor(2);
    const f = createPowerFixture([d1, d2]);
    try {
      await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
      let state = await f.controller.set({ control: "dimmed", enabled: true });
      expect(state.dimmed).toBe(true);
      expect(state.displays.find((d) => d.key === "uuid-1")?.status).toBe("dimmed");
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("disabled");
      state = await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: true });
      expect(displayLevelsAreMinimum(d2.levels)).toBe(true);
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("dimmed");
    } finally { await f.controller.dispose(); }
  });

  test("external reappearance clears disabled state", async () => {
    const d1 = monitor(1), d2 = monitor(2);
    const f = createPowerFixture([d1, d2]);
    try {
      await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
      f.setMonitors([d1, d2]);
      const state = await f.controller.getState();
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("ready");
    } finally { await f.controller.dispose(); }
  });

  test("restoreAll and dispose re-enable disabled displays", async () => {
    const f1 = createPowerFixture([monitor(1), monitor(2)]);
    await f1.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
    let state = await f1.controller.restoreAll();
    expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("ready");
    await f1.controller.dispose();
    const f2 = createPowerFixture([monitor(1), monitor(2)]);
    await f2.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
    let restoredOnDispose = false;
    const d1 = monitor(1), d2 = monitor(2);
    let online = [d1, d2];
    const f3 = new DisplayControl(
      "darwin",
      () => ({ refresh() {}, release() {} }),
      () => ({
        displays: () => online.map(({ id, key, name, internal }) => ({ id, key, name, internal })),
        get: (id: number) => clone(online.find((m) => m.id === id)!.levels),
        set(id: number, value: DisplayLevels) { online.find((m) => m.id === id)!.levels = clone(value); },
        async setDisplayEnabled(id: number, enabled: boolean) {
          if (!enabled) online = online.filter((m) => m.id !== id);
          else {
            online = [d1, d2];
            restoredOnDispose = true;
          }
        },
      }),
    );
    await f3.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
    await f3.dispose();
    await f2.controller.dispose();
    expect(restoredOnDispose).toBe(true);
    expect(online.map((m) => m.key)).toEqual(["uuid-1", "uuid-2"]);
  });

  test("persistence restores disabled display across instances", async () => {
    const dir = mkdtempSync(join(tmpdir(), "display-control-"));
    const store = join(dir, "disabled-displays.json");
    try {
      const d1 = monitor(1), d2 = monitor(2);
      const f = createPowerFixture([d1, d2], "darwin", store);
      await f.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
      await f.controller.dispose();
      // dispose would re-enable, so recreate scenario without dispose: use second store
      const store2 = join(dir, "second.json");
      const f2 = createPowerFixture([d1, d2], "darwin", store2);
      await f2.controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
      // Simulate restart: new instance sharing same store, monitors only d1 online
      const f3 = createPowerFixture([d1], "darwin", store2);
      const state = await f3.controller.getState();
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("disabled");
      // Re-enable via f3: its api removed-map is empty, so setDisplayEnabled would fail;
      // instead verify listing only, then dispose f2/f3 best-effort
      await f2.controller.dispose().catch(() => {});
      await f3.controller.dispose().catch(() => {});
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("disabling a display does not require or register the restore shortcut, and dimming afterwards registers once", async () => {
    const d1 = monitor(1), d2 = monitor(2);
    let online = [d1, d2];
    const removed = new Map<number, Monitor>();
    let activeRegistrations = 0;
    let totalRegistrations = 0;
    let totalUnregistrations = 0;
    const controller = new DisplayControl(
      "darwin",
      () => ({ refresh() {}, release() {} }),
      () => ({
        displays: () => online.map(({ id, key, name, internal }) => ({ id, key, name, internal })),
        get: (id: number) => clone((online.find((m) => m.id === id) ?? removed.get(id))!.levels),
        set(id: number, value: DisplayLevels) { (online.find((m) => m.id === id) ?? removed.get(id))!.levels = clone(value); },
        async setDisplayEnabled(id: number, enabled: boolean) {
          if (!enabled) {
            const idx = online.findIndex((m) => m.id === id);
            removed.set(id, online[idx]!);
            online.splice(idx, 1);
          } else {
            const target = removed.get(id)!;
            removed.delete(id);
            online.push(target);
          }
        },
      }),
      {
        register() {
          if (activeRegistrations > 0) throw new Error("duplicate global shortcut registration");
          activeRegistrations++;
          totalRegistrations++;
        },
        unregister() {
          activeRegistrations--;
          totalUnregistrations++;
        },
      },
    );
    try {
      await controller.set({ control: "displayPower", displayKey: "uuid-2", enabled: false });
      expect(totalRegistrations).toBe(0);
      expect(activeRegistrations).toBe(0);
      expect(controller.hasActiveDimming).toBe(false);

      await controller.set({ control: "dimmed", enabled: true });
      expect(totalRegistrations).toBe(1);
      expect(activeRegistrations).toBe(1);
      expect(controller.hasActiveDimming).toBe(true);

      // Restoring dimming via the recovery shortcut restores brightness only and keeps the disabled screen off.
      const state = await controller.restoreDimming();
      expect(state.dimmed).toBe(false);
      expect(d1.levels).toEqual({ method: "backlight", value: 0.7 });
      expect(state.displays.find((d) => d.key === "uuid-2")?.status).toBe("disabled");
      expect(activeRegistrations).toBe(0);
      expect(totalUnregistrations).toBe(1);
      expect(controller.hasActiveDimming).toBe(false);
    } finally {
      await controller.dispose();
    }
  });

  test("disabling another display while software dimming is active reapplies gamma reset by OS reconfiguration", async () => {
    const internal = monitor(1, "backlight", 0.7);
    const external = monitor(2, "software", 0.7);
    const originalGamma = clone(external.levels);
    let online = [internal, external];
    const removed = new Map<number, Monitor>();
    const controller = new DisplayControl(
      "darwin",
      () => ({ refresh() {}, release() {} }),
      () => ({
        displays: () => online.map(({ id, key, name, internal }) => ({ id, key, name, internal })),
        get: (id: number) => clone((online.find((m) => m.id === id) ?? removed.get(id))!.levels),
        set(id: number, value: DisplayLevels) { (online.find((m) => m.id === id) ?? removed.get(id))!.levels = clone(value); },
        async setDisplayEnabled(id: number, enabled: boolean) {
          if (!enabled) {
            const idx = online.findIndex((m) => m.id === id);
            removed.set(id, online[idx]!);
            online.splice(idx, 1);
            // Simulate macOS WindowServer resetting gamma tables on remaining displays.
            external.levels = clone(originalGamma);
          } else {
            const target = removed.get(id)!;
            removed.delete(id);
            online.push(target);
            external.levels = clone(originalGamma);
          }
        },
      }),
      { register() {}, unregister() {} },
    );
    try {
      await controller.set({ control: "dimmed", enabled: true });
      const afterDisable = await controller.set({ control: "displayPower", displayKey: "uuid-1", enabled: false });
      expect(afterDisable.dimmed).toBe(true);
      expect(displayLevelsAreMinimum(external.levels)).toBe(true);
      await controller.refresh();
      expect((await controller.getState()).dimmed).toBe(true);
      expect(displayLevelsAreMinimum(external.levels)).toBe(true);

      const afterEnable = await controller.set({ control: "displayPower", displayKey: "uuid-1", enabled: true });
      expect(afterEnable.dimmed).toBe(true);
      expect(displayLevelsAreMinimum(internal.levels)).toBe(true);
      expect(displayLevelsAreMinimum(external.levels)).toBe(true);
    } finally {
      await controller.dispose();
    }
  });

  test("toggle refreshes brightness before deciding direction and handles externally dimmed screens explicitly", async () => {
    const display = monitor(1, "backlight", 0.7);
    const f = createFixture({}, [display], "darwin");
    try {
      await f.controller.set({ control: "dimmed", enabled: true });
      // User presses hardware brightness up before the 1s patrol runs.
      display.levels = { method: "backlight", value: 0.5 };
      // Immediate shortcut toggle should dim again on the first press, not be a no-op.
      const state = await f.controller.toggle("dimmed");
      expect(state.dimmed).toBe(true);
      expect(displayLevelsAreMinimum(display.levels)).toBe(true);
      await f.controller.set({ control: "dimmed", enabled: false });
      expect(display.levels).toEqual({ method: "backlight", value: 0.5 });

      // Externally set to 0% without Mori tracking: disabling reports an explicit error and never records 0 as original.
      display.levels = { method: "backlight", value: 0 };
      await expect(f.controller.set({ control: "dimmed", enabled: false })).rejects.toThrow("并非由 Mori 调暗");
      await expect(f.controller.toggle("dimmed")).rejects.toThrow("并非由 Mori 调暗");
      await expect(f.controller.set({ control: "dimmed", enabled: true })).rejects.toThrow("已处于最低亮度");
    } finally {
      await f.controller.dispose();
    }
  });
});
