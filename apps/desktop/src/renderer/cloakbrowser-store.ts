import { useSyncExternalStore } from "react";
import {
  type AccountWebBrowserEngine,
  type AccountWebBrowserPreference,
  type AccountWebBrowserPreferencesMap,
  type CloakBrowserStatus,
  accountWebBrowserPreferenceKey,
} from "../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../shared/ipc";

interface CloakBrowserUiState {
  status: CloakBrowserStatus | null;
  preferences: AccountWebBrowserPreferencesMap;
  loaded: boolean;
}

const initialState: CloakBrowserUiState = {
  status: null,
  preferences: {},
  loaded: false,
};

let state: CloakBrowserUiState = initialState;
let subscribed = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<CloakBrowserUiState>) {
  state = { ...state, ...patch };
  notify();
}

function ensureInitialized() {
  if (subscribed || typeof window === "undefined" || !window.eco) return;
  subscribed = true;
  window.eco.onCloakBrowserStatusChanged?.((status) => {
    setState({ status, loaded: true });
  });
  void refreshCloakBrowserState();
}

export async function refreshCloakBrowserState(forceReprobe = false): Promise<void> {
  const eco = typeof window !== "undefined" ? window.eco : undefined;
  if (!eco?.getCloakBrowserStatus || !eco.getAccountWebBrowserPreferences) return;
  try {
    const [status, preferences] = await Promise.all([
      eco.getCloakBrowserStatus(forceReprobe),
      eco.getAccountWebBrowserPreferences(),
    ]);
    setState({ status, preferences, loaded: true });
  } catch {
    setState({ loaded: true });
  }
}

export function updateAccountPreferenceInStore(
  provider: AccountBrowserProvider,
  accountId: string,
  pref: AccountWebBrowserPreference,
): void {
  const key = accountWebBrowserPreferenceKey(provider, accountId);
  setState({
    preferences: {
      ...state.preferences,
      [key]: pref,
    },
  });
}

export function getRememberedEngine(
  preferences: AccountWebBrowserPreferencesMap,
  provider: AccountBrowserProvider,
  accountId: string,
): AccountWebBrowserEngine {
  return preferences[accountWebBrowserPreferenceKey(provider, accountId)]?.engine ?? "builtin";
}

export function getAccountCloakPreference(
  preferences: AccountWebBrowserPreferencesMap,
  provider: AccountBrowserProvider,
  accountId: string,
): AccountWebBrowserPreference {
  return (
    preferences[accountWebBrowserPreferenceKey(provider, accountId)] ?? {
      engine: "builtin",
      hasCustomLicenseKey: false,
    }
  );
}

export function isCloakBrowserReadyForAccount(
  status: CloakBrowserStatus | null,
  preferences: AccountWebBrowserPreferencesMap,
  provider: AccountBrowserProvider,
  accountId: string,
): boolean {
  if (!status || status.phase !== "installed") return false;
  const pref = getAccountCloakPreference(preferences, provider, accountId);
  return status.source === "custom" || status.hasGlobalLicenseKey || pref.hasCustomLicenseKey;
}

export function useCloakBrowserState(): CloakBrowserUiState {
  ensureInitialized();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => state,
    () => initialState,
  );
}
