import { createHash, randomUUID } from "node:crypto";
import { agyChildActivityId, normalizeAgyChildSessionId } from "../../shared/src";
import type { AcpObservedSubagent, AcpSubagentEvent } from "./acp-types.js";
import type { AcpAgentId } from "./core-runtime.js";

export type AcpObservedChildActivity = {
  threadId: string;
  acpAgentId: AcpAgentId;
  rootSessionId: string;
  /** Storage anchor for child output; not evidence that the parent run started the child. */
  anchorRunId: string;
  agentId: string;
  parentAgentId?: string;
  /** Present only when this connection can claim the exact Agy forwarding identity. */
  agyAliasSessionId?: string;
  eventId: string;
  observedAt: string;
  event: AcpSubagentEvent | { kind: "detached"; child: AcpObservedSubagent };
};

export type AcpChildObservationTarget = {
  runId: string;
  publish: (activity: AcpObservedChildActivity) => void;
  /** A durable observation from another connection owns this Agy alias. */
  hasPriorAgyAlias?: (agentId: string) => boolean;
};

type Identity = Pick<AcpObservedChildActivity, "agentId" | "anchorRunId" | "agyAliasSessionId">;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A v1 session is known for the whole connection. Not a second session or tool host. */
export class AcpConnectionChildObservation {
  private readonly generation = randomUUID();
  private readonly identity = new Map<string, Identity>();
  private readonly agyAliases = new Set<string>();
  private readonly live = new Map<string, AcpObservedSubagent>();
  readonly pendingCancel = new Set<string>();
  private target: AcpChildObservationTarget;

  constructor(
    private readonly threadId: string,
    private readonly acpAgentId: AcpAgentId,
    readonly rootSessionId: string,
    target: AcpChildObservationTarget,
  ) {
    this.target = target;
  }

  bindTurn(target: AcpChildObservationTarget): void {
    this.target = target;
  }

  receive(event: AcpSubagentEvent): boolean {
    const child = event.child;
    if (child.rootSessionId !== this.rootSessionId) return false;
    const existing = this.identity.get(child.sessionId);
    if (event.kind === "update" && !existing) return false;
    const parent = this.identity.get(child.parentSessionId);
    if (child.parentSessionId !== this.rootSessionId && !parent) return false;
    const identity = existing ?? this.remember(child);
    if (event.kind === "subagent") {
      if (child.state === "running" || child.state === "requires_action") {
        this.live.set(child.sessionId, child);
      } else {
        this.live.delete(child.sessionId);
        this.pendingCancel.delete(child.sessionId);
      }
    }
    this.publish(identity, parent, event);
    return true;
  }

  claimsAgyAlias(sessionId: string): boolean {
    return this.agyAliases.has(sessionId);
  }

  liveEntries(): { childSessionId: string; agentId: string }[] {
    return Array.from(this.live.keys()).flatMap(childSessionId => {
      const identity = this.identity.get(childSessionId);
      return identity ? [{ childSessionId, agentId: identity.agentId }] : [];
    });
  }

  dispose(): void {
    for (const child of this.live.values()) {
      const identity = this.identity.get(child.sessionId);
      if (!identity) continue;
      this.publish(identity, this.identity.get(child.parentSessionId), { kind: "detached", child });
    }
    this.live.clear();
    this.pendingCancel.clear();
    this.identity.clear();
    this.agyAliases.clear();
  }

  private remember(child: AcpObservedSubagent): Identity {
    const opaqueId = createHash("sha256").update(JSON.stringify([this.generation, child.sessionId])).digest("hex");
    let result: Identity = { agentId: `acp-observed:${opaqueId}`, anchorRunId: this.target.runId };
    const alias = this.acpAgentId === "antigravity" ? normalizeAgyChildSessionId(child.sessionId) : undefined;
    if (alias && UUID.test(alias) && !this.agyAliases.has(alias)) {
      const agentId = agyChildActivityId(this.threadId, alias);
      // Never combine a reused v1 wire ID with an older native card from a different connection.
      if (this.target.hasPriorAgyAlias && !this.target.hasPriorAgyAlias(agentId)) {
        this.agyAliases.add(alias);
        result = { ...result, agentId, agyAliasSessionId: alias };
      }
    }
    this.identity.set(child.sessionId, result);
    return result;
  }

  private publish(identity: Identity, parent: Identity | undefined, event: AcpObservedChildActivity["event"]): void {
    try {
      this.target.publish({
        threadId: this.threadId, acpAgentId: this.acpAgentId, rootSessionId: this.rootSessionId,
        ...identity, eventId: `acp-child-observe:${randomUUID()}`, observedAt: new Date().toISOString(),
        ...(parent && { parentAgentId: parent.agentId }),
        event,
      });
    } catch {
      // The desktop sink reports persistence errors. A read-side failure cannot
      // fail the ACP request or prevent the process from closing.
    }
  }
}
