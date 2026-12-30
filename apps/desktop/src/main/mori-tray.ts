/**
 * macOS menu-bar ("tray") popover for Mori assistants.
 *
 * This module owns only the native shell: the single Tray, the compact
 * (340x126) popover window that grows downward to 340x640 when expanded,
 * its placement under the tray icon, and the show/hide lifecycle. All conversation state lives behind the
 * `mori-tray:*` IPC contract implemented by the assistant manager; the
 * renderer in `?mori=tray` mode talks to that contract directly.
 *
 * The controller is deliberately Electron-free at runtime: every native
 * object is injected through structural interfaces so the race, blur and
 * dialog guards can be unit-tested with fakes. The Electron adapter
 * (BrowserWindow / Tray / screen / Menu) lives in `main/index.ts`.
 * Channel names come from `shared/mori-tray.ts` (MORI_TRAY_CHANNELS).
 */

import {
  MORI_TRAY_CHANNELS,
  MORI_TRAY_WIDTH,
  MORI_TRAY_COMPACT_HEIGHT,
  MORI_TRAY_EXPANDED_HEIGHT,
  isMoriTraySupportedPlatform,
  type MoriTrayState,
} from "../shared/mori-tray";

export { MORI_TRAY_CHANNELS, MORI_TRAY_WIDTH, MORI_TRAY_COMPACT_HEIGHT, MORI_TRAY_EXPANDED_HEIGHT };

/** Gap between the bottom of the menu-bar icon and the popover. */
export const MORI_TRAY_GAP = 6;
/** Height animation duration / frame interval for expand/collapse transitions. */
export const MORI_TRAY_ANIMATION_DURATION_MS = 200;
export const MORI_TRAY_ANIMATION_FRAME_MS = 16;

export function trayHeightForExpanded(expanded: boolean): number {
  return expanded ? MORI_TRAY_EXPANDED_HEIGHT : MORI_TRAY_COMPACT_HEIGHT;
}

/** Ease-out interpolation between two heights; progress is clamped to [0, 1]. */
export function interpolateTrayHeight(fromHeight: number, toHeight: number, progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress));
  const eased = 1 - Math.pow(1 - clamped, 3);
  return Math.round(fromHeight + (toHeight - fromHeight) * eased);
}

/** Validate the `set-expanded` IPC argument. Only a real boolean is accepted. */
export function assertMoriTrayExpandedArg(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("菜单栏小窗展开参数无效。");
  return value;
}

export interface MoriTrayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MoriTrayDisplay {
  /** Usable area below the menu bar (Electron `workArea`). */
  workArea: MoriTrayRect;
}

/** Structural subset of the shared MoriTrayState the native shell needs. */
export type MoriTrayStateLike = MoriTrayState;

export type MoriTrayIconVariant = "idle" | "unread";

/** The tray exists only on macOS, only when the global switch is on and at least one assistant is enabled. */
export function shouldShowMoriTray(input: {
  platform: string;
  state: MoriTrayStateLike | undefined;
}): boolean {
  return (
    isMoriTraySupportedPlatform(input.platform) &&
    input.state?.enabled === true &&
    input.state.assistants.length > 0
  );
}

export function moriTrayUnreadCount(state: MoriTrayStateLike | undefined): number {
  if (!state) return 0;
  return state.unreadThreadIds.length || state.unreadAssistantIds.length;
}

export function moriTrayIconVariant(state: MoriTrayStateLike | undefined): MoriTrayIconVariant {
  return moriTrayUnreadCount(state) > 0 ? "unread" : "idle";
}

function moriTrayIconKey(variant: MoriTrayIconVariant, unreadCount: number): string {
  if (variant === "idle" || unreadCount <= 0) return "idle";
  return `unread:${Math.min(unreadCount, 10)}`;
}

/**
 * Place the popover directly under the tray icon, centred on it, clamped
 * inside the display's work area. The panel is shrunk (never stretched)
 * when the work area is smaller than the requested size, and its origin
 * is pulled back so the whole panel stays visible on the display that
 * owns the icon — including displays with negative origins.
 */
