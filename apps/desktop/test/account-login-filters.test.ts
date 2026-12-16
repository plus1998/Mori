import { expect, test } from "bun:test";
import {
  ACCOUNT_LOGIN_FILTERS,
  antigravityAccountLoginState,
  countAccountLoginFilters,
  grokAccountLoginState,
  matchesAccountLoginFilter,
  matchesGrokAccountFilter,
} from "../src/renderer/account-login-filters";

test("Antigravity filters actual Gemini session and CLI authorization independently", () => {
  const accounts = [
    { id: "web", webHasSession: true, connected: false },
    { id: "cli", webHasSession: false, connected: true },
    { id: "both", webHasSession: true, connected: true },
    { id: "none", webHasSession: false, connected: false },
    { id: "unchecked", connected: true },
  ];
  const matches = ACCOUNT_LOGIN_FILTERS.map(({ value }) =>
    accounts.filter((account) => matchesAccountLoginFilter(antigravityAccountLoginState(account), value)).map(({ id }) => id)
  );
  expect(matches).toEqual([
    ["web", "cli", "both", "none", "unchecked"],
    ["web", "both"],
    ["cli", "none"],
    ["cli", "both", "unchecked"],
    ["web", "none"],
  ]);
  expect(countAccountLoginFilters(accounts, antigravityAccountLoginState)).toEqual({
    all: 5, webIn: 2, webOut: 2, cliIn: 3, cliOut: 2,
  });
});

test("a Grok API Key has no OAuth login, and a disabled account can still be signed in", () => {
  const now = Date.parse("2026-12-16T06:58:00Z");
  const accounts = [
    { id: "api-key", enabled: true },
    { id: "valid", oauthExpiresAt: now + 1, enabled: true },
    { id: "parked", oauthExpiresAt: now + 1, enabled: false },
    { id: "expired", oauthExpiresAt: now, enabled: true },
    { id: "not-authorized", oauthExpiresAt: 0, enabled: false },
  ];
  const match = (status: Parameters<typeof matchesGrokAccountFilter>[1]) =>
    accounts.filter((account) => matchesGrokAccountFilter(account, status, now)).map(({ id }) => id);
  expect(match("cliIn")).toEqual(["valid", "parked"]);
  expect(match("cliOut")).toEqual(["expired", "not-authorized"]);
  expect(match("apiKey")).toEqual(["api-key"]);
  expect(match("enabled")).toEqual(["api-key", "valid", "expired"]);
  expect(match("disabled")).toEqual(["parked", "not-authorized"]);
  expect(countAccountLoginFilters(accounts, (account) => grokAccountLoginState(account, now))).toEqual({
    all: 5, webIn: 0, webOut: 0, cliIn: 2, cliOut: 2,
  });
});
