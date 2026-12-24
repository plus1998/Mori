import { isBrowserUaBrandHookInstalled } from "./browser-agent-focus";
import type { Session } from "electron";
import type { AccountBrowserPage } from "./account-browser-page";
import { buildAcceptLanguageHeader, resolveGeoProfileWithFetcher } from "./cloakbrowser-geoip";

const SESSION_GEO_CACHE_TTL_MS = 30 * 60_000;
const SESSION_GEO_TIMEOUT_MS = 3_500;

function resolveChromeVersion(): string {
  const version = process.versions?.chrome?.trim();
  return version && /^\d+(?:\.\d+){1,3}$/u.test(version) ? version : "136.0.0.0";
}

function resolvePlatformToken(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return "Windows NT 10.0; Win64; x64";
  if (platform === "darwin") return "Macintosh; Intel Mac OS X 10_15_7";
  return "X11; Linux x86_64";
}

function resolveSecChPlatform(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return '"Windows"';
  if (platform === "darwin") return '"macOS"';
  return '"Linux"';
}

export function buildAccountBrowserUserAgent(
  platform: NodeJS.Platform = process.platform,
  chromeVersion: string = resolveChromeVersion(),
): string {
  return `Mozilla/5.0 (${resolvePlatformToken(platform)}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

export const ACCOUNT_BROWSER_USER_AGENT = buildAccountBrowserUserAgent();

interface SessionLocaleState {
  patched: boolean;
  acceptLanguage?: string;
  resolvedAt?: number;
  inflight?: Promise<void>;
}

const sessionStates = new WeakMap<Session, SessionLocaleState>();

function getSessionState(ses: Session): SessionLocaleState {
  let state = sessionStates.get(ses);
  if (!state) {
    state = { patched: false };
    sessionStates.set(ses, state);
  }
  return state;
}

export function invalidateAccountBrowserLocale(ses: Session): void {
  const state = sessionStates.get(ses);
  if (!state) return;
  delete state.acceptLanguage;
  delete state.resolvedAt;
}

function ensureConsistentBrowserHeaders(ses: Session): void {
  const state = getSessionState(ses);
  if (state.patched) return;
  state.patched = true;

  const secChPlatform = resolveSecChPlatform();

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    let sawAcceptLanguage = false;
    // When the native UA brand hook is active, Chromium natively generates consistent
    // Sec-CH-UA / Sec-CH-UA-Full-Version-List (including the exact GREASE brand and
    // "Google Chrome") across main frames, iframes, workers and HTTP requests.
    // Do not overwrite Sec-CH-UA with a hardcoded GREASE brand that mismatches JS.
    const keepNativeSecCh = isBrowserUaBrandHookInstalled();
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === "user-agent") {
        headers[key] = ACCOUNT_BROWSER_USER_AGENT;
      } else if (!keepNativeSecCh && lower === "sec-ch-ua-platform") {
        headers[key] = secChPlatform;
      } else if (lower === "accept-language" && state.acceptLanguage) {
        headers[key] = state.acceptLanguage;
        sawAcceptLanguage = true;
      }
    }
    if (!sawAcceptLanguage && state.acceptLanguage) {
      headers["Accept-Language"] = state.acceptLanguage;
    }
    callback({ requestHeaders: headers });
  });
}

async function resolveSessionGeoLanguage(ses: Session): Promise<string | undefined> {
  const state = getSessionState(ses);
  if (state.acceptLanguage && state.resolvedAt && Date.now() - state.resolvedAt < SESSION_GEO_CACHE_TTL_MS) {
    return state.acceptLanguage;
  }
  if (!state.inflight) {
    state.inflight = (async () => {
      try {
        if (typeof ses.fetch !== "function") return;
        const profile = await resolveGeoProfileWithFetcher(async (url) => {
          const response = await ses.fetch(url, {
            headers: { Accept: "application/json", "User-Agent": ACCOUNT_BROWSER_USER_AGENT },
            signal: AbortSignal.timeout(SESSION_GEO_TIMEOUT_MS),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = (await response.json()) as unknown;
          if (!data || typeof data !== "object" || Array.isArray(data)) {
            throw new Error("Invalid GeoIP JSON");
          }
          return data as Record<string, unknown>;
        });
        if (profile?.locale) {
          state.acceptLanguage = buildAcceptLanguageHeader(profile.locale);
          state.resolvedAt = Date.now();
          ses.setUserAgent(ACCOUNT_BROWSER_USER_AGENT, state.acceptLanguage);
        }
      } catch {
        // Silent fallback: never block opening the built-in browser if GeoIP is unreachable.
      } finally {
        delete state.inflight;
      }
    })();
  }
  await state.inflight;
  return state.acceptLanguage;
}

/**
 * Align User-Agent, Sec-CH-UA Client Hints, and proxy-matched Accept-Language
 * with the real OS and Chromium version without attaching a persistent CDP debugger.
 */
export async function prepareAccountLoginBrowser(page: AccountBrowserPage): Promise<void> {
  const contents = page.webContents;
  const ses = contents.session;
  ensureConsistentBrowserHeaders(ses);
  const acceptLanguage = await resolveSessionGeoLanguage(ses);
  if (acceptLanguage) {
    contents.setUserAgent(ACCOUNT_BROWSER_USER_AGENT);
    ses.setUserAgent(ACCOUNT_BROWSER_USER_AGENT, acceptLanguage);
  } else {
    contents.setUserAgent(ACCOUNT_BROWSER_USER_AGENT);
  }
}