export function computeTrayPanelBounds(input: {
  trayBounds: MoriTrayRect;
  display: MoriTrayDisplay;
  width?: number;
  height?: number;
  gap?: number;
}): MoriTrayRect {
  const { trayBounds } = input;
  const area = input.display.workArea;
  const width = Math.min(input.width ?? MORI_TRAY_WIDTH, area.width);
  const height = Math.min(input.height ?? MORI_TRAY_COMPACT_HEIGHT, area.height);
  const centreX = trayBounds.x + trayBounds.width / 2;
  const x = Math.round(Math.max(area.x, Math.min(centreX - width / 2, area.x + area.width - width)));
  const y = Math.round(
    Math.max(area.y, Math.min(trayBounds.y + trayBounds.height + (input.gap ?? MORI_TRAY_GAP), area.y + area.height - height)),
  );
  return { x, y, width, height };
}

/** Fallback placement when the tray icon bounds are unavailable: top-centre of the display. */
export function computeTrayPanelFallbackBounds(display: MoriTrayDisplay, height: number = MORI_TRAY_COMPACT_HEIGHT): MoriTrayRect {
  const area = display.workArea;
  const width = Math.min(MORI_TRAY_WIDTH, area.width);
  const clampedHeight = Math.min(height, area.height);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y),
    width,
    height: clampedHeight,
  };
}

export interface MoriTrayWindowLike {
  on(event: "blur" | "focus" | "close" | "closed" | "show" | "hide" | "sheet-begin" | "sheet-end", listener: (...args: never[]) => void): unknown;
  isDestroyed(): boolean;
  isVisible(): boolean;
  isFocused(): boolean;
  show(): void;
  hide(): void;
  focus(): void;
  destroy(): void;
  setBounds(bounds: MoriTrayRect): void;
  setTitle?(title: string): void;
  getBounds(): MoriTrayRect;
  setAlwaysOnTop?(value: boolean, level?: string, relativeLevel?: number): void;
  setVisibleOnAllWorkspaces?(value: boolean, options?: { visibleOnFullScreen?: boolean; skipTransformProcessType?: boolean }): void;
}

export interface MoriTrayLike {
  on(event: "click" | "right-click", listener: () => void): unknown;
  setImage(image: unknown): void;
  setToolTip(tooltip: string): void;
  getBounds(): MoriTrayRect;
  popUpContextMenu(menu: unknown): void;
  destroy(): void;
  isDestroyed(): boolean;
}

export interface MoriTrayDeps {
  platform: string;
  /** Opaque icon token produced by `loadIcon` (a NativeImage in production). */
  loadIcon(variant: MoriTrayIconVariant, unreadCount: number): unknown;
  createTray(icon: unknown): MoriTrayLike;
  assistantLabel?(): string;
  /** Build the right-click menu on demand. Never use Tray.setContextMenu on macOS: it intercepts left clicks (electron/electron#2830). */
  buildContextMenu(handlers: { showMain(): Promise<void>; quit(): void }): unknown;
  /** Create and load the popover window (`?mori=tray`). Events are bound by the controller. */
  createWindow(): Promise<MoriTrayWindowLike>;
  getDisplayForPoint(point: { x: number; y: number }): MoriTrayDisplay;
  getCursorPoint(): { x: number; y: number };
  showMain(): Promise<void>;
  quit(): void;
  reportError(error: unknown): void;
  /** Grace period after blur (or sheet-end) before hiding, so focus returning with a closing sheet cancels the hide. */
  blurHideDelayMs?: number;
  /** Expand/collapse animation duration in ms (0 = instant). Defaults to MORI_TRAY_ANIMATION_DURATION_MS. */
  animationDurationMs?: number;
  /** Expand/collapse animation frame interval in ms. Defaults to MORI_TRAY_ANIMATION_FRAME_MS. */
  animationFrameMs?: number;
}

export class MoriTrayController {
  private tray: MoriTrayLike | undefined;
  private window: MoriTrayWindowLike | undefined;
  private creation: Promise<MoriTrayWindowLike> | undefined;
  /** Desired visibility while a window creation is in flight. */
  private showAfterCreation = false;
  private state: MoriTrayStateLike | undefined;
  private iconKey: string | undefined;
  private lastTrayBounds: MoriTrayRect | undefined;
  private sheetOpen = false;
  private blurTimer: ReturnType<typeof setTimeout> | undefined;
  private destroying = false;
  private closed = false;
  /** Target expanded state. Reset to compact on every hide/show so a reopen never flashes the large window. */
  private expanded = false;
  private animation: {
    timer: ReturnType<typeof setInterval>;
    reject(error: Error): void;
  } | undefined;

