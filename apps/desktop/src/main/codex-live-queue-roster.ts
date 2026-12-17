/** Original opt-in scope of a locally queued message, not a persisted grant.
 * Only a fresh queue claim may request a new native turn from this scope.
 * Nothing survives a process restart or passes another thread/roster/binding. */
export interface CodexLiveQueueRoster {
  threadId: string;
  revision: number;
  mainBindingFingerprint: string;
  roleIds: readonly string[];
}

export class CodexLiveQueueRosters {
  private readonly waiting = new Map<string, CodexLiveQueueRoster>();

  remember(followUpId: string, roster: CodexLiveQueueRoster | undefined) {
    if (!roster?.roleIds.length || this.waiting.has(followUpId)) return;
    // The queue itself is durable. This side record is deliberately bounded
    // and only grants native work while its originating process is alive.
    if (this.waiting.size >= 1024) this.waiting.delete(this.waiting.keys().next().value!);
    this.waiting.set(followUpId, roster);
  }

  forget(followUpId: string) {
    this.waiting.delete(followUpId);
  }

  take(threadId: string, followUpIds: readonly string[]): CodexLiveQueueRoster | undefined {
    const captured = followUpIds.map(id => this.waiting.get(id));
    for (const [i,id] of followUpIds.entries()) if (captured[i]?.threadId === threadId) this.forget(id);
    const scope = captured[0];
    if (!scope || scope.threadId !== threadId || !captured.every(item =>
      item?.threadId === threadId && item.revision === scope.revision &&
      item.mainBindingFingerprint === scope.mainBindingFingerprint &&
      item.roleIds.length === scope.roleIds.length &&
      item.roleIds.every((role, i) => role === scope.roleIds[i]))) return;
    return scope;
  }
}
