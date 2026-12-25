import { RECOMMENDABLE_PROVIDERS, type RecommendableProvider } from "./recommended-accounts";

export type QuotaPoolProvider = RecommendableProvider;
export const QUOTA_POOL_PROVIDERS = RECOMMENDABLE_PROVIDERS;
export interface QuotaPoolListState {
  ids: string[];
  error?: string;
}
export type QuotaPoolsState = Record<QuotaPoolProvider, QuotaPoolListState>;

export function normalizePoolIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || !id.trim())) {
    throw new Error("额度池账号列表格式错误");
  }
  return [...new Set(value.map((id: string) => id.trim()))];
}