  constructor(private readonly deps: MoriTrayDeps) {}

  /** The live popover window, if any. Used by the IPC layer to admit only this window. */
  get currentWindow(): MoriTrayWindowLike | undefined {
    return this.window && !this.window.isDestroyed() ? this.window : undefined;
  }

  get isPanelExpanded(): boolean {
    return this.expanded;
  }

  /** Apply a fresh tray state: create/destroy the tray and refresh the unread icon. */
  setState(state: MoriTrayStateLike): void {
    if (this.closed) return;
    this.state = state;
    const unreadCount = moriTrayUnreadCount(state);
    const variant = moriTrayIconVariant(state);
    const nextIconKey = moriTrayIconKey(variant, unreadCount);
    if (!shouldShowMoriTray({ platform: this.deps.platform, state })) {
      if (this.tray && !this.tray.isDestroyed()) {
        this.tray.destroy();
      }
      this.tray = undefined;
      this.iconKey = undefined;
      this.hide();
      return;
    }
    if (!this.tray || this.tray.isDestroyed()) {
      const icon = this.deps.loadIcon(variant, unreadCount);
      const tray = this.deps.createTray(icon);
      this.tray = tray;
      this.iconKey = nextIconKey;
      tray.setToolTip(this.deps.assistantLabel?.() ?? "Mori Assistant");
      tray.on("click", () => {
        void this.toggle().catch(this.deps.reportError);
      });
      tray.on("right-click", () => {
        if (this.tray !== tray || tray.isDestroyed()) return;
        tray.popUpContextMenu(
          this.deps.buildContextMenu({
            showMain: () => this.deps.showMain().catch(this.deps.reportError),
            quit: () => this.deps.quit(),
          }),
        );
      });
      return;
    }
    if (nextIconKey !== this.iconKey) {
      this.iconKey = nextIconKey;
      this.tray.setImage(this.deps.loadIcon(variant, unreadCount));
    }
  }

  /** Refresh only user-facing native copy, not tray visibility or state. */
  refreshLocale(): void {
    const title = this.deps.assistantLabel?.() ?? "Mori Assistant";
    if (this.tray && !this.tray.isDestroyed()) this.tray.setToolTip(title);
    if (this.window && !this.window.isDestroyed()) this.window.setTitle?.(title);
  }

  /** Re-render the current tray icon (e.g. when macOS switches between light and dark mode). */
  refreshIcon(): void {
    if (this.closed || !this.tray || this.tray.isDestroyed() || !this.state) return;
    const unreadCount = moriTrayUnreadCount(this.state);
    const variant = moriTrayIconVariant(this.state);
    this.iconKey = moriTrayIconKey(variant, unreadCount);
    this.tray.setImage(this.deps.loadIcon(variant, unreadCount));
  }

  get isTrayVisible(): boolean {
    return !!this.tray && !this.tray.isDestroyed();
  }

  get isPanelVisible(): boolean {
    return !!this.window && !this.window.isDestroyed() && this.window.isVisible();
  }

  async toggle(): Promise<void> {
    if (this.closed || !this.isTrayVisible) return;
    if (this.creation) {
      // A click during async creation flips the pending intent instead of
      // racing a second creation: first click opens, second click cancels.
      this.showAfterCreation = !this.showAfterCreation;
      return;
    }
    if (this.isPanelVisible) this.hide();
    else await this.show();
  }

  async show(): Promise<void> {
    if (this.closed || !this.isTrayVisible) return;
    if (this.window && !this.window.isDestroyed()) {
      this.cancelAnimation("菜单栏小窗已重新打开。");
      this.expanded = false;
      this.positionWindow(MORI_TRAY_COMPACT_HEIGHT);
      this.window.show();
      this.window.focus();
      return;
    }
    if (this.creation) {
      this.showAfterCreation = true;
      await this.creation;
      return;
    }
    this.showAfterCreation = true;
    this.creation = this.deps.createWindow();
    let created: MoriTrayWindowLike;
    try {
      created = await this.creation;
    } catch (error) {
      this.creation = undefined;
      this.showAfterCreation = false;
      throw error;
    }
    this.creation = undefined;
    if (this.closed || this.destroying) {
      // close() ran while the window was still loading: destroy the late
      // window instead of leaking it unbound and hidden.
      if (!created.isDestroyed()) created.destroy();
      return;
    }
    if (created.isDestroyed()) return;
    this.window = created;
    this.bindWindow(created);
    if (!this.showAfterCreation) return;
    this.expanded = false;
    this.positionWindow(MORI_TRAY_COMPACT_HEIGHT);
    created.show();
    created.focus();
  }

