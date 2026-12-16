import { expect, test } from "bun:test";
import { ACCOUNT_LOGIN_FILTERS } from "../src/renderer/account-login-filters";
import { filterOpenAIAccounts, summarizeOpenAIAccountLogins } from "../src/renderer/openai-account-filter";
import type { OpenAIAccount } from "../src/shared/openai-account";

function account(name: string, state: Partial<OpenAIAccount> = {}): OpenAIAccount {
  return {
    id: name,
    name,
    createdAt: "2026-01-01",
    proxyMode: "system",
    hasProfileData: false,
    isLoggedIn: false,
    authState: "missing",
    ...state,
  };
}

const both = account("Both", { webAuthState: "configured", authState: "configured", isLoggedIn: true });
const cli = account("CLI", { webAuthState: "missing", authState: "configured", isLoggedIn: true });
const web = account("Web", { webAuthState: "configured", email: "match@example.test" });
const neither = account("Neither", { webAuthState: "missing", hasProfileData: true });
const order = [neither, both, cli, web] as const;

test("Web and CLI filters are independent, overlap correctly and preserve account order", () => {
  const matched = ACCOUNT_LOGIN_FILTERS.map(({ value }) => filterOpenAIAccounts(order, value, ""));
  expect(matched).toEqual([order, [both, web], [neither, cli], [both, cli], [neither, web]]);
  expect(summarizeOpenAIAccountLogins(order)).toEqual({ all: 4, webIn: 2, webOut: 2, cliIn: 2, cliOut: 2 });
  expect(summarizeOpenAIAccountLogins([cli, web, both, account("Extra CLI", { authState: "configured", isLoggedIn: true })])).toEqual({
    all: 4,
    webIn: 2,
    webOut: 2,
    cliIn: 3,
    cliOut: 1,
  });
});

test("expired, unknown, unconfirmed or still refreshing authorizations are not counted as signed in", () => {
  const unavailable = [
    account("profile only", { hasProfileData: true }),
    account("stored auth not confirmed", { webAuthState: "missing", authState: "configured" }),
    account("expired", { authState: "expired", webAuthState: "refreshable" }),
    account("refreshable", { authState: "refreshable", webAuthState: "refreshable" }),
    account("refreshing", { authState: "refreshing" }),
    account("reauthorize", { authState: "reauthorization_required", webAuthState: "reauthorization_required" }),
  ];
  expect(filterOpenAIAccounts(unavailable, "webIn", "")).toEqual([]);
  expect(filterOpenAIAccounts(unavailable, "cliIn", "")).toEqual([]);
  expect(filterOpenAIAccounts(unavailable, "webOut", "")).toEqual(unavailable);
  expect(filterOpenAIAccounts(unavailable, "cliOut", "")).toEqual(unavailable);
  expect(summarizeOpenAIAccountLogins(unavailable)).toEqual({
    all: 6,
    webIn: 0,
    webOut: 6,
    cliIn: 0,
    cliOut: 6,
  });
});

test("search continues to match name or email, restricted to the selected filter", () => {
  expect(filterOpenAIAccounts(order, "webIn", " MATCH@EXAMPLE.TEST ")).toEqual([web]);
  expect(filterOpenAIAccounts(order, "cliIn", "match@example.test")).toEqual([]);
  expect(filterOpenAIAccounts(order, "cliIn", "boTh")).toEqual([both]);
  expect(filterOpenAIAccounts(order, "all", "   ")).toEqual(order);
  expect(filterOpenAIAccounts(order, "all", "no-such-account")).toEqual([]);
});
