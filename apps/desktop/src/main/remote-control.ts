import {
  buildEcoJsonRpcFailure, buildEcoJsonRpcSuccess, ECO_RPC_ERROR, ECO_RPC_METHODS,
  type EcoJsonRpcMessage, type EcoJsonRpcResponse, isEcoJsonRpcRequest,
} from "@eco/shared";
import type { DesktopEventCenter } from "./event-center";

export function bindingHasEventsRead(capabilities: readonly string[]): boolean {
  return capabilities.includes("events:read");
}

export function bindingCanInvoke(capabilities: readonly string[]): boolean {
  return capabilities.includes("rpc:invoke");
}

export function invokeTargetsDesktop(message: EcoJsonRpcMessage, desktopDeviceId: string): boolean {
  if (!isEcoJsonRpcRequest(message) || message.method !== ECO_RPC_METHODS.invoke) {
    return true;
  }
  const params = message.params;
  if (!params || typeof params !== "object") {
    return false;
  }
  return (
    "desktopDeviceId" in params &&
    typeof params.desktopDeviceId === "string" &&
    params.desktopDeviceId === desktopDeviceId
  );
}

/** Only call after authenticating the peer on the originating transport. */
export async function dispatchRemoteRequest(
  center: DesktopEventCenter,
  desktopDeviceId: string | undefined,
  capabilities: readonly string[],
  message: EcoJsonRpcMessage,
  desktopLink?: (deviceId: string) => string | undefined,
): Promise<EcoJsonRpcResponse | undefined> {
  if (!isEcoJsonRpcRequest(message)) return;
  const id = message.id ?? null;
  if (message.method === ECO_RPC_METHODS.ping) {
    const link = desktopDeviceId && bindingCanInvoke(capabilities) && desktopLink?.(desktopDeviceId);
    return buildEcoJsonRpcSuccess(id, link ? { ok: true, link } : { ok: true });
  }
  if (message.method !== ECO_RPC_METHODS.invoke) {
    return buildEcoJsonRpcFailure(id, ECO_RPC_ERROR.methodNotFound, `Unsupported RPC method: ${message.method}`);
  }
  if (!bindingCanInvoke(capabilities)) {
    return buildEcoJsonRpcFailure(id, ECO_RPC_ERROR.forbidden, "Binding does not grant rpc:invoke.");
  }
  if (!desktopDeviceId || !invokeTargetsDesktop(message, desktopDeviceId)) {
    return buildEcoJsonRpcFailure(id, ECO_RPC_ERROR.forbidden, "Invoke target does not match this desktop device.");
  }
  try {
    return await center.handleJsonRpcMessage(message, { kind: "remote_message", source: "mobile" });
  } catch (error) {
    return buildEcoJsonRpcFailure(id, ECO_RPC_ERROR.internalError, error instanceof Error ? error.message : String(error));
  }
}