  /**
   * Animate the popover between the compact and expanded heights, keeping
   * x, y and width fixed and growing downward. Resolves only once the final
   * bounds are applied, so the renderer may mark the thread read against the
   * settled size. A newer request, hide, close or destroy cancels the
   * in-flight animation and rejects its promise; a bare blur only starts
   * the delayed hide, so an animation that stays visible runs to completion.
   */
  async setExpanded(expanded: boolean): Promise<void> {
    if (this.closed || this.destroying) throw new Error("菜单栏小窗已关闭。");
    const win = this.window;
    if (!win || win.isDestroyed()) throw new Error("菜单栏小窗不可用。");
    if (!win.isVisible()) throw new Error("菜单栏小窗已隐藏。");
    this.cancelAnimation("菜单栏小窗尺寸动画已取消。");
    this.expanded = expanded;
    const current = win.getBounds();
    const target = this.targetHeightFor(win, expanded);
    if (current.height === target) return;
    const duration = this.deps.animationDurationMs ?? MORI_TRAY_ANIMATION_DURATION_MS;
    if (duration <= 0) {
      win.setBounds({ ...current, height: target });
      return;
    }
    const anchor = { x: current.x, y: current.y, width: current.width };
    const frameMs = Math.max(1, this.deps.animationFrameMs ?? MORI_TRAY_ANIMATION_FRAME_MS);
    const startedAt = performance.now();
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: Error): void => {
        if (this.animation?.timer !== timer) return;
        this.animation = undefined;
        clearInterval(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setInterval(() => {
        if (this.animation?.timer !== timer || this.window !== win || win.isDestroyed()) {
          // Superseded or gone: terminate the promise instead of hanging.
          if (this.animation?.timer === timer) {
            this.animation = undefined;
            clearInterval(timer);
            reject(new Error("菜单栏小窗尺寸动画已取消。"));
          }
          return;
        }
        try {
          const progress = Math.min(1, (performance.now() - startedAt) / duration);
          win.setBounds({ ...anchor, height: interpolateTrayHeight(current.height, target, progress) });
          if (progress >= 1) finish();
        } catch (error) {
          // A native setBounds failure must not escape as an uncaught
          // exception or leave the caller awaiting forever.
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      }, frameMs);
      this.animation = { timer, reject };
    });
  }

