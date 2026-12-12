import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

export interface CloakGeoProfile {
  exitIp?: string | undefined;
  timezone?: string | undefined;
  locale?: string | undefined;
  countryCode?: string | undefined;
}

/** Country ISO-3166-1 alpha-2 -> BCP 47 locale (aligned with CloakBrowser). */
export const COUNTRY_LOCALE_MAP: Record<string, string> = {
  US: "en-US", GB: "en-GB", AU: "en-AU", CA: "en-CA", NZ: "en-NZ",
  IE: "en-IE", ZA: "en-ZA", SG: "en-SG",
  DE: "de-DE", AT: "de-AT", CH: "de-CH",
  FR: "fr-FR", BE: "fr-BE",
  ES: "es-ES", MX: "es-MX", AR: "es-AR", CO: "es-CO", CL: "es-CL",
  BR: "pt-BR", PT: "pt-PT",
  IT: "it-IT", NL: "nl-NL",
  JP: "ja-JP", KR: "ko-KR", CN: "zh-CN", TW: "zh-TW", HK: "zh-HK",
  RU: "ru-RU", UA: "uk-UA", PL: "pl-PL", CZ: "cs-CZ", RO: "ro-RO",
  IL: "he-IL", TR: "tr-TR", SA: "ar-SA", AE: "ar-AE", EG: "ar-EG",
  IN: "hi-IN", ID: "id-ID", PH: "en-PH",
  TH: "th-TH", VN: "vi-VN", MY: "ms-MY",
  SE: "sv-SE", NO: "nb-NO", DK: "da-DK", FI: "fi-FI",
  GR: "el-GR", HU: "hu-HU", BG: "bg-BG",
  SI: "sl-SI", SK: "sk-SK", HR: "hr-HR", RS: "sr-RS", LT: "lt-LT",
  LV: "lv-LV", EE: "et-EE", IS: "is-IS", LU: "fr-LU", MT: "en-MT",
  CY: "el-CY", MD: "ro-MD", BY: "ru-BY", GE: "ka-GE", AL: "sq-AL",
  MK: "mk-MK", BA: "bs-BA", PE: "es-PE", VE: "es-VE", EC: "es-EC",
  UY: "es-UY", CR: "es-CR", DO: "es-DO", GT: "es-GT", BO: "es-BO",
  PY: "es-PY", PK: "en-PK", BD: "bn-BD", LK: "si-LK", KZ: "ru-KZ",
  IR: "fa-IR", IQ: "ar-IQ", JO: "ar-JO", LB: "ar-LB", KW: "ar-KW",
  QA: "ar-QA", OM: "ar-OM", BH: "ar-BH", NG: "en-NG", KE: "en-KE",
  MA: "fr-MA", DZ: "ar-DZ", TN: "ar-TN", GH: "en-GH", MO: "zh-MO",
};

const GEOIP_ENDPOINTS: Array<{
  url: string;
  parse: (data: Record<string, unknown>) => CloakGeoProfile | undefined;
}> = [
  {
    url: "https://ipwho.is/",
    parse(data) {
      if (data.success === false) return undefined;
      const ip = typeof data.ip === "string" ? data.ip.trim() : undefined;
      const countryCode = typeof data.country_code === "string" ? data.country_code.trim().toUpperCase() : undefined;
      const tzObj = data.timezone && typeof data.timezone === "object" ? (data.timezone as { id?: unknown }) : undefined;
      const timezone = typeof tzObj?.id === "string" ? tzObj.id.trim() : undefined;
      if (!timezone && !ip) return undefined;
      return {
        ...(ip ? { exitIp: ip } : {}),
        ...(timezone ? { timezone } : {}),
        ...(countryCode ? { countryCode, locale: COUNTRY_LOCALE_MAP[countryCode] ?? "en-US" } : {}),
      };
    },
  },
  {
    url: "https://ipapi.co/json/",
    parse(data) {
      if (data.error === true) return undefined;
      const ip = typeof data.ip === "string" ? data.ip.trim() : undefined;
      const countryCode = typeof data.country_code === "string" ? data.country_code.trim().toUpperCase() : undefined;
      const timezone = typeof data.timezone === "string" ? data.timezone.trim() : undefined;
      if (!timezone && !ip) return undefined;
      return {
        ...(ip ? { exitIp: ip } : {}),
        ...(timezone ? { timezone } : {}),
        ...(countryCode ? { countryCode, locale: COUNTRY_LOCALE_MAP[countryCode] ?? "en-US" } : {}),
      };
    },
  },
  {
    url: "https://api.ip.sb/geoip",
    parse(data) {
      const ip = typeof data.ip === "string" ? data.ip.trim() : undefined;
      const countryCode = typeof data.country_code === "string" ? data.country_code.trim().toUpperCase() : undefined;
      const timezone = typeof data.timezone === "string" ? data.timezone.trim() : undefined;
      if (!timezone && !ip) return undefined;
      return {
        ...(ip ? { exitIp: ip } : {}),
        ...(timezone ? { timezone } : {}),
        ...(countryCode ? { countryCode, locale: COUNTRY_LOCALE_MAP[countryCode] ?? "en-US" } : {}),
      };
    },
  },
];

