import { expect, test } from "bun:test";
import { AppMessage, formatIpcInvokeError } from "../src/renderer/AppMessage";
import { FeedErrorCard } from "../src/renderer/FeedErrorCard";
import { getUserFacingError, formatUserFacingError, redactErrorDetails } from "../src/renderer/user-facing-error";
import { UserFacingErrorText } from "../src/renderer/UserFacingErrorText";
import { userFacingErrorTranslations } from "../src/shared/user-facing-error-i18n";
import { renderLocalized } from "./i18n-test";

const t = (locale: "zh-CN" | "en-US") => (key: string) =>
  userFacingErrorTranslations[locale][key as keyof typeof userFacingErrorTranslations["zh-CN"]] ?? key;
const wrapper = (detail: string) => `Error: Error invoking remote method 'codex-model-catalog:refresh': Error: ${detail}`;
const proxy = wrapper("net::ERR_PROXY_CONNECTION_FAILED");

test("the actual Electron proxy error has localized actionable copy, not an IPC wrapper", () => {
  for (const locale of ["zh-CN", "en-US"] as const) {
    const result = getUserFacingError(proxy, { translate: t(locale) });
    expect(result.category).toBe("proxy");
    expect(result.message).toBe(t(locale)("userError.proxy"));
    expect(result.message).not.toMatch(/ERR_PROXY|codex-model-catalog|remote method/);
    expect(result.detail).toBe("net::ERR_PROXY_CONNECTION_FAILED");
  }
});

test("specific transport failures, account states and partial failures remain distinguishable", () => {
  const examples = {
    "net::ERR_TUNNEL_CONNECTION_FAILED": "proxy",
    "HTTP 407": "proxyAuth",
    "ENETUNREACH": "offline",
    "getaddrinfo ENOTFOUND service.invalid": "dns",
    "net::ERR_CERT_AUTHORITY_INVALID": "tls",
    "UND_ERR_HEADERS_TIMEOUT": "timeout",
    "HTTP 401": "auth",
    "not signed in": "auth",
    "HTTP 403": "permission",
    "HTTP 429": "rateLimit",
    "insufficient_quota": "quota",
    "HTTP 503": "overloaded",
    "model_not_found": "notFound",
    "HTTP 400": "badRequest",
    "net::ERR_ABORTED": "cancelled",
    "ENOENT: no such file": "storage",
    "ENOSPC": "disk",
    "No handler registered for 'some:channel'": "desktop",
    "TypeError: Cannot read properties of undefined (reading 'id')": "unknown",
  } as const;
  for (const [error, category] of Object.entries(examples)) {
    const result = getUserFacingError(wrapper(error), { translate: t("en-US") });
    expect(result.category).toBe(category);
    expect(result.message).toBe(t("en-US")(`userError.${category}`));
  }
  expect(getUserFacingError(new Error("fetch failed", { cause: Object.assign(new Error("socket disconnected"), { code: "ECONNRESET" }) })).category).toBe("network");
  expect(getUserFacingError(new Error("fetch failed", { cause: Object.assign(new Error("handshake"), { code: "CERT_HAS_EXPIRED" }) })).category).toBe("tls");
});

test("credentials are not retained in displayed or expanded diagnostic text", () => {
  const synthetic = wrapper("net::ERR_PROXY_CONNECTION_FAILED https://alice:secret1@example.invalid/token123?secret=secret2#secret3 Authorization: Bearer authFake; API_key=keyFixture sk-fakeCredential123 customDraft Cookie: session=unknown-private; csrf=privateCsrf");
  const result = getUserFacingError(synthetic, { translate: t("zh-CN"), draftSecrets: ["customDraft"] });
  expect(result.category).toBe("proxy");
  const presentation = JSON.stringify(result);
  expect(presentation).not.toMatch(/alice|secret1|secret2|secret3|token123|authFake|keyFixture|fakeCredential123|customDraft|unknown-private|privateCsrf/);
  expect(presentation).toContain("example.invalid");
  expect(redactErrorDetails('password="test passphrase" sk-FakeFixtureAbcd')).not.toMatch(/test passphrase|FakeFixtureAbcd/);
  const opaque = getUserFacingError('{"error":{"code":"invalid_api_key","payload":"unknown-secret-field"}}');
  expect(opaque.category).toBe("auth");
  expect(opaque.detail).toBeUndefined();
  expect(JSON.stringify(opaque)).not.toContain("unknown-secret-field");
  const unknown = getUserFacingError(wrapper('{"server":"Please check unknown-secret-field"}'));
  expect(unknown.category).toBe("unknown");
  expect(unknown.detail).toBeUndefined();
  expect(JSON.stringify(unknown)).not.toContain("unknown-secret-field");
  expect(getUserFacingError("auth_failed: Invalid X-Api-Key").category).toBe("auth");
  expect(formatUserFacingError("同步失败：" + wrapper("net::ERR_PROXY_CONNECTION_FAILED"), { translate: t("zh-CN") })).toBe(t("zh-CN")("userError.proxy"));
});

test("business validation, unknown side effects and prior success aren't misclassified", () => {
  const pending = "操作已提交，结果待核对，请先确认，不要重复执行。";
  const conflict = "请先完成现有工作，再修改设置。";
  expect(formatUserFacingError(wrapper(pending))).toBe(pending);
  expect(formatUserFacingError(wrapper(conflict))).toBe(conflict);
  expect(formatIpcInvokeError(wrapper("Updating a1..b2"))).toBe("Updating a1..b2");
  expect(formatUserFacingError(t("zh-CN")("userError.proxy"), { translate: t("en-US") })).toBe(t("en-US")("userError.proxy"));
  expect(getUserFacingError(undefined, { fallback: "操作失败" }).message).toBe("操作失败");
});

test("real FeedErrorCard, Toast and inline presentation share localized summaries; info content stays untouched", () => {
  for (const locale of ["zh-CN", "en-US"] as const) {
    const message = t(locale)("userError.proxy").replaceAll("'", "&#x27;");
    const feed = renderLocalized(<FeedErrorCard message={proxy} actionLabel="Retry" onAction={() => {}} />, locale);
    expect(feed).toContain(message);
    expect(feed).toContain("<details");
    expect(feed).toContain("net::ERR_PROXY_CONNECTION_FAILED");
    expect(feed).not.toContain("Error invoking remote method");
    expect(feed).toContain(">Retry</button>");
    const toast = renderLocalized(<AppMessage message={proxy} kind="error" onDismiss={() => {}} />, locale);
    expect(toast).toContain(message);
    expect(toast).toContain(t(locale)("userError.details"));
    const inline = renderLocalized(<UserFacingErrorText error={proxy} />, locale);
    expect(inline).toBe(message);
    const untouched = renderLocalized(<AppMessage message="Documentation: net::ERR_PROXY_CONNECTION_FAILED" kind="info" onDismiss={() => {}} />, locale);
    expect(untouched).toContain("Documentation: net::ERR_PROXY_CONNECTION_FAILED");
  }
});
