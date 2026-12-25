import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  DisplayControlChange,
  DisplayControlMonitor,
  DisplayControlState,
} from "../shared/display-control";
import { createMacActivityAssertion, createMacBrightnessApi } from "./mac-display-native";
import { createWindowsActivityAssertion, createWindowsBrightnessApi } from "./windows-display-native";
import {
  displayLevelsAreMinimum,
  minimumDisplayLevels,
  type ActivityAssertion,
  type BrightnessApi,
  type DisplayInfo,
  type DisplayLevels,
} from "./display-native";

interface DisabledDisplay {
  display: DisplayInfo;
  order: number;
}
interface DimmedDisplay {
  display: DisplayInfo;
  original: DisplayLevels;
  forceRestore?: boolean;
}
interface DisplayRecoveryShortcut {
  register(): void;
  unregister(): void;
}

export class DisplayControl {
  private activity: ActivityAssertion | undefined;
  private brightness: BrightnessApi | undefined;
  private readonly dimmedDisplays = new Map<string, DimmedDisplay>();
  private readonly disabledDisplays = new Map<string, DisabledDisplay>();
  private disabledStoreLoaded = false;
  private readonly seenDisplays = new Set<string>();
  private dimmingRequested = false;
  private shortcutRegistered = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private error: string | undefined;

  constructor(
    private readonly platform = process.platform,
    private readonly createActivity = platform === "win32"
      ? createWindowsActivityAssertion
      : createMacActivityAssertion,
    private readonly createBrightness: () => BrightnessApi = platform === "win32"
      ? createWindowsBrightnessApi
      : createMacBrightnessApi,
    private readonly recovery?: DisplayRecoveryShortcut,
    private readonly disabledStorePath?: string,
  ) {}

