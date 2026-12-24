import { expect, test } from "bun:test";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { type PiSessionHandle, PiSessionRegistry } from "../src/pi-coding-agent-driver";
import { disposePiSdkSession } from "../src/pi-session-dispose";

test("SDK shutdown is awaited before dispose and runs only once", async () => {
  const order: string[] = [];
  const session = {
    abort: async () => {
      order.push("abort");
    },
    extensionRunner: {
      emit: async (event: { type: string; reason: string }) => {
        expect(event).toEqual({ type: "session_shutdown", reason: "quit" });
        await Promise.resolve();
        order.push("shutdown");
      },
    },
    dispose: () => {
      order.push("dispose");
    },
  } as unknown as AgentSession;
  const first = disposePiSdkSession(session);
  expect(disposePiSdkSession(session)).toBe(first);
  await first;
  expect(order).toEqual(["abort", "shutdown", "dispose"]);
});

test("SDK shutdown awaits Pi 1.11.0 modelRuntime.dispose() after session.dispose()", async () => {
  const order: string[] = [];
  const session = {
    abort: async () => {
      order.push("abort");
    },
    extensionRunner: {
      emit: async () => {
        order.push("shutdown");
      },
    },
    dispose: () => {
      order.push("dispose");
    },
    modelRuntime: {
      dispose: async () => {
        await Promise.resolve();
        order.push("modelRuntime.dispose");
      },
    },
  } as unknown as AgentSession;
  await disposePiSdkSession(session);
  expect(order).toEqual(["abort", "shutdown", "dispose", "modelRuntime.dispose"]);
});

test("abort failure still closes extensions and preserves its error", async () => {
  const order: string[] = [];
  const session = {
    abort: async () => {
      throw new Error("abort-failed");
    },
    extensionRunner: {
      emit: async () => {
        order.push("shutdown");
      },
    },
    dispose: () => {
      order.push("dispose");
    },
  } as unknown as AgentSession;
  await expect(disposePiSdkSession(session)).rejects.toThrow("abort-failed");
  expect(order).toEqual(["shutdown", "dispose"]);
});

test("registry waits for pending parent and child disposals, including already removed sessions", async () => {
  const registry = new PiSessionRegistry();
  const closed: string[] = [];
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const key of ["thread", "thread::sub::worker", "other"]) {
    registry.set(key, {
      dispose: async () => {
        await pending;
        closed.push(key);
      },
    } as PiSessionHandle);
  }
  const firstDelete = registry.delete("thread");
  expect(registry.get("thread")).toBeUndefined();
  let finished = false;
  const all = registry.deleteAll().then(() => {
    finished = true;
  });
  await Promise.resolve();
  expect(finished).toBe(false);
  release?.();
  await Promise.all([firstDelete, all]);
  expect(closed.sort()).toEqual(["other", "thread", "thread::sub::worker"]);
});

test("registry reports shutdown errors after attempting every session", async () => {
  const registry = new PiSessionRegistry();
  let childClosed = false;
  registry.set("thread", {
    dispose: async () => {
      throw new Error("shutdown-failed");
    },
  } as PiSessionHandle);
  registry.set("thread::sub::worker", {
    dispose: async () => {
      childClosed = true;
    },
  } as PiSessionHandle);
  await expect(registry.deleteThread("thread")).rejects.toThrow("PI session shutdown failed");
  expect(childClosed).toBe(true);
});

test("registry reaps expired idle sessions while protecting retained, streaming, subagent, and background-task threads", async () => {
  const backgroundThreads = new Set<string>(["thr_bg"]);
  const disposed: string[] = [];
  const makeSession = (key: string, streaming = false) =>
    ({
      isStreaming: () => streaming,
      dispose: async () => {
        disposed.push(key);
      },
    }) as unknown as PiSessionHandle;

  const registry = new PiSessionRegistry({
    idleTimeoutMs: 1_000,
    hasBackgroundWork: (threadId) => backgroundThreads.has(threadId),
  });

  try {
    registry.set("thr_idle", makeSession("thr_idle"));
    registry.set("thr_retained", makeSession("thr_retained"));
    const releaseRetained = registry.retain("thr_retained");
    registry.set("thr_streaming", makeSession("thr_streaming", true));
    registry.set("thr_sub", makeSession("thr_sub"));
    registry.set("thr_sub::sub::worker", makeSession("thr_sub::sub::worker"));
    registry.set("thr_bg", makeSession("thr_bg"));

    const now = Date.now();
    for (const id of ["thr_idle", "thr_retained", "thr_streaming", "thr_sub", "thr_bg"]) {
      registry.touch(id, now - 2_000);
    }

    const firstReaped = await registry.reapIdle(now);
    expect(firstReaped).toBe(1);
    expect(disposed).toEqual(["thr_idle"]);
    expect(registry.get("thr_idle")).toBeUndefined();
    expect(registry.get("thr_retained")).toBeDefined();
    expect(registry.get("thr_streaming")).toBeDefined();
    expect(registry.get("thr_sub")).toBeDefined();
    expect(registry.get("thr_bg")).toBeDefined();

    // Releasing retention + clearing background work allows subsequent idle reap once elapsed.
    releaseRetained();
    backgroundThreads.delete("thr_bg");
    registry.touch("thr_retained", now - 2_000);
    registry.touch("thr_bg", now - 2_000);

    const secondReaped = await registry.reapIdle(now);
    expect(secondReaped).toBe(2);
    expect(disposed.sort()).toEqual(["thr_bg", "thr_idle", "thr_retained"]);
  } finally {
    await registry.deleteAll();
  }
});

test("registry automatic idle sweep disposes idle sessions without leaking timers", async () => {
  let disposed = false;
  const registry = new PiSessionRegistry({
    idleTimeoutMs: 40,
    idleSweepIntervalMs: 15,
  });
  try {
    registry.set("thr_auto", {
      isStreaming: () => false,
      dispose: async () => {
        disposed = true;
      },
    } as unknown as PiSessionHandle);

    const deadline = Date.now() + 2_000;
    while (!disposed && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(disposed).toBe(true);
    expect(registry.get("thr_auto")).toBeUndefined();
  } finally {
    await registry.deleteAll();
  }
});
