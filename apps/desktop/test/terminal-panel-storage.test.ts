import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  createProjectTerminalState,
  createTerminalTab,
  ensureProjectTerminalOpen,
  ensureTerminalTabForSession,
  nextTerminalTabLabel,
  type ProjectTerminalState,
  readTerminalWorkspaceState,
  resolveTerminalTabForInjectedSession,
  saveTerminalWorkspaceState,
  terminalTabIdForSession,
} from "../src/renderer/terminal-panel-storage";
import { withTestLanguage } from "./support/test-language";

const storage = new Map<string, string>();

withTestLanguage("en-US");

beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

test("stores terminal state per workspace", () => {
  const workspaceA = "/tmp/project-a";
  const workspaceB = "/tmp/project-b";
  const stateA = createProjectTerminalState("project-a", true);
  const stateB = createProjectTerminalState("project-b", true);

  saveTerminalWorkspaceState({
    [workspaceA]: stateA,
    [workspaceB]: { ...stateB, open: false },
  });

  const restored = readTerminalWorkspaceState();
  expect(restored[workspaceA]?.open).toBe(true);
  expect(restored[workspaceB]?.open).toBe(false);
  expect(restored[workspaceA]?.tabs).toHaveLength(1);
});

test("creates unique tab labels within a project", () => {
  const tabs = [createTerminalTab("fadanjiance")];
  expect(nextTerminalTabLabel("fadanjiance", tabs)).toBe("fadanjiance 2");
  tabs.push(createTerminalTab("fadanjiance 2"));
  expect(nextTerminalTabLabel("fadanjiance", tabs)).toBe("fadanjiance 3");
});

test("injected sessions reuse idle tabs and never steal a live session", () => {
  const occupied = createTerminalTab("eco");
  const idle = createTerminalTab("eco 2");
  const base: ProjectTerminalState = {
    open: true,
    height: 280,
    tabs: [occupied, idle],
    activeTabId: occupied.id,
  };

  const reusedIdle = resolveTerminalTabForInjectedSession({
    state: base,
    workspaceLabel: "eco",
    sessionId: "session-script",
    sessionByTabId: { [occupied.id]: "session-dev" },
  });
  expect(reusedIdle.tabId).toBe(idle.id);
  expect(reusedIdle.state.tabs).toHaveLength(2);
  expect(reusedIdle.state.activeTabId).toBe(idle.id);

  const created = resolveTerminalTabForInjectedSession({
    state: { ...base, tabs: [occupied], activeTabId: occupied.id },
    workspaceLabel: "eco",
    sessionId: "session-script",
    sessionByTabId: { [occupied.id]: "session-dev" },
  });
  expect(created.tabId).not.toBe(occupied.id);
  expect(created.state.tabs).toHaveLength(2);
  expect(created.state.activeTabId).toBe(created.tabId);

  const alreadyBound = resolveTerminalTabForInjectedSession({
    state: base,
    workspaceLabel: "eco",
    sessionId: "session-dev",
    sessionByTabId: { [occupied.id]: "session-dev" },
  });
  expect(alreadyBound.tabId).toBe(occupied.id);
  expect(alreadyBound.state.tabs).toHaveLength(2);
});

test("SSH tabs keep their kind and endpoint across a save/restore", () => {
  const sshTab = createTerminalTab("Prod", "ssh", "root@prod.example.com");
  const state: ProjectTerminalState = {
    open: true,
    height: 280,
    tabs: [sshTab, createTerminalTab("eco")],
    activeTabId: sshTab.id,
  };

  saveTerminalWorkspaceState({ "/tmp/project": state });

  const restored = readTerminalWorkspaceState()["/tmp/project"];
  expect(restored?.tabs[0]?.kind).toBe("ssh");
  expect(restored?.tabs[0]?.endpoint).toBe("root@prod.example.com");
  expect(restored?.tabs[1]?.kind).toBe("local");
  expect(restored?.tabs[1]?.endpoint).toBeUndefined();
});

test("an injected SSH session gets its own labelled tab instead of an idle one", () => {
  const shell = createTerminalTab("eco");
  const idle = createTerminalTab("eco 2");
  const base: ProjectTerminalState = {
    open: false,
    height: 280,
    tabs: [shell, idle],
    activeTabId: idle.id,
  };

  const assigned = resolveTerminalTabForInjectedSession({
    state: base,
    workspaceLabel: "eco",
    sessionId: "session-ssh",
    sessionByTabId: { [shell.id]: "session-shell" },
    kind: "ssh",
    label: "Prod",
    endpoint: "root@prod.example.com",
  });

  const sshTab = assigned.state.tabs.at(-1);
  expect(assigned.tabId).toBe(sshTab?.id);
  expect(assigned.state.open).toBe(true);
  expect(assigned.state.activeTabId).toBe(sshTab?.id);
  expect(sshTab?.label).toBe("Prod");
  expect(sshTab?.kind).toBe("ssh");
  expect(sshTab?.endpoint).toBe("root@prod.example.com");
  expect(assigned.state.tabs).toHaveLength(3);

  // A second connection to the same bookmark still stays tellable apart.
  const second = resolveTerminalTabForInjectedSession({
    state: assigned.state,
    workspaceLabel: "eco",
    sessionId: "session-ssh-2",
    sessionByTabId: {},
    kind: "ssh",
    label: "Prod",
    endpoint: "root@prod.example.com",
  });
  expect(second.state.tabs.at(-1)?.label).toBe("Prod 2");
});

