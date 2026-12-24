import { createRequire } from "node:module";
import path from "node:path";
import { writeFileSync } from "node:fs";
import type { WebContents } from "electron";
import { browserFocusHookProfile } from "./browser-agent-focus-profile";

interface NativeBrowserHookLibrary {
  library: unknown;
  diagnosticsPath: string;
  libraryPath: string;
  installFocus: () => number;
  uninstallFocus: () => number;
  focusError: () => string;
  blocked: () => number | bigint;
  allowed: () => number | bigint;
  installUaBrand: () => number;
  uninstallUaBrand: () => number;
  uaBrandError: () => string;
  uaMajorHits: () => number | bigint;
  uaFullHits: () => number | bigint;
  installPreferredLangs: () => number;
  uninstallPreferredLangs: () => number;
  preferredLangsError: () => string;
  installNotifPerm: () => number;
  uninstallNotifPerm: () => number;
  notifPermError: () => string;
  notifPermHits: () => number | bigint;
}

let sharedLibrary: NativeBrowserHookLibrary | undefined;
let sharedLoadError: Error | undefined;
let focusInstalled = false;
let focusInstallError: Error | undefined;
let uaBrandInstalled = false;
let preferredLangsInstalled = false;
let notifPermInstalled = false;
let quitHookRegistered = false;

function writeDiagnostics(
  hook: NativeBrowserHookLibrary | undefined,
  diagnosticsPath: string | undefined,
  libraryPath: string | undefined,
  status: string,
  detail?: string,
): void {
  if (!diagnosticsPath) return;
  try {
    writeFileSync(diagnosticsPath, JSON.stringify({
      time: new Date().toISOString(), status, detail, electron: process.versions.electron,
      platform: process.platform, arch: process.arch, libraryPath,
      blocked: hook && focusInstalled ? String(hook.blocked()) : undefined,
      allowed: hook && focusInstalled ? String(hook.allowed()) : undefined,
      uaBrandInstalled,
      uaMajorHits: hook && uaBrandInstalled ? String(hook.uaMajorHits()) : undefined,
      uaFullHits: hook && uaBrandInstalled ? String(hook.uaFullHits()) : undefined,
    }, null, 2));
  } catch (error) {
    console.error(`[browser-focus-hook] diagnostic write failed: ${String(error)}`);
  }
}

function loadNativeBrowserHookLibrary(): NativeBrowserHookLibrary {
  if (sharedLibrary) return sharedLibrary;
  if (sharedLoadError) throw sharedLoadError;
  try {
    const profile = browserFocusHookProfile(process.platform, process.arch, process.versions.electron);
    const require = createRequire(import.meta.url);
    const { app } = require("electron") as typeof import("electron");
    const koffi = require("koffi") as typeof import("koffi");
    const diagnosticsPath = path.join(app.getPath("userData"), "browser-focus-hook.json");
    const libraryPath = path.join(app.getAppPath(), "dist/native/browser-focus-hook", profile.target, profile.library)
      .replace(/\.asar(?=[/\\])/, ".asar.unpacked");
    // Pin the library for process lifetime: its replacement functions must never be unloaded.
    const library = koffi.load(libraryPath);
    const hook: NativeBrowserHookLibrary = {
      library,
      diagnosticsPath,
      libraryPath,
      installFocus: library.func("int mori_browser_focus_install()"),
      uninstallFocus: library.func("int mori_browser_focus_uninstall()"),
      focusError: library.func("const char *mori_browser_focus_error()"),
      blocked: library.func("uint64_t mori_browser_focus_blocked()"),
      allowed: library.func("uint64_t mori_browser_focus_allowed()"),
      installUaBrand: library.func("int mori_browser_ua_brand_install()"),
      uninstallUaBrand: library.func("int mori_browser_ua_brand_uninstall()"),
      uaBrandError: library.func("const char *mori_browser_ua_brand_error()"),
      uaMajorHits: library.func("uint64_t mori_browser_ua_brand_major_hits()"),
      uaFullHits: library.func("uint64_t mori_browser_ua_brand_full_hits()"),
      installPreferredLangs: library.func("int mori_browser_preferred_langs_install()"),
      uninstallPreferredLangs: library.func("int mori_browser_preferred_langs_uninstall()"),
      preferredLangsError: library.func("const char *mori_browser_preferred_langs_error()"),
      installNotifPerm: library.func("int mori_browser_notif_perm_install()"),
      uninstallNotifPerm: library.func("int mori_browser_notif_perm_uninstall()"),
      notifPermError: library.func("const char *mori_browser_notif_perm_error()"),
      notifPermHits: library.func("uint64_t mori_browser_notif_perm_hits()"),
    };
    sharedLibrary = hook;
    if (!quitHookRegistered) {
      quitHookRegistered = true;
      app.once("will-quit", () => {
        if (notifPermInstalled && hook.uninstallNotifPerm() !== 0) {
          console.error(`[browser-notif-perm-hook] ${hook.notifPermError()}`);
        } else {
          notifPermInstalled = false;
        }
        if (preferredLangsInstalled && hook.uninstallPreferredLangs() !== 0) {
          console.error(`[browser-lang-hook] ${hook.preferredLangsError()}`);
        } else {
          preferredLangsInstalled = false;
        }
        if (uaBrandInstalled && hook.uninstallUaBrand() !== 0) {
          console.error(`[browser-ua-hook] ${hook.uaBrandError()}`);
        } else {
          uaBrandInstalled = false;
        }
        if (focusInstalled) {
          if (hook.uninstallFocus() !== 0) {
            console.error(`[browser-focus-hook] ${hook.focusError()}`);
            writeDiagnostics(hook, hook.diagnosticsPath, hook.libraryPath, "uninstall-failed", hook.focusError());
          } else {
            focusInstalled = false;
            writeDiagnostics(hook, hook.diagnosticsPath, hook.libraryPath, "uninstalled");
          }
        }
      });
    }
    return hook;
  } catch (error) {
    sharedLoadError = error instanceof Error ? error : new Error(String(error));
    throw sharedLoadError;
  }
}

