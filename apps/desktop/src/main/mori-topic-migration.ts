import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";

export const TOPIC_SCHEMA_VERSION = 1;

/** The caller must own the active DB connection. VACUUM INTO produces a standalone
 * coherent snapshot (including committed WAL pages) without copying raw sidecars. */
export function backupBeforeTopicUpgrade(db: DatabaseSync, dbPath: string): string | undefined {
  const table = (name: string) =>
    Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  let migration="pre-topic-v1";
  if (table("assistant_topic_schema")) {
    const current = db.prepare("SELECT version FROM assistant_topic_schema WHERE singleton=1").get()?.version;
    if (current !== TOPIC_SCHEMA_VERSION) throw new Error("话题数据库版本不受支持；停止打开以保留原数据。");
    if(!table("assistant_work_items")||db.prepare("PRAGMA table_info(assistant_work_items)").all().some(r=>r.name==="topic_rework_fence_json"))return;
    migration="pre-topic-review-state";
  }
  if (!table("assistant_work_items")) return;
  const backupDir = path.join(path.dirname(dbPath), "topic-migration-backups");
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  // A previously staged snapshot may predate a rollback to the legacy version and subsequent writes.
  // Never silently reuse it as the current pre-upgrade backup.
  const target = path.join(
    backupDir,
    path.basename(dbPath) +
      "."+migration+"." +
      new Date().toISOString().replaceAll(":", "-") +
      "." +
      randomUUID() +
      ".sqlite",
  );
  const temp = target + "." + process.pid + ".tmp";
  if (fs.existsSync(temp)) throw new Error("发现未核对的中断迁移备份，请先恢复/核查。");
  try {
    db.exec("PRAGMA busy_timeout=5000");
    db.prepare("VACUUM INTO ?").run(temp);
    fs.chmodSync(temp, 0o600);
    const check = new DatabaseSync(temp, { readOnly: true });
    try {
      const r = check.prepare("PRAGMA quick_check").get();
      if (Object.values(r ?? {})[0] !== "ok") throw new Error("SQLite 迁移备份未通过检查。");
    } finally {
      check.close();
    }
    // Link rather than overwrite: if another owner committed a backup, do not destroy it.
    fs.linkSync(temp, target);
    fs.rmSync(temp);
    return target;
  } catch (error) {
    throw new Error("无法创建话题迁移备份，未升级数据库", { cause: error });
  }
}

export interface LegacyAssistantMetadata {
  sessions: Array<{
    threadId: string;
    title: string;
    imPlatform?: string;
    introducedChannels?: readonly string[];
  }>;
  imSessionByKey?: Record<string, string>;
}
/** Copy only known metadata. Do not emit it or any legacy secrets in reports. */
export function readLegacyMetadata(stateFile: string): LegacyAssistantMetadata {
  const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  if (parsed.version !== 1 || !Array.isArray(parsed.sessions)) throw new Error("不支持的旧版助理元数据版本");
  const sessions: LegacyAssistantMetadata["sessions"] = parsed.sessions.map((s: Record<string, unknown>) => {
    if (typeof s.threadId !== "string" || typeof s.title !== "string") throw new Error("无效旧版会话元数据");
    return {
      threadId: s.threadId,
      title: s.title,
      ...(typeof s.imPlatform === "string" ? { imPlatform: s.imPlatform } : {}),
      ...(Array.isArray(s.introducedChannels)
        ? { introducedChannels: s.introducedChannels.filter((x): x is string => typeof x === "string") }
        : {}),
    };
  });
  const imSessionByKey = parsed.imSessionByKey ?? {};
  if (
    typeof imSessionByKey !== "object" ||
    Array.isArray(imSessionByKey) ||
    Object.values(imSessionByKey).some((v) => typeof v !== "string")
  )
    throw new Error("无效旧版消息范围绑定");
  return { sessions, imSessionByKey };
}
export function snapshotStateBeforeMigration(stateFile: string, backupDir: string): string {
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const digest = createHash("sha256").update(fs.readFileSync(stateFile)).digest("hex");
  const filename = path.join(backupDir, "assistant-state-v1-" + digest + ".json");
  if (!fs.existsSync(filename)) {
    fs.copyFileSync(stateFile, filename, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(filename, 0o600);
  }
  return filename;
}
