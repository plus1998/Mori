import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { defaultWorktreeKeepCount, type ThreadSidebarState, type WorktreeSettings, type WorktreeSettingsSnapshot } from "../shared/thread-worktree";

export async function createWorktreeSettingsStore(dbPath: string, defaultRootPath: string) {
  const sqlite = await import("node:sqlite");
  const store = new WorktreeSettingsStore(new sqlite.DatabaseSync(dbPath), defaultRootPath);
  store.initialize();
  return store;
}

export class WorktreeSettingsStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly defaultRootPath: string,
  ) {}

  initialize(): void {
    this.db.exec(`CREATE TABLE IF NOT EXISTS worktree_settings (
      key TEXT PRIMARY KEY, value_json TEXT NOT NULL
    )`);
  }

  private policy(value: WorktreeSettings) {
    const { autoCleanup = true, keepCount = defaultWorktreeKeepCount } = value;
    if (typeof autoCleanup !== "boolean" || !Number.isSafeInteger(keepCount) || keepCount < 1)
      throw new Error("自动清理设置无效，工作树保留数量必须为正整数。");
    return { autoCleanup, keepCount };
  }

  sidebar(): ThreadSidebarState | undefined {
    const row = this.db.prepare("SELECT value_json FROM worktree_settings WHERE key = 'sidebar'").get() as
      { value_json: string } | undefined;
    if (!row) return undefined;
    const state = JSON.parse(row.value_json) as ThreadSidebarState;
    for (const ids of [state.pinned, state.archived]) {
      if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) throw new Error("对话置顶或归档记录无效。");
    }
    return state;
  }

  migrateSidebar(pinned: string[]): ThreadSidebarState {
    this.db.prepare("INSERT OR IGNORE INTO worktree_settings (key, value_json) VALUES ('sidebar', ?)")
      .run(JSON.stringify({ pinned: [...new Set(pinned)], archived: [] }));
    return this.sidebar()!;
  }

  setThreadFlag(id: string, key: keyof ThreadSidebarState, enabled: boolean): ThreadSidebarState {
    const state = this.sidebar();
    if (!state) throw new Error("对话置顶记录尚未迁移。");
    const ids = new Set(state[key]);
    if (enabled) ids.add(id);
    else ids.delete(id);
    state[key] = [...ids];
    this.db.prepare("UPDATE worktree_settings SET value_json = ? WHERE key = 'sidebar'").run(JSON.stringify(state));
    return state;
  }

  forgetThread(id: string): ThreadSidebarState | undefined {
    const state = this.sidebar();
    if (!state || (!state.pinned.includes(id) && !state.archived.includes(id))) return;
    state.pinned = state.pinned.filter(threadId => threadId !== id);
    state.archived = state.archived.filter(threadId => threadId !== id);
    this.db.prepare("UPDATE worktree_settings SET value_json = ? WHERE key = 'sidebar'").run(JSON.stringify(state));
    return state;
  }

  private stored(): WorktreeSettings {
    const row = this.db.prepare("SELECT value_json FROM worktree_settings WHERE key = 'snapshot'").get() as
      | { value_json: string }
      | undefined;
    return row ? JSON.parse(row.value_json) : { rootPath: "" };
  }

  get(): WorktreeSettingsSnapshot {
    const settings = this.stored();
    if (typeof settings.rootPath !== "string" || (settings.rootPath && !path.isAbsolute(settings.rootPath)))
      throw new Error("工作树根目录设置无效，请重新保存。");
    return { ...settings, ...this.policy(settings), defaultRootPath: this.defaultRootPath };
  }

  resolvedRootPath(): string {
    const settings = this.get();
    return settings.rootPath || settings.defaultRootPath;
  }

  async save(value: unknown): Promise<WorktreeSettingsSnapshot> {
    if (!value || typeof value !== "object" || !("rootPath" in value) || typeof value.rootPath !== "string")
      throw new Error("无效的工作树设置。");
    const policy = this.policy({ ...this.stored(), ...value, rootPath: value.rootPath });
    const rootPath = value.rootPath.trim();
    if (rootPath && !path.isAbsolute(rootPath)) throw new Error("工作树根目录必须是绝对路径。");
    const normalized = rootPath ? path.resolve(rootPath) : "";
    // Verify the directory before saving. Errors remain visible; never switch roots silently.
    await fs.mkdir(normalized || this.defaultRootPath, { recursive: true });
    await fs.access(normalized || this.defaultRootPath, fs.constants.W_OK);
    this.db
      .prepare(`INSERT INTO worktree_settings (key, value_json) VALUES ('snapshot', ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`)
      .run(JSON.stringify({ rootPath: normalized, ...policy }));
    return this.get();
  }
}
