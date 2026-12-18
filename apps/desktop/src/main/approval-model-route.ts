import type { ApprovalModelSelection } from "../shared/approval-model";
import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { resolveAuxiliaryModelRoute } from "./auxiliary-model-route";
import type { ProviderStore } from "./provider-store";

export function resolveApprovalModelRoute(
  selection: ApprovalModelSelection | undefined,
  providerStore: ProviderStore,
  options?: Parameters<typeof resolveAuxiliaryModelRoute>[2],
): AnthropicProxyRoute {
  return resolveAuxiliaryModelRoute(selection, providerStore, options, "审批模型");
}
