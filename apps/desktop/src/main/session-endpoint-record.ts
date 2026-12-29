import { createHash } from "node:crypto";
import type { SessionEndpointCommand, SessionEndpointReceipt, SessionEndpointRef } from "./session-endpoint";

export interface EndpointRecord {
  command: SessionEndpointCommand;
  receipt: SessionEndpointReceipt;
  epoch: number;
  attempts: number;
  nextTurn: boolean;
  held: boolean;
}
// Logical endpoints do not share the project thread namespace or expose raw subject IDs to project UIs.
export function sessionEndpointControlId(
  command: Pick<SessionEndpointCommand, "assistantId" | "scopeId">,
  ref: SessionEndpointRef,
): string {
  return (
    "endpoint:" +
    createHash("sha256")
      .update(JSON.stringify([command.assistantId, command.scopeId, ref.kind, ref.id]))
      .digest("hex")
  );
}
export const SESSION_COLLABORATION_PREFIX = "mori:collaboration:";
export function sessionCollaborationOwner(source: string, target: string): string {
  if (
    !source.trim() ||
    !target.trim() ||
    source === target ||
    [source, target].some((id) => id.startsWith(SESSION_COLLABORATION_PREFIX))
  )
    throw new Error("无效的跨助理协作方向。");
  return (
    SESSION_COLLABORATION_PREFIX +
    createHash("sha256")
      .update(JSON.stringify([source, target]))
      .digest("hex")
  );
}

// Metadata has JSON semantics; reject ambiguous encodings rather than silently dropping fields.
export function stableEndpointJson(value: unknown): string {
  const seen = new Set<object>();
  const clean = (node: unknown): unknown => {
    if (
      node === null ||
      typeof node === "boolean" ||
      typeof node === "string" ||
      (typeof node === "number" && Number.isFinite(node))
    )
      return node;
    if (typeof node !== "object" || seen.has(node)) throw new Error("会话动作不是有效 JSON。");
    seen.add(node);
    let result: unknown;
    if (Array.isArray(node)) result = Array.from(node, clean);
    else {
      if (Object.getPrototypeOf(node) !== Object.prototype && Object.getPrototypeOf(node) !== null)
        throw new Error("无效的会话动作对象。");
      result = Object.fromEntries(
        Object.keys(node)
          .sort()
          .map((key) => [key, clean((node as Record<string, unknown>)[key])]),
      );
    }
    seen.delete(node);
    return result;
  };
  return JSON.stringify(clean(value));
}
