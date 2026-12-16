import type { OpenAIAccount } from "../shared/openai-account";
import {
  type AccountLoginFilter,
  type AccountLoginState,
  countAccountLoginFilters,
  matchesAccountLoginFilter,
} from "./account-login-filters";

function openAIAccountLoginState(account: OpenAIAccount): AccountLoginState {
  return {
    web: account.webAuthState === "configured",
    // Eligibility to attempt a refresh is not a confirmed sign-in.
    cli: account.isLoggedIn && account.authState === "configured",
  };
}

export function summarizeOpenAIAccountLogins(accounts: readonly OpenAIAccount[]): Record<AccountLoginFilter, number> {
  return countAccountLoginFilters(accounts, openAIAccountLoginState);
}

export function filterOpenAIAccounts(
  accounts: readonly OpenAIAccount[],
  status: AccountLoginFilter,
  search: string,
): OpenAIAccount[] {
  const query = search.trim().toLowerCase();
  return accounts.filter((account) => {
    if (query && !account.name.toLowerCase().includes(query) && !account.email?.toLowerCase().includes(query)) return false;
    return matchesAccountLoginFilter(openAIAccountLoginState(account), status);
  });
}