test("opening a running session without a known tab creates the restored tab", () => {
  const state = ensureTerminalTabForSession(undefined, "eco-coding", { sessionId: "session-1" });
  const tabId = terminalTabIdForSession("session-1");
  expect(state.open).toBe(true);
  expect(state.tabs).toHaveLength(1);
  expect(state.tabs[0]?.id).toBe(tabId);
  expect(state.tabs[0]?.label).toBe("eco-coding");
  expect(state.tabs[0]?.kind).toBe("local");
  expect(state.activeTabId).toBe(tabId);

  // No existing state and no session label: falls back to the locale terminal name.
  const fallback = ensureTerminalTabForSession(undefined, " ", { sessionId: "session-2" });
  expect(fallback.tabs[0]?.label).toBe("Terminal");
});

test("ensureProjectTerminalOpen reopens a live stack and falls back to stored height", () => {
  const existing = createProjectTerminalState("eco", false);

  // A collapsed stack with live sessions reopens as-is.
  const reopened = ensureProjectTerminalOpen({
    existing,
    stored: undefined,
    hasLiveSessions: true,
    label: "eco",
  });
  expect(reopened.open).toBe(true);
  expect(reopened.tabs).toHaveLength(1);
  expect(reopened.tabs[0]?.id).toBe(existing.tabs[0]?.id);

  // Without live sessions a fresh stack is created; the existing height wins,
  // then the stored (previous-run) height, then the default.
  const keptHeight = ensureProjectTerminalOpen({
    existing,
    stored: { ...createProjectTerminalState("eco"), height: 320 },
    hasLiveSessions: false,
    label: "项目",
  });
  expect(keptHeight.height).toBe(existing.height);
  expect(keptHeight.tabs[0]?.id).not.toBe(existing.tabs[0]?.id);

  const stored: ProjectTerminalState = { ...createProjectTerminalState("eco"), height: 320 };
  const created = ensureProjectTerminalOpen({
    existing: undefined,
    stored,
    hasLiveSessions: false,
    label: "项目",
  });
  expect(created.open).toBe(true);
  expect(created.height).toBe(320);
  expect(created.tabs).toHaveLength(1);
  expect(created.tabs[0]?.label).toBe("项目");

  // No state at all: created from the workspace label.
  const fresh = ensureProjectTerminalOpen({
    existing: undefined,
    stored: undefined,
    hasLiveSessions: false,
    label: "eco",
  });
  expect(fresh.open).toBe(true);
  expect(fresh.tabs).toHaveLength(1);
});

test("opening a running session reuses its cached tab and activates it", () => {
  const cached = createTerminalTab("AI", "ssh", "gareth@192.168.31.1");
  const idle = createTerminalTab("eco");
  const base: ProjectTerminalState = {
    open: false,
    height: 240,
    tabs: [idle],
    activeTabId: idle.id,
  };

  const state = ensureTerminalTabForSession(base, "eco-coding", {
    sessionId: "session-ssh",
    tabId: cached.id,
    kind: "ssh",
    label: "AI",
    endpoint: "gareth@192.168.31.1",
  });

  // The cached tab is not in the state yet: it joins the tabs and becomes active.
  expect(state.open).toBe(true);
  expect(state.height).toBe(240);
  expect(state.tabs).toHaveLength(2);
  expect(state.tabs[1]?.id).toBe(cached.id);
  expect(state.tabs[1]?.kind).toBe("ssh");
  expect(state.tabs[1]?.endpoint).toBe("gareth@192.168.31.1");
  expect(state.activeTabId).toBe(cached.id);
  expect(idle.id).not.toBe(state.activeTabId);

  // Re-opening the same session with the same cached tab is idempotent: no duplicate.
  const again = ensureTerminalTabForSession(state, "eco-coding", {
    sessionId: "session-ssh",
    tabId: cached.id,
  });
  expect(again.tabs).toHaveLength(2);
  expect(again.activeTabId).toBe(cached.id);
});

test("opening a running session keeps an existing tab bound to it", () => {
  const bound = createTerminalTab("AI", "ssh", "gareth@host");
  const other = createTerminalTab("eco");
  const base: ProjectTerminalState = {
    open: false,
    height: 280,
    tabs: [bound, other],
    activeTabId: other.id,
  };

  const state = ensureTerminalTabForSession(base, "eco-coding", {
    sessionId: "session-ssh",
    tabId: bound.id,
  });

  expect(state.tabs).toHaveLength(2);
  expect(state.activeTabId).toBe(bound.id);
  expect(state.open).toBe(true);
});

test("uses the active locale for empty and restored terminal labels", () => {
  expect(createTerminalTab(" ").label).toBe("Terminal");
  expect(nextTerminalTabLabel("", [])).toBe("Terminal");

  storage.set(
    "eco.terminal",
    JSON.stringify({
      projects: {
        "/tmp/project": {
          open: true,
          height: 280,
          tabs: [{ id: "tab-1", label: "" }],
          activeTabId: "tab-1",
        },
      },
    }),
  );
  expect(readTerminalWorkspaceState()["/tmp/project"]?.tabs[0]?.label).toBe("Terminal");
});
