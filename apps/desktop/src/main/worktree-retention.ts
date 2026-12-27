import type { ThreadSummary } from "../shared/ipc";
import type { ThreadSidebarState, ThreadWorktreeRecord, WorktreeSettingsSnapshot } from "../shared/thread-worktree";

interface RetentionOptions {
  settings(): WorktreeSettingsSnapshot;
  sidebar(): ThreadSidebarState | undefined;
  records(): Array<{
    record: ThreadWorktreeRecord;
    status: ThreadSummary["status"] | null;
    threadUpdatedAt: string | null;
  }>;
  archive(record: ThreadWorktreeRecord, assertEligible: () => void): Promise<void>;
  onChanged?(): void;
}

/** One queue across projects. Never enumerate or remove unrelated Git checkouts. */
export class WorktreeRetention {
  private running: Promise<void> | undefined;
  private requested = false;
  private stopped = false;
  readonly failures = new Map<string, string>();

  constructor(private readonly options: RetentionOptions) {}

  stop() {
    this.stopped = true;
  }

  private candidates(): ThreadWorktreeRecord[] {
    if (this.stopped) return [];
    const settings = this.options.settings();
    const sidebar = this.options.sidebar();
    // An absent sidebar means legacy window-local pins have not been migrated yet.
    if (!settings.autoCleanup || !sidebar) return [];
    const pinned = new Set(sidebar.pinned);
    const archived = new Set(sidebar.archived);
    const active = this.options.records()
      .filter(({ record }) => record.state === "active" && record.gitIdentity && record.gitDirectory)
      .map(({ record, threadUpdatedAt, status }) => ({
        record,
        status,
        lastUse: Math.max(Date.parse(record.lastUsedAt ?? record.createdAt),
          threadUpdatedAt === null ? 0 : Date.parse(threadUpdatedAt)),
      }))
      .filter(item => Number.isFinite(item.lastUse))
      .sort((a, b) => b.lastUse - a.lastUse);
    let kept = 0;
    return active.filter(({ record, status }) => {
      if (!archived.has(record.threadId) && ++kept <= settings.keepCount) return false;
      return !pinned.has(record.threadId) && status !== "running" && status !== "queued" &&
        status !== "awaiting_plan" && status !== "blocked";
    }).map(item => item.record).reverse();
  }

  request(): Promise<void> {
    this.requested = true;
    if (!this.running) {
      this.running = Promise.resolve().then(() => this.drain());
    }
    return this.running;
  }

  private async drain() {
    let changed = false;
    const previousFailures = JSON.stringify([...this.failures]);
    try {
      while (this.requested && !this.stopped) {
        this.requested = false;
        const candidates = this.candidates();
        this.failures.clear();
        for (const record of candidates) {
          if (this.stopped || this.requested) break;
          const assertEligible = () => {
            if (!this.candidates().some(item => item.id === record.id && item.gitIdentity === record.gitIdentity))
              throw new Error("工作树保留条件已变化，已取消自动归档。");
          };
          try {
            assertEligible();
            await this.options.archive(record, assertEligible);
            changed = true;
          } catch (error) {
            this.failures.set(record.id, error instanceof Error ? error.message : String(error));
          }
        }
      }
      if (!this.stopped && (changed || previousFailures !== JSON.stringify([...this.failures])))
        this.options.onChanged?.();
    } finally {
      this.running = undefined;
    }
  }
}
