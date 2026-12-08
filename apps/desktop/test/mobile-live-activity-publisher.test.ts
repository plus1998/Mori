import { expect, test } from "bun:test";
import {
  MobileLiveActivityPublisher,
  type MobileActivitySnapshot,
} from "../src/main/mobile-live-activity-publisher";

test("publishes a waiting request and terminal state for tracked conversations", async () => {
  const calls: Record<string, unknown>[] = [];
  let snapshot: MobileActivitySnapshot = { phase: "running" };
  const publisher = new MobileLiveActivityPublisher({
    read: () => snapshot,
    invoke: async (body) => {
      if (body.action === "list") {
        return { activities: [{ activityId: "live", threadId: "thr_tracked" }] };
      }
      calls.push(body);
      return { ok: true };
    },
    onError: (error) => { throw error; },
  });

  try {
    publisher.setEnabled(true);
    await waitFor(1);
    snapshot = { phase: "waiting", pendingId: "request" };
    publisher.threadChanged("thr_tracked");
    await waitFor(2);
    publisher.threadChanged("thr_tracked");
    publisher.threadChanged("thr_untracked");
    await Bun.sleep(300);
    expect(calls).toHaveLength(2);

    snapshot = { phase: "completed" };
    publisher.threadChanged("thr_tracked");
    await waitFor(3);
    expect(calls).toEqual([
      { action: "publish", activityId: "live", threadId: "thr_tracked", phase: "running" },
      { action: "publish", activityId: "live", threadId: "thr_tracked", phase: "waiting", pendingId: "request" },
      { action: "publish", activityId: "live", threadId: "thr_tracked", phase: "completed" },
    ]);
  } finally {
    publisher.setEnabled(false);
  }

  async function waitFor(count: number): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (calls.length < count && Date.now() < deadline) await Bun.sleep(10);
    expect(calls).toHaveLength(count);
  }
});

test("a desktop run starts tracking without a mobile session action", async () => {
  const requests: Record<string, unknown>[] = [];
  const publisher = new MobileLiveActivityPublisher({
    read: () => ({ phase: "running" }),
    readTitle: () => "Private conversation",
    invoke: async (body) => {
      if (body.action === "list") return { activities: [], showTitles: false };
      requests.push(body);
      return { ok: true };
    },
    onError: (error) => { throw error; },
  });
  const started = new Date();
  try {
    publisher.setEnabled(true);
    publisher.runStarted("thr_desktop", started.toISOString());
    const deadline = Date.now() + 2_000;
    while (!requests.length && Date.now() < deadline) await Bun.sleep(10);
    expect(requests).toEqual([{
      action: "auto-start",
      threadId: "thr_desktop",
      startedAt: Math.floor(started.getTime() / 1_000),
      phase: "running",
    }]);
  } finally {
    publisher.setEnabled(false);
  }
});
