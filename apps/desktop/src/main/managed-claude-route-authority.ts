interface ManagedClaudeRouteScope {
  close(): void;
  authorizeSpawn(sessionId: string, parentToolUseId: string, nativeRole: string): boolean;
  noteSubagentStart(sessionId: string, agentId: string, nativeRole: string): void;
  noteSdkMessage(message: unknown): void;
}

export interface ManagedClaudeRequestOwner {
  sessionId: string;
  requestClass: "main" | "subagent" | "compaction";
  agentId?: string;
  parentToolUseId?: string;
  inheritedRole?: string;
}

const MAX_IDENTITIES = 1024;
const MAX_WAITERS = 96;
const TERMINAL = new Set(["completed", "failed", "stopped", "cancelled", "abandoned"]);
const id = (raw: unknown): string | undefined =>
  typeof raw === "string" && raw.length <= 256 && /^[a-zA-Z0-9_.:-]+$/u.test(raw) ? raw : undefined;
type Task = { tool: string; role?: string };
type Session = {
  sessionId: string;
  spawns: Map<string, string>;
  starts: Map<string, string>;
  tasks: Map<string, Task>;
  toolOwners: Map<string, string>;
  invalidTools: Set<string>;
  invalid: Set<string>;
  ended: Set<string>;
};

export class ManagedClaudeRouteError extends Error {
  constructor(readonly code: "claude_route_unverified" | "claude_route_identity_conflict" | "claude_route_session_closed") {
    super({
      claude_route_unverified: "无法核对 Claude 子任务的原生请求身份。没有发往任何服务商。",
      claude_route_identity_conflict: "Claude 请求的会话、角色或模型与已保存的绑定不一致。没有发往任何服务商。",
      claude_route_session_closed: "Claude 会话已取消或结束。没有发往任何服务商。",
    }[code]);
  }
}

/** One authority per Bridge binding. The native hook, stream and HTTP faces must agree. */
export class ManagedClaudeRouteAuthority {
  private current: Session | undefined;
  private closed = false;
  private readonly waiting = new Set<() => void>();

  constructor(private readonly waitMs = 1200) {}

  openSession(sessionId: string, signal: AbortSignal): ManagedClaudeRouteScope {
    if (this.closed || !id(sessionId) || signal.aborted) throw new ManagedClaudeRouteError("claude_route_session_closed");
    const session: Session = {
      sessionId, spawns: new Map(), starts: new Map(), tasks: new Map(),
      toolOwners: new Map(), invalidTools: new Set(), invalid: new Set(), ended: new Set(),
    };
    const close = () => {
      signal.removeEventListener("abort", close);
      if (this.current !== session) return;
      this.current = undefined;
      this.wake();
    };
    this.current = session;
    this.wake();
    signal.addEventListener("abort", close, { once: true });
    const ownsSession = (value: unknown) => this.current === session && value === session.sessionId;
    return {
      close,
      authorizeSpawn: (nativeSession, parentTool, role) => {
        if (!ownsSession(nativeSession) || !id(parentTool) || !id(role) || session.invalidTools.has(parentTool)) return false;
        const previous = session.spawns.get(parentTool);
        if (previous !== undefined && previous !== role) {
          session.invalidTools.add(parentTool);
          const owner = session.toolOwners.get(parentTool);
          if (owner) session.invalid.add(owner);
          this.wake();
          return false;
        }
        if (!previous && session.spawns.size >= MAX_IDENTITIES) return false;
        session.spawns.set(parentTool, role);
        this.wake();
        return true;
      },
      noteSubagentStart: (nativeSession, agent, role) => {
        if (!ownsSession(nativeSession) || !id(agent) || !id(role) ||
            session.ended.has(agent) || session.starts.size >= MAX_IDENTITIES && !session.starts.has(agent)) return;
        const previous = session.starts.get(agent);
        if (previous && previous !== role) session.invalid.add(agent);
        else session.starts.set(agent, role);
        this.wake();
      },
      noteSdkMessage: (message) => {
        if (!message || typeof message !== "object" || Array.isArray(message)) return;
        const event = message as Record<string, unknown>;
        if (event.type !== "system" || !ownsSession(event.session_id)) return;
        const agent = id(event.task_id);
        if (!agent) return;
        if (event.subtype === "task_notification" && typeof event.status === "string" && TERMINAL.has(event.status)) {
          // Only known tasks can accumulate tombstones for this query.
          if (session.tasks.has(agent) || session.starts.has(agent)) session.ended.add(agent);
          this.wake();
          return;
        }
        if (event.subtype !== "task_started" || session.ended.has(agent)) return;
        const tool = id(event.tool_use_id);
        if (!tool || !session.spawns.has(tool) || session.invalidTools.has(tool)) return;
        const role = id(event.subagent_type);
        const old = session.tasks.get(agent);
        const other = session.toolOwners.get(tool);
        if ((old && (old.tool !== tool || (old.role && role && old.role !== role))) ||
            (other && other !== agent)) {
          session.invalid.add(agent);
          if (other) session.invalid.add(other);
        } else {
          const observedRole = role ?? old?.role;
          session.tasks.set(agent, { tool, ...(observedRole && { role: observedRole }) });
          session.toolOwners.set(tool, agent);
        }
        this.wake();
      },
    };
  }