  hide(): void {
    this.cancelBlurHide();
    if (this.creation) {
      // Blur / hide arriving while the window is still loading must not
      // resurrect it once creation finishes.
      this.showAfterCreation = false;
    }
    const win = this.window;
    if (win && !win.isDestroyed()) {
      this.cancelAnimation("菜单栏小窗已隐藏。");
      this.expanded = false;
      if (win.isVisible()) {
        win.hide();
      }
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.destroying = true;
    this.showAfterCreation = false;
    this.cancelBlurHide();
    this.cancelAnimation("菜单栏小窗已关闭。");
    this.expanded = false;
    if (this.tray && !this.tray.isDestroyed()) this.tray.destroy();
    this.tray = undefined;
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = undefined;
    this.creation = undefined;
  }

  private cancelAnimation(reason: string): void {
    const animation = this.animation;
    if (!animation) return;
    this.animation = undefined;
    clearInterval(animation.timer);
    animation.reject(new Error(reason));
  }

  /** Height for `expanded`, clamped so the panel never extends past the owning display's work area. */
  private targetHeightFor(win: MoriTrayWindowLike, expanded: boolean): number {
    const bounds = win.getBounds();
    const display = this.deps.getDisplayForPoint({
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    });
    const area = display.workArea;
    const available = area.y + area.height - bounds.y;
    return Math.max(1, Math.min(trayHeightForExpanded(expanded), available));
  }

  /** Apply the height for `expanded` immediately, keeping the current x, y and width. */
  private snapToHeight(win: MoriTrayWindowLike, expanded: boolean): void {
    const bounds = win.getBounds();
    win.setBounds({ ...bounds, height: this.targetHeightFor(win, expanded) });
  }

  private cancelBlurHide(): void {
    if (this.blurTimer) {
      clearTimeout(this.blurTimer);
      this.blurTimer = undefined;
    }
  }

  private scheduleBlurHide(window: MoriTrayWindowLike): void {
    if (this.blurTimer) return;
    this.blurTimer = setTimeout(() => {
      this.blurTimer = undefined;
      // Focus may have returned before the timer fired (e.g. focus event
      // preceding sheet-end); never hide a focused window.
      if (this.window === window && !window.isDestroyed() && window.isVisible() && !this.sheetOpen && !window.isFocused()) {
        this.cancelAnimation("菜单栏小窗已隐藏。");
        this.expanded = false;
        window.hide();
      }
    }, this.deps.blurHideDelayMs ?? 100);
  }

  private bindWindow(window: MoriTrayWindowLike): void {
    window.on("blur", () => {
      // A blur that arrives after a programmatic hide (toggle / hide IPC)
      // sees an already-hidden window and is a no-op. A blur caused by a
      // native file picker is handled by sheet-begin/sheet-end below; the
      // grace period only covers focus theft without a sheet.
      if (this.window !== window || window.isDestroyed() || !window.isVisible() || this.sheetOpen) return;
      // Blur only starts the delayed hide. If focus returns (e.g. a file
      // picker sheet closes) the window stays visible and any in-flight
      // resize runs to completion; only an actual hide cancels it.
      this.scheduleBlurHide(window);
    });
    window.on("focus", () => this.cancelBlurHide());
    // macOS file pickers are AXSheets: they steal focus for as long as the
    // user takes, so a fixed grace period cannot protect the popover.
    // sheet-begin cancels any pending hide; sheet-end re-arms it only when
    // the window is not already focused (focus may precede sheet-end).
    window.on("sheet-begin", () => {
      this.sheetOpen = true;
      this.cancelBlurHide();
    });
    window.on("sheet-end", () => {
      this.sheetOpen = false;
      if (this.window === window && !window.isDestroyed() && window.isVisible() && !window.isFocused()) {
        this.scheduleBlurHide(window);
      }
    });
    window.on("close", (event) => {
      // Keep the loaded window alive; closing only hides it. Real teardown
      // goes through close(), which sets `destroying` first.
      if (this.destroying) return;
      const closeEvent = event as { preventDefault?: () => void } | undefined;
      closeEvent?.preventDefault?.();
      this.cancelAnimation("菜单栏小窗已关闭。");
      this.expanded = false;
      window.hide();
    });
    // A hide that bypasses the controller (system / OS) must still cancel
    // any in-flight resize and reset to compact so a reopen never flashes
    // the large window.
    window.on("hide", () => {
      if (this.window !== window || window.isDestroyed()) return;
      this.cancelBlurHide();
      this.cancelAnimation("菜单栏小窗已隐藏。");
      this.expanded = false;
      try {
        this.snapToHeight(window, false);
      } catch (error) {
        this.deps.reportError(error);
      }
    });
    window.on("closed", () => {
      if (this.window === window) {
        this.cancelAnimation("菜单栏小窗已销毁。");
        this.expanded = false;
        this.window = undefined;
      }
    });
  }

  private positionWindow(height: number = MORI_TRAY_COMPACT_HEIGHT): void {
    if (!this.window || this.window.isDestroyed()) return;
    let trayBounds: MoriTrayRect | undefined;
    if (this.tray && !this.tray.isDestroyed()) {
      try {
        trayBounds = this.tray.getBounds();
      } catch {
        trayBounds = undefined;
      }
    }
    trayBounds ??= this.lastTrayBounds;
    if (trayBounds) {
      this.lastTrayBounds = trayBounds;
      const display = this.deps.getDisplayForPoint({
        x: Math.round(trayBounds.x + trayBounds.width / 2),
        y: Math.round(trayBounds.y + trayBounds.height / 2),
      });
      this.window.setBounds(computeTrayPanelBounds({ trayBounds, display, height }));
    } else {
      const display = this.deps.getDisplayForPoint(this.deps.getCursorPoint());
      this.window.setBounds(computeTrayPanelFallbackBounds(display, height));
    }
    this.window.setAlwaysOnTop?.(true, "floating", 1);
    // Electron on macOS otherwise hides the entire application Dock tile when
    // a fullscreen auxiliary window is positioned. Preserve the app activation policy.
    this.window.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
}