export function installBrowserUaBrandHook(): { ok: true } | { ok: false; reason: string } {
  if (uaBrandInstalled) return { ok: true };
  try {
    const hook = loadNativeBrowserHookLibrary();
    if (hook.installUaBrand() !== 0) {
      const reason = hook.uaBrandError() || "mori_browser_ua_brand_install failed";
      return { ok: false, reason };
    }
    uaBrandInstalled = true;
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export function isBrowserUaBrandHookInstalled(): boolean {
  return uaBrandInstalled;
}

export function installBrowserPreferredLangsHook(): { ok: true } | { ok: false; reason: string } {
  if (preferredLangsInstalled) return { ok: true };
  try {
    const hook = loadNativeBrowserHookLibrary();
    if (hook.installPreferredLangs() !== 0) {
      const reason = hook.preferredLangsError() || "mori_browser_preferred_langs_install failed";
      return { ok: false, reason };
    }
    preferredLangsInstalled = true;
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export function installBrowserNotifPermHook(): { ok: true } | { ok: false; reason: string } {
  if (notifPermInstalled) return { ok: true };
  try {
    const hook = loadNativeBrowserHookLibrary();
    if (hook.installNotifPerm() !== 0) {
      const reason = hook.notifPermError() || "mori_browser_notif_perm_install failed";
      return { ok: false, reason };
    }
    notifPermInstalled = true;
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function loadFocusHook(): NativeBrowserHookLibrary {
  if (focusInstalled && sharedLibrary) return sharedLibrary;
  if (focusInstallError) throw focusInstallError;
  let hook: NativeBrowserHookLibrary | undefined;
  try {
    hook = loadNativeBrowserHookLibrary();
    writeDiagnostics(hook, hook.diagnosticsPath, hook.libraryPath, "installing");
    if (hook.installFocus() !== 0) throw new Error(hook.focusError());
    focusInstalled = true;
    writeDiagnostics(hook, hook.diagnosticsPath, hook.libraryPath, "installed");
    const timer = process.env.MORI_BROWSER_FOCUS_DIAGNOSTICS === "1"
      ? setInterval(() => writeDiagnostics(hook, hook!.diagnosticsPath, hook!.libraryPath, "installed"), 5000) : undefined;
    timer?.unref();
    return hook;
  } catch (error) {
    focusInstallError = new Error(`无法启用 Agent 点击焦点隔离，已阻止原生点击：${error instanceof Error ? error.message : String(error)}`);
    writeDiagnostics(hook, hook?.diagnosticsPath, hook?.libraryPath, "failed", focusInstallError.message);
    throw focusInstallError;
  }
}

/** Installed lazily by the Agent proxy; native event provenance controls each focus decision. */
export function submitBrowserAgentPointer<T>(wc: WebContents, submit: () => T): T {
  if (wc.isDestroyed() || wc.getType() !== "webview") throw new Error("Agent input requires a live webview guest");
  // Native event provenance, not Promise lifetime, decides whether focus propagates.
  loadFocusHook();
  return submit();
}