function isValidTimezone(tz: string | undefined): tz is string {
  if (!tz || tz.length > 64 || !/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/u.test(tz)) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isPublicIp(ip: string | undefined): ip is string {
  return Boolean(ip && net.isIP(ip) !== 0);
}

/**
 * Fetches JSON from an HTTPS URL, optionally tunnelling through an HTTP proxy
 * (such as Mori's unauthenticated loopback bridge `http://127.0.0.1:<port>`).
 */
export function fetchHttpsJsonViaHttpProxy(
  targetUrl: string,
  httpProxyUrl?: string,
  timeoutMs = 4_000,
): Promise<Record<string, unknown>> {
  const target = new URL(targetUrl);
  if (target.protocol !== "https:") {
    return Promise.reject(new Error("GeoIP endpoint must be HTTPS"));
  }
  const targetPort = Number(target.port) || 443;

  if (!httpProxyUrl) {
    return new Promise((resolve, reject) => {
      const req = https.get(
        target,
        {
          headers: { Accept: "application/json", "User-Agent": "Mori-Desktop" },
          timeout: timeoutMs,
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`HTTP ${res.statusCode ?? "unknown"}`));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          res.on("data", (chunk: Buffer) => {
            total += chunk.length;
            if (total > 64 * 1024) {
              req.destroy(new Error("Response too large"));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => {
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                resolve(parsed as Record<string, unknown>);
              } else {
                reject(new Error("Invalid JSON object"));
              }
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("GeoIP request timed out")));
      req.on("error", reject);
    });
  }

  const proxy = new URL(httpProxyUrl);
  const proxyHost = proxy.hostname.replace(/^\[|\]$/gu, "");
  const proxyPort = Number(proxy.port) || (proxy.protocol === "https:" ? 443 : 80);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, value?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value!);
    };

    const connectReq = http.request({
      host: proxyHost,
      port: proxyPort,
      method: "CONNECT",
      path: `${target.hostname}:${targetPort}`,
      headers: { Host: `${target.hostname}:${targetPort}` },
    });

    const timer = setTimeout(() => {
      connectReq.destroy();
      finish(new Error("GeoIP proxy tunnel timed out"));
    }, timeoutMs);

    connectReq.on("error", (err) => finish(err));
    connectReq.on("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        finish(new Error(`Proxy CONNECT failed (${res.statusCode ?? "unknown"})`));
        return;
      }
      const tlsSocket = tls.connect({
        socket,
        servername: net.isIP(target.hostname) ? undefined : target.hostname,
      });
      tlsSocket.on("error", (err) => {
        tlsSocket.destroy();
        finish(err);
      });
      const innerReq = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method: "GET",
          headers: {
            Host: target.host,
            Accept: "application/json",
            "User-Agent": "Mori-Desktop",
            Connection: "close",
          },
          createConnection: () => tlsSocket,
        },
        (innerRes) => {
          if (innerRes.statusCode !== 200) {
            innerRes.resume();
            tlsSocket.destroy();
            finish(new Error(`HTTP ${innerRes.statusCode ?? "unknown"}`));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          innerRes.on("data", (chunk: Buffer) => {
            total += chunk.length;
            if (total > 64 * 1024) {
              innerReq.destroy();
              tlsSocket.destroy();
              finish(new Error("Response too large"));
              return;
            }
            chunks.push(chunk);
          });
          innerRes.on("end", () => {
            tlsSocket.destroy();
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                finish(null, parsed as Record<string, unknown>);
              } else {
                finish(new Error("Invalid JSON object"));
              }
            } catch (error) {
              finish(error instanceof Error ? error : new Error(String(error)));
            }
          });
        },
      );
      innerReq.on("error", (err) => {
        tlsSocket.destroy();
        finish(err);
      });
      innerReq.end();
    });
    connectReq.end();
  });
}

