import type { AntigravityAccountView, CursorApiKeyView } from "../shared/ipc";

export const ACCOUNT_LOGIN_FILTERS = [
  { value: "all", labelKey: "settings.openaiAccounts.filterAll" },
  { value: "webIn", labelKey: "settings.openaiAccounts.webLoggedIn" },
  { value: "webOut", labelKey: "settings.openaiAccounts.filterWebMissing" },
  { value: "cliIn", labelKey: "settings.openaiAccounts.filterCliReady" },
  { value: "cliOut", labelKey: "settings.openaiAccounts.filterCliMissing" },
] as const;

export type AccountLoginFilter = (typeof ACCOUNT_LOGIN_FILTERS)[number]["value"];

export type GrokAccountFilter = Exclude<AccountLoginFilter, "webIn" | "webOut"> | "apiKey" | "enabled" | "disabled";

export interface AccountLoginState {
  // Undefined is unknown or unsupported, not the same as signed out.
  web: boolean | undefined;
  cli: boolean | undefined;
}

export function matchesAccountLoginFilter(state: AccountLoginState, filter: AccountLoginFilter): boolean {
  switch (filter) {
    case "all": return true;
    case "webIn": return state.web === true;
    case "webOut": return state.web === false;
    case "cliIn": return state.cli === true;
    case "cliOut": return state.cli === false;
  }
}

export function countAccountLoginFilters<T>(
  accounts: readonly T[],
  getStatus: (account: T) => AccountLoginState,
): Record<AccountLoginFilter, number> {
  const counts = { all: accounts.length, webIn: 0, webOut: 0, cliIn: 0, cliOut: 0 };
  for (const account of accounts) {
    const { web, cli } = getStatus(account);
    if (web === true) counts.webIn++;
    if (web === false) counts.webOut++;
    if (cli === true) counts.cliIn++;
    if (cli === false) counts.cliOut++;
  }
  return counts;
}

export function antigravityAccountLoginState(
  account: Pick<AntigravityAccountView, "webHasSession" | "connected">,
): AccountLoginState {
  return { web: account.webHasSession, cli: account.connected };
}

export function grokAccountLoginState(
  account: Pick<CursorApiKeyView, "oauthExpiresAt">,
  now: number,
): AccountLoginState {
  // The dashboard opens in an isolated browser, but does not report a sign-in state.
  // API Key rows have no OAuth login, and disabling rotation does not revoke OAuth.
  return {
    web: undefined,
    cli: account.oauthExpiresAt === undefined ? undefined : account.oauthExpiresAt > now,
  };
}

export function matchesGrokAccountFilter(
  account: Pick<CursorApiKeyView, "oauthExpiresAt" | "enabled">,
  filter: GrokAccountFilter,
  now: number,
): boolean {
  switch (filter) {
    case "apiKey": return account.oauthExpiresAt === undefined;
    case "enabled": return account.enabled;
    case "disabled": return !account.enabled;
    default: return matchesAccountLoginFilter(grokAccountLoginState(account, now), filter);
  }
}
