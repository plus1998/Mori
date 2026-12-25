import type { DatabaseSync } from "node:sqlite";
import { isRecommendableProvider } from "../shared/recommended-accounts";
import {
  normalizePoolIds,
  QUOTA_POOL_PROVIDERS,
  type QuotaPoolProvider,
  type QuotaPoolsState,
} from "../shared/quota-pool";

export class QuotaPoolStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec("CREATE TABLE IF NOT EXISTS quota_pools (provider TEXT PRIMARY KEY, ids_json TEXT NOT NULL)");
  }

  // A missing row needs migration. An existing empty array is a deliberate empty pool.
  private row(provider: QuotaPoolProvider) {
    return this.db.prepare("SELECT ids_json FROM quota_pools WHERE provider = ?").get(provider);
  }

  read(provider: QuotaPoolProvider) {
    const row = this.row(provider);
    if (!row) throw new Error("额度池尚未初始化，请打开主窗口完成迁移");
    return normalizePoolIds(JSON.parse(String(row.ids_json)));
  }

  snapshot(legacy?: QuotaPoolsState): QuotaPoolsState {
    const pools = {} as QuotaPoolsState;
    for (const provider of QUOTA_POOL_PROVIDERS) {
      try {
        if (legacy && !this.row(provider)) {
          if (legacy[provider].error) throw new Error(legacy[provider].error);
          const ids = normalizePoolIds(legacy[provider].ids);
          this.db
            .prepare("INSERT OR IGNORE INTO quota_pools VALUES (?, ?)")
            .run(provider, JSON.stringify(ids));
        }
        pools[provider] = { ids: this.read(provider) };
      } catch (error) {
        pools[provider] = { ids: [], error: String(error) };
      }
    }
    return pools;
  }

  setMember(provider: QuotaPoolProvider, id: string, enabled: boolean) {
    if (
      !isRecommendableProvider(provider) ||
      typeof id !== "string" ||
      !id.trim() ||
      typeof enabled !== "boolean"
    )
      throw new Error("额度池账号参数无效");
    const ids = new Set(this.read(provider));
    if (enabled) ids.add(id.trim());
    else ids.delete(id.trim());
    this.db
      .prepare("UPDATE quota_pools SET ids_json = ? WHERE provider = ?")
      .run(JSON.stringify([...ids]), provider);
    return this.snapshot();
  }
}
