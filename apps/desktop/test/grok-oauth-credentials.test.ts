import { expect, test } from "bun:test";
import type { GrokOAuthCredential } from "../src/main/grok-api-key-store";
import { parseGrokAuthFileCredentials } from "../src/main/grok-browser-login";
import { GrokOAuthCredentials, renewGrokOAuthToken } from "../src/main/grok-oauth-credentials";

const tokenWithExpiry = (expiresAt: number) =>
  `header.${Buffer.from(JSON.stringify({ exp: Math.floor(expiresAt / 1000) })).toString("base64url")}.signature`;

test("refreshes a Grok account once for concurrent sessions and persists rotated credentials", async () => {
  const initial: GrokOAuthCredential = {
    kind: "oauth", accountId: "account", value: JSON.stringify({ accessToken: "old", refreshToken: "refresh" }),
    expiresAt: Date.now() + 30_000,
  };
  let current = initial;
  let refreshCalls = 0;
  const newAccess = tokenWithExpiry(Date.now() + 3_600_000);
  const broker = new GrokOAuthCredentials({
    read: () => current,
    decode: (value) => value,
    encode: (value) => value,
    renew: async (_credential, refresh) => {
      expect(refresh).toBe("refresh");
      refreshCalls++;
      return { accessToken: newAccess, refreshToken: "rotated" };
    },
    replace: (previous, encrypted, expiresAt) => {
      expect(previous).toBe(initial);
      current = { ...current, value: encrypted, expiresAt };
      return true;
    },
  });

  const first = broker.accessToken("account");
  expect(broker.accessToken("account")).toBe(first);
  expect(await first).toBe(newAccess);
  expect(await broker.accessToken("account")).toBe(newAccess);
  expect(refreshCalls).toBe(1);
  expect(JSON.parse(current.value).refreshToken).toBe("rotated");
});

test("keeps a concurrent browser authorization when a refresh result arrives late", async () => {
  let current: GrokOAuthCredential = {
    kind: "oauth", accountId: "account", value: JSON.stringify({ accessToken: "old", refreshToken: "refresh" }),
    expiresAt: Date.now() - 30_000,
  };
  const freshAccess = tokenWithExpiry(Date.now() + 3_600_000);
  const broker = new GrokOAuthCredentials({
    read: () => current,
    decode: (value) => value,
    encode: (value) => value,
    renew: async () => {
      current = { ...current, value: freshAccess, expiresAt: Date.now() + 3_600_000 };
      return { accessToken: tokenWithExpiry(Date.now() + 600_000) };
    },
    replace: () => false,
  });

  expect(await broker.accessToken("account")).toBe(freshAccess);
});

test("rejects ended Grok sessions without disclosing response bodies", async () => {
  const fetcher = (async (_input, init) => {
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh" });
    return Response.json({ shouldLogout: true });
  }) as typeof fetch;
  await expect(renewGrokOAuthToken(fetcher, "refresh")).rejects.toThrow("请重新授权");
});

test("GrokOAuthCredentials.tokens returns both refreshed accessToken and rotated refreshToken with expiresAt", async () => {
  const initial: GrokOAuthCredential = {
    kind: "oauth",
    accountId: "account",
    value: JSON.stringify({ accessToken: "old", refreshToken: "refresh-old" }),
    expiresAt: Date.now() + 30_000,
  };
  let current = initial;
  const futureExpiry = Math.floor((Date.now() + 3_600_000) / 1000) * 1000;
  const newAccess = tokenWithExpiry(futureExpiry);
  const broker = new GrokOAuthCredentials({
    read: () => current,
    decode: (value) => value,
    encode: (value) => value,
    renew: async () => ({ accessToken: newAccess, refreshToken: "refresh-new" }),
    replace: (_previous, encrypted, expiresAt) => {
      current = { ...current, value: encrypted, expiresAt };
      return true;
    },
  });

  const result = await broker.tokens("account");
  expect(result).toEqual({
    tokens: { accessToken: newAccess, refreshToken: "refresh-new" },
    expiresAt: futureExpiry,
  });
});

test("parseGrokAuthFileCredentials supports grok 2.0.21 nested cursor::session and legacy flat auth.json", () => {
  const futureExpiry = Math.floor((Date.now() + 86_400_000) / 1000) * 1000;
  const jwt = tokenWithExpiry(futureExpiry);

  const nested = parseGrokAuthFileCredentials(JSON.stringify({
    "cursor::session": {
      key: jwt,
      auth_mode: "oidc",
      refresh_token: "nested-refresh",
      expires_at: new Date(futureExpiry).toISOString(),
    },
  }));
  expect(nested).toEqual({
    tokens: { accessToken: jwt, refreshToken: "nested-refresh" },
    expiresAt: futureExpiry,
  });

  const legacy = parseGrokAuthFileCredentials(JSON.stringify({
    accessToken: jwt,
    refreshToken: "legacy-refresh",
  }));
  expect(legacy).toEqual({
    tokens: { accessToken: jwt, refreshToken: "legacy-refresh" },
    expiresAt: futureExpiry,
  });

  const expiredJwt = tokenWithExpiry(Date.now() - 60_000);
  expect(() => parseGrokAuthFileCredentials(JSON.stringify({
    "cursor::session": {
      key: expiredJwt,
      refresh_token: "expired-refresh",
    },
  }))).toThrow("已过期");
});
