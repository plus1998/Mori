import { useEffect, useSyncExternalStore } from "react";
import {
  QUOTA_POOL_PROVIDERS,
  QUOTA_POOL_STORAGE_KEYS,
  readLegacyQuotaPools,
  type QuotaPoolsState,
} from "./quota-pool";

function unavailable(error: string): QuotaPoolsState {
  return { codex: { ids: [], error }, antigravity: { ids: [], error }, grok: { ids: [], error } };
}
let snapshot = unavailable("正在读取额度池…");
const listeners = new Set<() => void>();
const getSnapshot = () => snapshot;
function publish(next: QuotaPoolsState) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let connected = false;
export function useQuotaPools(migrate = false) {
  useEffect(() => {
    const api = window.eco;
    if (!api?.readQuotaPools) {
      publish(unavailable("额度池服务不可用"));
      return;
    }
    if (!connected) {
      connected = true;
      api.onQuotaPoolsChanged(publish);
      if (!migrate) void api.readQuotaPools().then(publish, (error) => publish(unavailable(String(error))));
    }
    if (!migrate) return;
    void api
      .readQuotaPools(readLegacyQuotaPools())
      .then(
        (pools) => {
          publish(pools);
          for (const provider of QUOTA_POOL_PROVIDERS) {
            if (pools[provider].error) continue;
            window.localStorage.removeItem(QUOTA_POOL_STORAGE_KEYS[provider]);
            if (provider === "grok") window.localStorage.removeItem("eco.cursor-quota-pool.v1");
          }
        },
        (error) => publish(unavailable(String(error))),
      )
      .catch((error) => console.error("清理旧额度池失败", error));
  }, [migrate]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