  close(): void {
    this.closed = true;
    this.current = undefined;
    this.wake();
  }

  async admit(headers: Headers, nativeRole: string | undefined, signal?: AbortSignal, inheritedRoles: readonly string[] = []): Promise<ManagedClaudeRequestOwner> {
    const session = this.current;
    if (this.closed || !session || signal?.aborted) throw new ManagedClaudeRouteError("claude_route_session_closed");
    const nativeSession = id(headers.get("x-claude-code-session-id"));
    const requestClass = headers.get("x-claude-code-request-class");
    const actorHeader = headers.get("x-claude-code-agent-id");
    const agentId = id(actorHeader);
    if (!nativeSession || nativeSession !== session.sessionId ||
        actorHeader !== null && !agentId ||
        (requestClass !== "main" && requestClass !== "subagent" && requestClass !== "compaction")) {
      throw new ManagedClaudeRouteError("claude_route_identity_conflict");
    }
    const inherited = !nativeRole && agentId && inheritedRoles.length > 0;
    if (!nativeRole && !inherited) {
      if (agentId || requestClass === "subagent") throw new ManagedClaudeRouteError("claude_route_identity_conflict");
      return { sessionId: nativeSession, requestClass };
    }
    if (!agentId || requestClass === "main") throw new ManagedClaudeRouteError("claude_route_identity_conflict");

    const deadline = Date.now() + this.waitMs;
    while (!this.closed && this.current === session && !signal?.aborted) {
      if (session.invalid.has(agentId) || session.ended.has(agentId)) {
        throw new ManagedClaudeRouteError("claude_route_identity_conflict");
      }
      const start = session.starts.get(agentId);
      const task = session.tasks.get(agentId);
      const authorizedRole = task && session.spawns.get(task.tool);
      if (task && session.invalidTools.has(task.tool)) throw new ManagedClaudeRouteError("claude_route_identity_conflict");
      const expectedRole = inherited ? authorizedRole : nativeRole;
      if (inherited && authorizedRole && !inheritedRoles.includes(authorizedRole))
        throw new ManagedClaudeRouteError("claude_route_identity_conflict");
      if (expectedRole && ((start && start !== expectedRole) || (task?.role && task.role !== expectedRole) ||
          (authorizedRole && authorizedRole !== expectedRole))) {
        throw new ManagedClaudeRouteError("claude_route_identity_conflict");
      }
      if (expectedRole && start && task && authorizedRole === expectedRole && session.toolOwners.get(task.tool) === agentId) {
        return { sessionId: nativeSession, requestClass, agentId, parentToolUseId: task.tool,
          ...(inherited ? { inheritedRole: expectedRole } : {}) };
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0 || this.waiting.size >= MAX_WAITERS) throw new ManagedClaudeRouteError("claude_route_unverified");
      await this.wait(remaining, signal);
    }
    throw new ManagedClaudeRouteError("claude_route_session_closed");
  }

  private wake(): void {
    for (const release of this.waiting) release();
  }

  private wait(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        this.waiting.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      this.waiting.add(finish);
      signal?.addEventListener("abort", finish, { once: true });
      if (signal?.aborted) finish();
    });
  }
}
