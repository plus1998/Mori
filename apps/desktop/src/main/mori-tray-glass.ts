/**
 * macOS 26+ Liquid Glass backdrop for the Mori menu-bar popover.
 *
 * Call synchronously after the popover BrowserWindow is created and before
 * `loadURL`/`loadFile`. Returns `true` only when a real NSGlassEffectView
 * was mounted behind the WebContents view; the caller may then keep the
 * window's transparent background. Returns `false` on non-macOS and on
 * macOS < 26, where the popover keeps its existing opaque styling. On
 * macOS 26+ a load or mount failure throws instead of pretending success.
 *
 * The native side lives in `native/mori-tray-glass.m` (built by
 * `scripts/build-mori-tray-glass.mjs`, unpacked from asar like
 * mac-window-frame-fix). No new dependency: koffi is already packaged.
 */

import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";

export const MORI_TRAY_GLASS_MIN_MACOS_MAJOR = 26;
/** Corner radius of the glass, in points. */
export const MORI_TRAY_GLASS_CORNER_RADIUS = 28;

let binding:
  | {
      library: unknown;
      install: (handle: Buffer) => string | null;
    }
  | undefined;

export function parseMacOSMajorVersion(version: string | undefined): number | undefined {
  const match = /^(\d+)(?:\.|$)/.exec(version?.trim() ?? "");
  return match ? Number(match[1]) : undefined;
}

/** Darwin kernel major >= 25 corresponds to macOS 26 (Tahoe). */
export function darwinReleaseImpliesMacOS26(release: string | undefined): boolean {
  const major = parseMacOSMajorVersion(release);
  return major !== undefined && major >= 25;
}

export function isMoriTrayGlassSupported(input: {
  platform: string;
  macOSVersion?: string | undefined;
  darwinRelease?: string;
}): boolean {
  if (input.platform !== "darwin") return false;
  const major = parseMacOSMajorVersion(input.macOSVersion);
  if (major !== undefined) return major >= MORI_TRAY_GLASS_MIN_MACOS_MAJOR;
  return darwinReleaseImpliesMacOS26(input.darwinRelease);
}

function resolveMacOSVersion(): string | undefined {
  try {
    const version = (process as NodeJS.Process & { getSystemVersion?: () => string }).getSystemVersion?.();
    if (typeof version === "string" && version) return version;
  } catch {
    // Fall through to the Darwin release mapping below.
  }
  return undefined;
}

export function installMoriTrayGlass(window: BrowserWindow): boolean {
  if (process.platform !== "darwin") return false;
  if (
    !isMoriTrayGlassSupported({
      platform: process.platform,
      macOSVersion: resolveMacOSVersion(),
      darwinRelease: os.release(),
    })
  ) {
    return false;
  }
  // macOS 26+: from here on, failures are real errors.
  if (!binding) {
    const require = createRequire(import.meta.url);
    const koffi = require("koffi") as typeof import("koffi");
    const { app } = require("electron") as typeof import("electron");
    const filename = path
      .join(app.getAppPath(), "dist/native/mori-tray-glass.dylib")
      .replace(/\.asar(?=[/\\])/, ".asar.unpacked");
    // The Objective-C view keeps pointing into this library for the process lifetime.
    const library = koffi.load(filename);
    const install = library.func("const char *mori_tray_glass_install(void *)");
    binding = {
      library,
      install: (handle) => install(koffi.decode(handle, "void *")),
    };
  }
  const error = binding.install(window.getNativeWindowHandle());
  if (error) throw new Error(error);
  return true;
}
