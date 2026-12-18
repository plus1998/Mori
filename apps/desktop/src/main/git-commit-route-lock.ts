import { createHash } from "node:crypto";

export const GIT_COMMIT_ROUTE_LOCK_HEADER = "x-eco-commit-route-lock";

export function fingerprintGitCommitRoute(route: {
  modelId: string;
  apiCompat?: string | undefined;
  accountId?: string | undefined;
  provider: {
    id: string;
    baseUrl: string;
    requestPath?: string | undefined;
    version?: string | undefined;
    apiCompat?: string | undefined;
    authMethod?: string | undefined;
    upstreamProxyUrl?: string | undefined;
  };
}): string {
  const { provider } = route;
  return createHash("sha256").update(JSON.stringify([
    provider.id, route.modelId, route.apiCompat ?? provider.apiCompat, provider.baseUrl,
    provider.requestPath ?? "", provider.version ?? "v1", provider.authMethod ?? "api_key",
    provider.upstreamProxyUrl ?? "", route.accountId ?? "",
  ])).digest("hex");
}
