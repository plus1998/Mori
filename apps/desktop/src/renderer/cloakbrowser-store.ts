import { useSyncExternalStore } from "react";
import {
  type AccountWebBrowserEngine,
  type AccountWebBrowserPreference,
  type AccountWebBrowserPreferencesMap,
  type CloakBrowserBuildSelection,
  type CloakBrowserBuildStatus,
  type CloakBrowserStatus,
  accountWebBrowserPreferenceKey,
  resolveEffectiveCloakBuild,
} from "../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../shared/ipc";

interface CloakBrowserUiState {
  status: CloakBrowserStatus | null;
  preferences: AccountWebBrowserPreferencesMap;
  loaded: boolean;
  loadError?: string | undefined;
}

const initialState: CloakBrowserUiState = {
  status: null,
  preferences: {},
  loaded: false,
};

let state: CloakBrowserUiState = initialState;
let subscribed = false;
let refreshId = 0;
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
    setState({ status });
  });
  void refreshCloakBrowserState();
}

export async function refreshCloakBrowserState(forceReprobe = false): Promise<void> {
  const eco = typeof window !== "undefined" ? window.eco : undefined;
  if (!eco?.getCloakBrowserStatus || !eco.getAccountWebBrowserPreferences) return;
  const request = ++refreshId;
  const previous = state.preferences;
  try {
    const [status, preferences] = await Promise.all([
      eco.getCloakBrowserStatus(forceReprobe),
      eco.getAccountWebBrowserPreferences(),
    ]);
    if (request !== refreshId) return;
    // A switch or license update may have completed while the probe was running.
    if (previous !== state.preferences) return refreshCloakBrowserState();
    setState({ status, preferences, loaded: true, loadError: undefined });
  } catch (error) {
    if (request !== refreshId) return;
    setState({ loadError: error instanceof Error ? error.message : String(error) });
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

export function getAccountBuildStatus(
  status: CloakBrowserStatus | null,
  preferences: AccountWebBrowserPreferencesMap,
  provider: AccountBrowserProvider,
  accountId: string,
): {
  selection: CloakBrowserBuildSelection;
  effectiveBuild: "local" | "licensed";
  buildStatus: CloakBrowserBuildStatus | undefined;
} {
  const pref = getAccountCloakPreference(preferences, provider, accountId);
  const selection = pref.build ?? "default";
  const effectiveBuild = resolveEffectiveCloakBuild(selection, status);
  const buildStatus = effectiveBuild === "local" ? status?.localBuild : status?.licensedBuild;
  return { selection, effectiveBuild, buildStatus };
}

export function isCloakBrowserReadyForAccount(
  status: CloakBrowserStatus | null,
  preferences: AccountWebBrowserPreferencesMap,
  provider: AccountBrowserProvider,
  accountId: string,
): boolean {
  if (!status) return false;
  const pref = getAccountCloakPreference(preferences, provider, accountId);
  const effective = resolveEffectiveCloakBuild(pref.build, status);
  const buildStatus = effective === "local" ? status.localBuild : status.licensedBuild;
  if (buildStatus) {
    if (buildStatus.phase !== "installed") return false;
    if (effective === "local") return true;
    return status.hasGlobalLicenseKey || pref.hasCustomLicenseKey;
  }
  if (status.phase !== "installed") return false;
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
