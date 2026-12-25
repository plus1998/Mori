export type MobileActivityHarness =
  | "claude"
  | "codex"
  | "pi"
  | "grok"
  | "antigravity";

export function resolveMobileActivityHarness(
  coreKind?: string | null,
  acpAgentId?: string | null,
): MobileActivityHarness | undefined {
  switch (coreKind) {
    case "claude":
    case "codex":
    case "pi":
      return coreKind;
    case "cursor":
    case "grok":
      return "grok";
    case "acp":
      return acpAgentId === "antigravity" ? "antigravity" : "grok";
    default:
      return undefined;
  }
}

export interface MobileActivitySnapshot {
  phase: "running" | "waiting" | "completed" | "interrupted";
  pendingId?: string;
}

interface TrackedActivity {
  activityId: string;
  threadId: string;
}

interface Options {
  invoke(body: Record<string, unknown>): Promise<unknown>;
  read(threadId: string): MobileActivitySnapshot;
  readTitle?(threadId: string): string | undefined;
  readHarness?(threadId: string): MobileActivityHarness | undefined;
  onError(error: unknown): void;
}

export class MobileLiveActivityPublisher {
  private readonly starts = new Map<string, number>();
  private readonly tracked = new Map<string, TrackedActivity>();
  private readonly sent = new Map<string, { snapshot: string; at: number }>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private queued: ReturnType<typeof setTimeout> | undefined;
  private request: Promise<void> | undefined;
  private nextDiscovery = 0;
  private generation = 0;
  private showTitles = false;

  constructor(private readonly options: Options) {}

  setEnabled(enabled: boolean): void {
    if (enabled === Boolean(this.timer)) return;
    if (!enabled) {
      clearInterval(this.timer);
      clearTimeout(this.queued);
      this.timer = undefined;
      this.queued = undefined;
      this.request = undefined;
      this.tracked.clear();
      this.starts.clear();
      this.sent.clear();
      this.nextDiscovery = 0;
      this.showTitles = false;
      this.generation++;
      return;
    }
    this.timer = setInterval(() => this.schedule(), 15_000);
    this.timer.unref();
    this.schedule();
  }

  runStarted(threadId: string, occurredAt: string): void {
    const startedAt = Math.floor(Date.parse(occurredAt) / 1000);
    if (!this.timer || !Number.isFinite(startedAt)) return;
    this.starts.set(threadId, startedAt);
    this.nextDiscovery = 0;
    this.schedule();
  }

  threadChanged(threadId: string): void {
    if ([...this.tracked.values()].some((activity) => activity.threadId === threadId)) {
      this.schedule();
    }
  }

  private schedule(): void {
    if (!this.timer || this.queued) return;
    this.queued = setTimeout(() => {
      this.queued = undefined;
      if (this.request) {
        void this.request.finally(() => this.schedule());
        return;
      }
      const generation = this.generation;
      this.request = this.sync(generation)
        .catch((error) => {
          if (generation === this.generation) this.options.onError(error);
        })
        .finally(() => {
          if (generation === this.generation) this.request = undefined;
        });
    }, 250);
    this.queued.unref();
  }

  private async sync(generation: number): Promise<void> {
    const now = Date.now();
    if (now >= this.nextDiscovery) {
      // Older Center deployments may not have the function yet.
      this.nextDiscovery = now + 60_000;
      const result = await this.options.invoke({ action: "list" }) as { activities?: TrackedActivity[]; showTitles?: boolean };
      if (generation !== this.generation) return;
      if (!Array.isArray(result.activities)) throw new Error("Invalid mobile activity list.");
      this.nextDiscovery = now + 15_000;
      this.showTitles = result.showTitles === true;
      this.tracked.clear();
      for (const activity of result.activities) this.tracked.set(activity.activityId, activity);
      for (const id of this.sent.keys()) {
        if (!this.tracked.has(id)) this.sent.delete(id);
      }
    }

    await Promise.all([...this.tracked.values()].map(async (activity) => {
      const snapshot = this.options.read(activity.threadId);
      const encoded = JSON.stringify(snapshot);
      const sent = this.sent.get(activity.activityId);
      if (sent?.snapshot === encoded && now - sent.at < 60_000) return;
      try {
        await this.options.invoke({ action: "publish", ...activity, ...snapshot });
        if (generation !== this.generation) return;
        this.sent.set(activity.activityId, { snapshot: encoded, at: now });
        if (snapshot.phase === "completed" || snapshot.phase === "interrupted") {
          this.tracked.delete(activity.activityId);
        }
      } catch (error) {
        if (generation === this.generation) this.options.onError(error);
      }
    }));

    for (const [threadId, startedAt] of this.starts) {
      if (generation !== this.generation) return;
      const snapshot = this.options.read(threadId);
      if (now / 1000 - startedAt > 120 || snapshot.phase === "completed" || snapshot.phase === "interrupted") {
        this.starts.delete(threadId);
        continue;
      }
      try {
        const title = this.showTitles ? this.options.readTitle?.(threadId) : undefined;
        const harness = this.options.readHarness?.(threadId);
        await this.options.invoke({
          action: "auto-start", threadId, startedAt, ...snapshot,
          ...(title ? { title } : {}),
          ...(harness ? { harness } : {}),
        });
        if (this.starts.get(threadId) === startedAt) this.starts.delete(threadId);
      } catch (error) {
        this.options.onError(error);
      }
    }
  }
}