const GEOIP_CACHE_TTL_MS = 30 * 60_000;

export class CloakGeoResolver {
  private readonly cache = new Map<string, { profile: CloakGeoProfile; expiresAt: number }>();

  constructor(
    private readonly deps: {
      resolveSystemProxyUrl?: (targetUrl: string) => Promise<string | undefined>;
      fetchJson?: typeof fetchHttpsJsonViaHttpProxy;
      timeoutMs?: number;
    } = {},
  ) {}

  async resolve(input: {
    proxyMode: string;
    proxyCacheKey: string;
    httpProxyUrl?: string | undefined;
  }): Promise<CloakGeoProfile | undefined> {
    const cached = this.cache.get(input.proxyCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.profile;
    }

    const fetcher = this.deps.fetchJson ?? fetchHttpsJsonViaHttpProxy;
    const timeoutMs = this.deps.timeoutMs ?? 4_000;

    let effectiveProxyUrl = input.httpProxyUrl;
    if (!effectiveProxyUrl && input.proxyMode === "system" && this.deps.resolveSystemProxyUrl) {
      effectiveProxyUrl = await this.deps.resolveSystemProxyUrl(GEOIP_ENDPOINTS[0]!.url).catch(() => undefined);
    }

    for (const endpoint of GEOIP_ENDPOINTS) {
      try {
        const raw = await fetcher(endpoint.url, effectiveProxyUrl, timeoutMs);
        const parsed = endpoint.parse(raw);
        if (!parsed) continue;
        const normalized: CloakGeoProfile = {
          ...(isPublicIp(parsed.exitIp) ? { exitIp: parsed.exitIp } : {}),
          ...(isValidTimezone(parsed.timezone) ? { timezone: parsed.timezone } : {}),
          ...(parsed.locale ? { locale: parsed.locale } : {}),
          ...(parsed.countryCode ? { countryCode: parsed.countryCode } : {}),
        };
        if (normalized.timezone || normalized.locale || normalized.exitIp) {
          this.cache.set(input.proxyCacheKey, {
            profile: normalized,
            expiresAt: Date.now() + GEOIP_CACHE_TTL_MS,
          });
          return normalized;
        }
      } catch {
        // try next GeoIP provider
      }
    }
    return undefined;
  }
}

export function buildAcceptLanguageHeader(locale: string): string {
  const normalized = locale.trim().replace(/_/gu, "-");
  if (!normalized) return "en-US,en;q=0.9";
  const primary = normalized.split("-")[0]?.toLowerCase() ?? "en";
  if (primary === "en") {
    return normalized.toLowerCase() === "en-us"
      ? "en-US,en;q=0.9"
      : `${normalized},en;q=0.9`;
  }
  return `${normalized},${primary};q=0.9,en-US;q=0.8,en;q=0.7`;
}

export async function resolveGeoProfileWithFetcher(
  fetchJson: (url: string) => Promise<Record<string, unknown>>,
): Promise<CloakGeoProfile | undefined> {
  for (const endpoint of GEOIP_ENDPOINTS) {
    try {
      const raw = await fetchJson(endpoint.url);
      const parsed = endpoint.parse(raw);
      if (!parsed) continue;
      const normalized: CloakGeoProfile = {
        ...(isPublicIp(parsed.exitIp) ? { exitIp: parsed.exitIp } : {}),
        ...(isValidTimezone(parsed.timezone) ? { timezone: parsed.timezone } : {}),
        ...(parsed.locale ? { locale: parsed.locale } : {}),
        ...(parsed.countryCode ? { countryCode: parsed.countryCode } : {}),
      };
      if (normalized.timezone || normalized.locale || normalized.exitIp) {
        return normalized;
      }
    } catch {
      // try next GeoIP provider
    }
  }
  return undefined;
}

/** Parse Electron `session.resolveProxy()` result (e.g. `PROXY 127.0.0.1:7890; DIRECT`) into an HTTP proxy URL. */
export function parseElectronSystemHttpProxy(resolution: string): string | undefined {
  const first = resolution.split(";", 1)[0]?.trim();
  if (!first || first === "DIRECT") return undefined;
  const match = /^(?:PROXY|HTTP|HTTPS)\s+(\S+)$/u.exec(first);
  if (!match?.[1]) return undefined;
  const scheme = first.startsWith("HTTPS") ? "https" : "http";
  return `${scheme}://${match[1]}`;
}
