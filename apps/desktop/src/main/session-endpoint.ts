/**
 * Host-only contract for the restricted endpoints of SessionMessageBus. Never pass this
 * interface to renderer/MCP: the caller's identity and stable action are resolved by
 * the host from its durable source, not from model arguments or a physical thread id.
 */
export interface SessionEndpointRef {
  kind: "assistant" | "subtask" | "project";
  id: string;
}
export interface SessionEndpointCommand {
  assistantId: string;
  scopeId: string;
  subjectId: string;
  permissionKey: string;
  sourceKey: string;
  actionKey: string;
  from: SessionEndpointRef;
  to: SessionEndpointRef;
  operation: "start" | "append" | "resume" | "cancel" | "result";
  revision: number;
  body: string;
  delivery?: "steer" | "queue" | "log_only";
  payload?: Record<string, unknown>;
}
export interface SessionEndpointAck {
  /** accepted != consumed; stopped requires real terminal evidence, not local abort. */
  state: "accepted" | "consumed" | "not_delivered" | "unknown" | "stopped";
  nativeId?: string;
  turnId?: string;
  detail?: string;
}
export interface SessionEndpointReceipt extends Omit<SessionEndpointAck, "state"> {
  busMessageId: string;
  state: SessionEndpointAck["state"] | "queued" | "deferred";
}
export interface SessionEndpointAttempt {
  busMessageId: string;
  mode: "steer" | "next_turn" | "control";
  /** Prior durable observation, for operations whose accepted receiver identity must stay pinned. */
  previousReceipt?: SessionEndpointReceipt;
}
export interface SessionEndpointAdapter {
  /** Check current principal, effective permissions, item/target and revision/fence; no model I/O. */
  authorize(command: SessionEndpointCommand): boolean;
  /** Synchronous, read-only business gate for a new logical action only. Exact durable retries return their existing receipt. */
  validateFresh?(command: SessionEndpointCommand): void;
  probe(command: SessionEndpointCommand): { busy: boolean; awaitingUser: boolean; canSteer: boolean };
  /** Rebind and check actual authorization/resource fencing at the native effect boundary. */
  deliver(command: SessionEndpointCommand, attempt: SessionEndpointAttempt): Promise<SessionEndpointAck>;
  /** Optional read-only lookup of real receipts for an interrupted dispatch. Never starts work. */
  reconcile?(
    command: SessionEndpointCommand,
    attempt: { busMessageId: string; receipt?: SessionEndpointReceipt },
  ): Promise<SessionEndpointAck | undefined>;
  /** Persist idempotent derived business obligations before a verified receipt
   * advances. Failure leaves the prior receipt available for native reconcile.
   * No native effects, notifications or model runs in this hook. */
  prepareReceipt?(command: SessionEndpointCommand, receipt: SessionEndpointReceipt): void;
  onReceipt?(command: SessionEndpointCommand, receipt: SessionEndpointReceipt): void;
}
export type SessionEndpointBus = Pick<
  import("./session-message-bus").SessionMessageBus,
  | "registerEndpointAdapter"
  | "dispatchEndpoint"
  | "drainEndpoints"
  | "recordEndpointReceipt"
  | "readEndpointReceipt"
  | "readEndpointResult"
  | "continueEndpoint"
  | "executionResources"
  | "registerCollaborationAdapter"
  | "dispatchCollaboration"
>;
