/**
 * macOS menu-bar ("tray") popover for Mori assistants.
 *
 * This module owns only the native shell: the single Tray, the 360x620
 * popover window, its placement under the tray icon, and the
 * show/hide lifecycle. All conversation state lives behind the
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
  isMoriTraySupportedPlatform,
  type MoriTrayState,
} from "../shared/mori-tray";

export { MORI_TRAY_CHANNELS };

/** Logical (CSS) size of the popover. */
export const MORI_TRAY_WIDTH = 360;
export const MORI_TRAY_HEIGHT = 620;
/** Gap between the bottom of the menu-bar icon and the popover. */
export const MORI_TRAY_GAP = 6;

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

export function moriTrayIconVariant(state: MoriTrayStateLike | undefined): MoriTrayIconVariant {
  if (!state) return "idle";
  return state.unreadThreadIds.length > 0 || state.unreadAssistantIds.length > 0 ? "unread" : "idle";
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
  const height = Math.min(input.height ?? MORI_TRAY_HEIGHT, area.height);
  const centreX = trayBounds.x + trayBounds.width / 2;
  const x = Math.round(Math.max(area.x, Math.min(centreX - width / 2, area.x + area.width - width)));
  const y = Math.round(
    Math.max(area.y, Math.min(trayBounds.y + trayBounds.height + (input.gap ?? MORI_TRAY_GAP), area.y + area.height - height)),
  );
  return { x, y, width, height };
}

/** Fallback placement when the tray icon bounds are unavailable: top-centre of the display. */
export function computeTrayPanelFallbackBounds(display: MoriTrayDisplay): MoriTrayRect {
  const area = display.workArea;
  const width = Math.min(MORI_TRAY_WIDTH, area.width);
  const height = Math.min(MORI_TRAY_HEIGHT, area.height);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y),
    width,
    height,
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
  getBounds(): MoriTrayRect;
  setAlwaysOnTop?(value: boolean, level?: string, relativeLevel?: number): void;
  setVisibleOnAllWorkspaces?(value: boolean, options?: { visibleOnFullScreen?: boolean }): void;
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
  loadIcon(variant: MoriTrayIconVariant): unknown;
  createTray(icon: unknown): MoriTrayLike;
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
}

export class MoriTrayController {
  private tray: MoriTrayLike | undefined;
  private window: MoriTrayWindowLike | undefined;
  private creation: Promise<MoriTrayWindowLike> | undefined;
  /** Desired visibility while a window creation is in flight. */
  private showAfterCreation = false;
  private state: MoriTrayStateLike | undefined;
  private iconVariant: MoriTrayIconVariant | undefined;
  private lastTrayBounds: MoriTrayRect | undefined;
  private sheetOpen = false;
  private blurTimer: ReturnType<typeof setTimeout> | undefined;
  private destroying = false;
  private closed = false;

  constructor(private readonly deps: MoriTrayDeps) {}

  /** Apply a fresh tray state: create/destroy the tray and refresh the unread icon. */
  setState(state: MoriTrayStateLike): void {
    if (this.closed) return;
    this.state = state;
    const variant = moriTrayIconVariant(state);
    if (!shouldShowMoriTray({ platform: this.deps.platform, state })) {
      if (this.tray && !this.tray.isDestroyed()) {
        this.tray.destroy();
      }
      this.tray = undefined;
      this.iconVariant = undefined;
      this.hide();
      return;
    }
    if (!this.tray || this.tray.isDestroyed()) {
      const icon = this.deps.loadIcon(variant);
      const tray = this.deps.createTray(icon);
      this.tray = tray;
      this.iconVariant = variant;
      tray.setToolTip("Mori 助手");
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
    if (variant !== this.iconVariant) {
      this.iconVariant = variant;
      this.tray.setImage(this.deps.loadIcon(variant));
    }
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
      this.positionWindow();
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
    this.positionWindow();
    created.show();
    created.focus();
  }

  hide(): void {
    this.cancelBlurHide();
    if (this.creation) {
      // Blur / hide arriving while the window is still loading must not
      // resurrect it once creation finishes.
      this.showAfterCreation = false;
    }
    if (this.window && !this.window.isDestroyed() && this.window.isVisible()) {
      this.window.hide();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.destroying = true;
    this.showAfterCreation = false;
    this.cancelBlurHide();
    if (this.tray && !this.tray.isDestroyed()) this.tray.destroy();
    this.tray = undefined;
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = undefined;
    this.creation = undefined;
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
      window.hide();
    });
    window.on("closed", () => {
      if (this.window === window) this.window = undefined;
    });
  }

  private positionWindow(): void {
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
      this.window.setBounds(computeTrayPanelBounds({ trayBounds, display }));
    } else {
      const display = this.deps.getDisplayForPoint(this.deps.getCursorPoint());
      this.window.setBounds(computeTrayPanelFallbackBounds(display));
    }
    this.window.setAlwaysOnTop?.(true, "floating", 1);
    this.window.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
  }
}