  private loadDisabledDisplays(onlineKeys: Set<string>): void {
    if (this.disabledStoreLoaded) return;
    this.disabledStoreLoaded = true;
    if (!this.disabledStorePath || !existsSync(this.disabledStorePath)) return;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.disabledStorePath, "utf8"));
      if (!Array.isArray(parsed)) return;
      let changed = false;
      for (const item of parsed) {
        const entry = item as { display?: DisplayInfo; order?: number };
        if (!entry?.display || typeof entry.display.id !== "number" || typeof entry.display.key !== "string" || typeof entry.display.name !== "string" || typeof entry.display.internal !== "boolean" || typeof entry.order !== "number") continue;
        if (onlineKeys.has(entry.display.key)) { changed = true; continue; }
        this.disabledDisplays.set(entry.display.key, { display: entry.display, order: entry.order });
      }
      if (changed) this.persistDisabledDisplays();
    } catch { /* Ignore corrupt store. */ }
  }

  private persistDisabledDisplays(): void {
    if (!this.disabledStorePath) return;
    if (this.disabledDisplays.size === 0) {
      if (existsSync(this.disabledStorePath)) unlinkSync(this.disabledStorePath);
      return;
    }
    mkdirSync(dirname(this.disabledStorePath), { recursive: true });
    writeFileSync(this.disabledStorePath, JSON.stringify(Array.from(this.disabledDisplays.values())));
  }

  private getBrightness(): BrightnessApi {
    this.brightness ??= this.createBrightness();
    return this.brightness;
  }

  private queue: Promise<unknown> = Promise.resolve();
  private closing = false;
  private disposal: Promise<void> | undefined;

  get hasActiveDimming(): boolean {
    return this.dimmingRequested || this.hasPendingBrightnessRestore();
  }

  private hasPendingBrightnessRestore(): boolean {
    return Array.from(this.dimmedDisplays.keys()).some((key) => !this.disabledDisplays.has(key));
  }

  private ensureRecoveryShortcut(): void {
    if (this.shortcutRegistered) return;
    this.recovery?.register();
    this.shortcutRegistered = true;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error("Display controls are closing."));
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }

  getState(): Promise<DisplayControlState> {
    return this.enqueue(async () => {
      await this.refreshInternal();
      const state = await this.readState();
      this.syncTimer();
      return state;
    });
  }

  private async readState(): Promise<DisplayControlState> {
    const displays: DisplayControlMonitor[] = [];
    let brightnessError: string | undefined;
    let powerControlAvailable: boolean | undefined;
    if (this.platform === "darwin" || this.platform === "win32") {
      try {
        const api = this.getBrightness();
        powerControlAvailable = typeof api.setDisplayEnabled === "function";
        const online = await api.displays();
        this.loadDisabledDisplays(new Set(online.map((d) => d.key)));
        const onlineKeys = new Set(online.map((d) => d.key));
        for (const display of online) {
          const record = this.dimmedDisplays.get(display.key);
          try {
            const levels = await api.get(display.id, record?.original.method);
            displays.push({
              ...display,
              method: levels.method,
              status: record && !this.dimmingRequested ? "restorePending"
                : displayLevelsAreMinimum(levels) ? "dimmed" : "ready",
            });
          } catch (error) {
            displays.push({
              ...display,
              status: record ? "restorePending" : "unsupported",
              error: String(error),
              ...(record ? { method: record.original.method } : {}),
            });
          }
        }
        const disabled = Array.from(this.disabledDisplays.values())
          .filter((entry) => !onlineKeys.has(entry.display.key))
          .sort((a, b) => a.order - b.order);
        for (const entry of disabled) {
          const monitor: DisplayControlMonitor = { ...entry.display, status: "disabled" };
          const insertAt = Math.max(0, Math.min(entry.order, displays.length));
          displays.splice(insertAt, 0, monitor);
        }
      } catch (error) {
        brightnessError = String(error);
      }
    }
    return {
      preventAutoLock: !!this.activity,
      dimmed: !brightnessError && displays.some((display) => display.status === "dimmed") &&
        displays.every((display) => display.status === "dimmed" || display.status === "unsupported" || display.status === "disabled"),
      brightnessAvailable: displays.some((display) => display.method !== undefined),
      ...(powerControlAvailable !== undefined ? { powerControlAvailable } : {}),
      displays,
      pendingRestores: this.dimmingRequested
        ? 0
        : Array.from(this.dimmedDisplays.keys()).filter((key) => !this.disabledDisplays.has(key)).length,
      ...(brightnessError ? { brightnessError } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
  }

  set(input: DisplayControlChange): Promise<DisplayControlState> {
    return this.enqueue(() => this.apply(input));
  }

  private async apply(input: DisplayControlChange, refreshed = false): Promise<DisplayControlState> {
    if (this.platform !== "darwin" && this.platform !== "win32")
      throw new Error("Display controls require macOS or Windows.");
    if (
      !input ||
      typeof input.enabled !== "boolean" ||
      !["preventAutoLock", "dimmed", "displayPower"].includes(input.control) ||
      (input.control === "displayPower" && (typeof input.displayKey !== "string" || input.displayKey.length === 0))
    ) {
      throw new Error("Invalid display control change.");
    }
    this.error = undefined;
    if (!refreshed) await this.refreshInternal();
    let checkExternalDimmed = false;
    try {
      if (input.control === "displayPower") {
        await this.setDisplayPower(input.displayKey, input.enabled);
      } else if (input.control === "preventAutoLock") {
        if (input.enabled && !this.activity) {
          const activity = this.createActivity();
          try {
            activity.refresh();
            this.activity = activity;
          } catch (error) {
            activity.release();
            throw error;
          }
        } else if (!input.enabled) {
          this.activity?.release();
          this.activity = undefined;
        }
      } else if (input.enabled && !this.dimmingRequested) {
        await this.startDimming();
      } else if (!input.enabled) {
        const hadManagedDimming = this.dimmingRequested || this.hasPendingBrightnessRestore();
        this.dimmingRequested = false;
        await this.restoreBrightness();
        checkExternalDimmed = !hadManagedDimming;
      }
    } catch (error) {
      this.error = String(error);
      throw error;
    } finally {
      this.syncTimer();
    }
    const state = await this.readState();
    if (checkExternalDimmed && state.dimmed) {
      const message = "当前屏幕并非由 Mori 调暗，没有可恢复的原始亮度，请使用系统亮度键调整。";
      this.error = message;
      throw new Error(message);
    }
    return state;
  }

  toggle(control: "preventAutoLock" | "dimmed"): Promise<DisplayControlState> {
    return this.enqueue(async () => {
      if (this.platform !== "darwin" && this.platform !== "win32")
        throw new Error("Display controls require macOS or Windows.");
      await this.refreshInternal();
      if (control === "preventAutoLock") {
        return this.apply({ control, enabled: !this.activity }, true);
      }
      const shouldDisable = this.dimmingRequested || this.hasPendingBrightnessRestore();
      if (!shouldDisable) {
        const current = await this.readState();
        if (current.dimmed) {
          return this.apply({ control: "dimmed", enabled: false }, true);
        }
      }
      return this.apply({ control: "dimmed", enabled: !shouldDisable }, true);
    });
  }

  private async reapplyDimmingForOnlineDisplays(api: BrightnessApi, onlineDisplays?: DisplayInfo[]): Promise<void> {
    if (!this.dimmingRequested) return;
    const online = onlineDisplays ?? (await api.displays());
    for (const display of online) {
      const record = this.dimmedDisplays.get(display.key);
      if (!record) continue;
      record.display = display;
      try {
        const current = await api.get(display.id, record.original.method);
        if (!displayLevelsAreMinimum(current)) {
          await api.set(display.id, minimumDisplayLevels(record.original));
        }
      } catch {
        /* Report any persistent failure through getState()/refresh(). */
      }
    }
  }

  private async setDisplayPower(displayKey: string, enabled: boolean): Promise<void> {
    const api = this.getBrightness();
    if (typeof api.setDisplayEnabled !== "function")
      throw new Error("Per-display power control is not supported on this platform.");
    const online = await api.displays();
    this.loadDisabledDisplays(new Set(online.map((d) => d.key)));
    if (!enabled) {
      if (this.disabledDisplays.has(displayKey)) return;
      const index = online.findIndex((d) => d.key === displayKey);
      if (index === -1) throw new Error(`Display not found or already offline: ${displayKey}`);
      if (online.length <= 1) throw new Error("At least one display must remain enabled.");
      const target = online[index]!;
      this.disabledDisplays.set(displayKey, { display: target, order: index });
      this.persistDisabledDisplays();
      try {
        await api.setDisplayEnabled(target.id, false, target.key);
      } catch (error) {
        this.disabledDisplays.delete(displayKey);
        this.persistDisabledDisplays();
        throw error;
      }
      // OS display reconfiguration (e.g. macOS WindowServer) may reset gamma tables
      // on the remaining online monitors; re-apply active dimming immediately.
      await this.reapplyDimmingForOnlineDisplays(api);
      return;
    }
    if (online.some((d) => d.key === displayKey)) {
      if (this.disabledDisplays.delete(displayKey)) this.persistDisabledDisplays();
      return;
    }
    const record = this.disabledDisplays.get(displayKey);
    if (!record) throw new Error(`Display is not disabled by Mori: ${displayKey}`);
    await api.setDisplayEnabled(record.display.id, true, record.display.key);
    this.disabledDisplays.delete(displayKey);
    this.persistDisabledDisplays();
    const freshList = await api.displays();
    const fresh = freshList.find((d) => d.key === displayKey);
    if (this.dimmingRequested) {
      await this.reapplyDimmingForOnlineDisplays(api, freshList);
    }
    const dimmedRecord = this.dimmedDisplays.get(displayKey);
    if (!dimmedRecord && this.dimmingRequested) {
      if (fresh) {
        this.seenDisplays.add(displayKey);
        try {
          const original = await api.get(fresh.id);
          if (!displayLevelsAreMinimum(original)) {
            await this.dimDisplay({ display: fresh, original });
          }
        } catch {
          // Do not leave a failed un-dimmed entry in dimmedDisplays, or the next
          // patrol cycle would mistake it for a manual brightness recovery.
          this.dimmedDisplays.delete(displayKey);
        }
      }
    } else if (dimmedRecord && fresh) {
      dimmedRecord.display = fresh;
      this.seenDisplays.add(displayKey);
      if (!this.dimmingRequested) {
        await this.restoreBrightness(freshList);
      } else {
        await this.dimDisplay(dimmedRecord);
      }
    }
  }

  async restoreDimming(): Promise<DisplayControlState> {
    return this.enqueue(async () => {
      this.dimmingRequested = false;
      try {
        await this.restoreBrightness();
      } catch (error) {
        this.error = String(error);
        this.syncTimer();
        throw error;
      }
      this.error = undefined;
      this.syncTimer();
      return this.readState();
    });
  }

  async restoreAll(): Promise<DisplayControlState> {
    return this.enqueue(async () => {
      this.dimmingRequested = false;
      const errors: string[] = [];
      try { await this.restoreDisabledDisplays(); } catch (error) { errors.push(String(error)); }
      try { await this.restoreBrightness(); } catch (error) { errors.push(String(error)); }
      this.syncTimer();
      if (errors.length) {
        this.error = errors.join("\n");
        throw new Error(errors.join("\n"));
      }
      this.error = undefined;
      return this.readState();
    });
  }

  private async restoreDisabledDisplays(): Promise<void> {
    if (!this.disabledDisplays.size) return;
    const api = this.getBrightness();
    if (typeof api.setDisplayEnabled !== "function") return;
    const errors: string[] = [];
    for (const [key, record] of Array.from(this.disabledDisplays)) {
      try {
        const online = await api.displays();
        if (!online.some((d) => d.key === key)) await api.setDisplayEnabled(record.display.id, true, record.display.key);
        this.disabledDisplays.delete(key);
      } catch (error) {
        errors.push(String(error));
      }
    }
    this.persistDisabledDisplays();
    if (errors.length) throw new Error(errors.join("\n"));
  }

  private async startDimming(): Promise<void> {
    await this.restoreBrightness();
    if (this.hasPendingBrightnessRestore())
      throw new Error("Reconnect displays to finish restoring brightness first.");
    const api = this.getBrightness();
    const displays = await api.displays();
    const targets: DimmedDisplay[] = [];
    for (const display of displays) {
      try {
        targets.push({ display, original: await api.get(display.id) });
      } catch {
        /* Unsupported monitors remain explicitly listed in getState(). */
      }
    }
    if (!targets.length) throw new Error("No display supports backlight control or software dimming.");
    const actionable = targets.filter((target) => !displayLevelsAreMinimum(target.original));
    if (!actionable.length) throw new Error("当前屏幕已处于最低亮度，无需重复调暗。");
    // Register a recovery path before making the physical screens dark.
    this.ensureRecoveryShortcut();
    this.seenDisplays.clear();
    for (const display of displays) this.seenDisplays.add(display.key);
    try {
      for (const target of actionable) await this.dimDisplay(target);
      this.dimmingRequested = true;
    } catch (error) {
      this.dimmingRequested = false;
      try {
        await this.restoreBrightness();
      } catch (restoreError) {
        throw new Error(`${String(error)}; ${String(restoreError)}`);
      }
      throw error;
    }
  }

  private async dimDisplay(target: DimmedDisplay): Promise<void> {
    const api = this.getBrightness();
    // Track before writing: a partially successful native call must be restorable.
    target.forceRestore = true;
    this.dimmedDisplays.set(target.display.key, target);
    await api.set(target.display.id, minimumDisplayLevels(target.original));
    if (!displayLevelsAreMinimum(await api.get(target.display.id, target.original.method))) {
      throw new Error(`Display ${target.display.id}: dimming could not be verified.`);
    }
    target.forceRestore = false;
  }

  private syncTimer(): void {
    if (!this.activity && !this.dimmingRequested && !this.dimmedDisplays.size && !this.disabledDisplays.size) {
      if (this.timer) clearInterval(this.timer);
      this.timer = undefined;
    } else if (!this.timer && !this.closing) {
      let refreshing = false;
      this.timer = setInterval(() => {
        // WMI/DDC may be slow. Keep idle activity independent of that queue.
        this.refreshActivity();
        if (refreshing) return;
        refreshing = true;
        void this.refresh()
          .catch((error) => {
            this.error = String(error);
          })
          .finally(() => {
            refreshing = false;
          });
      }, 1000);
      this.timer.unref();
    }
    if (!this.dimmingRequested && !this.hasPendingBrightnessRestore() && this.shortcutRegistered) {
      this.recovery?.unregister();
      this.shortcutRegistered = false;
    }
  }

  refresh(): Promise<void> {
    return this.enqueue(() => this.refreshInternal());
  }

  private refreshActivity(): boolean {
    try {
      this.activity?.refresh();
      return true;
    } catch (error) {
      this.error = String(error);
      this.activity?.release();
      this.activity = undefined;
      return false;
    }
  }

  private async refreshInternal(): Promise<void> {
    const activityOk = this.refreshActivity();
    if (this.dimmingRequested || this.dimmedDisplays.size || this.disabledDisplays.size) {
      try {
        const api = this.getBrightness();
        const displays = await api.displays();
        this.loadDisabledDisplays(new Set(displays.map((d) => d.key)));
        if (this.disabledDisplays.size > 0) {
          for (const display of displays) {
            if (this.disabledDisplays.delete(display.key)) this.persistDisabledDisplays();
          }
        }
        const patrolErrors: string[] = [];
        if (this.dimmingRequested) {
          for (const display of displays) {
            const record = this.dimmedDisplays.get(display.key);
            if (record) {
              record.display = display;
              // Brightness keys (or another app changing a gamma table) recover
              // the whole group; never force a manually restored monitor dark.
              try {
                if (!displayLevelsAreMinimum(await api.get(display.id, record.original.method))) {
                  this.dimmedDisplays.delete(display.key);
                  this.dimmingRequested = false;
                  break;
                }
              } catch (error) {
                patrolErrors.push(`Display ${display.id}: ${String(error)}`);
              }
            } else if (!this.seenDisplays.has(display.key)) {
              this.seenDisplays.add(display.key);
              let original: DisplayLevels;
              try {
                original = await api.get(display.id);
              } catch {
                continue;
              } // Explicitly reported as unsupported in getState().
              if (!displayLevelsAreMinimum(original)) {
                try {
                  await this.dimDisplay({ display, original });
                } catch (error) {
                  patrolErrors.push(String(error));
                  try {
                    await api.set(display.id, original);
                    this.dimmedDisplays.delete(display.key);
                  } catch {
                    /* Keep record for retry if rollback also failed. */
                  }
                }
              }
            }
          }
        }
        if (!this.dimmingRequested) await this.restoreBrightness(displays);
        if (patrolErrors.length) {
          this.error = patrolErrors.join("\n");
        } else if (activityOk) {
          this.error = undefined;
        }
      } catch (error) {
        this.error = String(error);
      }
    }
    this.syncTimer();
  }

  private async restoreBrightness(displays?: DisplayInfo[]): Promise<void> {
    if (!this.dimmedDisplays.size) return;
    const api = this.getBrightness();
    const connected = new Map((displays ?? (await api.displays())).map((display) => [display.key, display]));
    const errors: string[] = [];
    for (const [key, record] of this.dimmedDisplays) {
      const display = connected.get(key);
      // Keep originals for reconnection; numeric ids may be reused by other screens.
      if (!display) continue;
      try {
        if (record.forceRestore || displayLevelsAreMinimum(await api.get(display.id, record.original.method)))
          await api.set(display.id, record.original);
        this.dimmedDisplays.delete(key);
      } catch (error) {
        errors.push(`Display ${display.id}: ${String(error)}`);
      }
    }
    if (errors.length) throw new Error(errors.join("\n"));
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal;
    this.closing = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.disposal = this.queue.then(async () => {
      this.activity?.release();
      this.activity = undefined;
      this.dimmingRequested = false;
      const errors: string[] = [];
      try { await this.restoreDisabledDisplays(); } catch (error) { errors.push(String(error)); }
      try { await this.restoreBrightness(); } catch (error) { errors.push(String(error)); }
      if (errors.length) {
        // Quit may be cancelled after a restore failure. Keep originals and the
        // recovery shortcut alive so the running app can retry.
        this.closing = false;
        this.disposal = undefined;
        this.error = errors.join("\n");
        this.syncTimer();
        throw new Error(errors.join("\n"));
      }
      if (this.shortcutRegistered) this.recovery?.unregister();
      this.shortcutRegistered = false;
      this.brightness?.dispose?.();
    });
    return this.disposal;
  }
}
