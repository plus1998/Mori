import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { ProviderCredentials, type ProviderSecretCodec } from "./provider-credentials";

// Dependency order for restoration. Never capture artifacts, conversations, login pools or unrelated settings.
const tables = [
  "provider_configs",
  "provider_candidate_models",
  "asr_settings",
  "asr_profiles",
  "asr_global_settings",
  "tts_profiles",
  "tts_settings",
  "tts_read_aloud_settings",
  "image_generation_profiles",
  "image_generation_settings",
  "media_candidate_migrations",
] as const;
type Table = (typeof tables)[number];
type Row = Record<string, string | number | null>;
type Snapshot = Partial<Record<Table, Row[]>>;
type Encoded = {
  version: number;
  state: "fresh" | "captured" | "sealed" | "restored";
  encrypted_snapshot: string;
  encrypted_seal: string;
};

const VERSION = 1;
const INVALID = "多媒体迁移快照不可用，无法安全恢复。";
const CHANGED = "迁移后配置已新增、删除或修改，请先核对并备份差异，不能直接覆盖。";

function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("SAVEPOINT media_migration_snapshot");
  try {
    const result = work();
    db.exec("RELEASE media_migration_snapshot");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO media_migration_snapshot; RELEASE media_migration_snapshot");
    throw error;
  }
}

function quote(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

function schema(db: DatabaseSync, table: Table) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  const names = columns.map((column) => String(column.name));
  const keys = columns
    .filter((column) => column.pk)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((column) => String(column.name));
  if (names.length && !keys.length) throw new Error(INVALID);
  return { names, keys };
}

function snapshot(db: DatabaseSync): Snapshot {
  const data: Snapshot = {};
  for (const table of tables) {
    const { names, keys } = schema(db, table);
    if (!names.length) continue;
    const rows = db.prepare(`SELECT * FROM ${table} ORDER BY ${keys.map(quote).join(", ")}`).all();
    for (const row of rows) {
      if (
        !Object.values(row).every(
          (value) =>
            value === null ||
            typeof value === "string" ||
            (typeof value === "number" && Number.isFinite(value)),
        )
      )
        throw new Error(INVALID);
    }
    data[table] = rows as Row[];
  }
  return data;
}

function read(db: DatabaseSync): Encoded | undefined {
  return db.prepare("SELECT * FROM media_migration_snapshots WHERE version = ?").get(VERSION) as
    | Encoded
    | undefined;
}

function decrypt(codec: ProviderSecretCodec, cipher: string): string {
  try {
    if (!codec.isAvailable() || !cipher || cipher.startsWith("plain:")) throw new Error();
    const raw = codec.decrypt(cipher);
    if (!raw || raw === cipher) throw new Error();
    return raw;
  } catch {
    throw new Error(INVALID);
  }
}

function protect(codec: ProviderSecretCodec, raw: string): string {
  try {
    if (!codec.isAvailable()) throw new Error();
    const cipher = codec.encrypt(raw);
    if (decrypt(codec, cipher) !== raw) throw new Error();
    return cipher;
  } catch {
    throw new Error(INVALID);
  }
}

function decode(row: Encoded, codec: ProviderSecretCodec): Snapshot {
  const data = JSON.parse(decrypt(codec, row.encrypted_snapshot)) as { version: number; tables: Snapshot };
  if (
    data.version !== VERSION ||
    !data.tables ||
    !Object.keys(data.tables).every(
      (name) => tables.includes(name as Table) && Array.isArray(data.tables[name as Table]),
    )
  ) {
    throw new Error(INVALID);
  }
  return data.tables;
}

function fingerprint(row: Encoded, current: Snapshot): string {
  return createHash("sha256").update(row.encrypted_snapshot).update(JSON.stringify(current)).digest("hex");
}

/** Run before opening any of the four stores. Never overwrite the first pre-upgrade snapshot. */
export function captureMediaMigrationSnapshot(db: DatabaseSync, codec: ProviderSecretCodec): boolean {
  try {
    return transaction(db, () => {
      db.exec(`CREATE TABLE IF NOT EXISTS media_migration_snapshots (
        version INTEGER PRIMARY KEY, state TEXT NOT NULL, encrypted_snapshot TEXT NOT NULL,
        encrypted_seal TEXT NOT NULL, created_at TEXT NOT NULL
      )`);
      const prior = read(db);
      if (prior) {
        if (prior.state === "fresh") return true;
        if (prior.state !== "captured" && prior.state !== "sealed") return false;
        decode(prior, codec);
        return true;
      }
      const data = snapshot(db);
      const empty = !Object.values(data).some((rows) => rows.length > 0);
      const encrypted = empty ? "" : protect(codec, JSON.stringify({ version: VERSION, tables: data }));
      db.prepare("INSERT INTO media_migration_snapshots VALUES (?, ?, ?, '', ?)").run(
        VERSION,
        empty ? "fresh" : "captured",
        encrypted,
        new Date().toISOString(),
      );
      return true;
    });
  } catch {
    // Do not persist error strings from the keychain or the user's rows.
    return false;
  }
}

/** Run after the last feature migration, before accepting edits. Subsequent launches cannot re-baseline edits. */
export function sealMediaMigrationSnapshot(db: DatabaseSync, codec: ProviderSecretCodec): boolean {
  try {
    return transaction(db, () => {
      const row = read(db);
      if (!row || row.state === "restored") return false;
      if (row.state === "fresh" || row.state === "sealed") return true;
      decode(row, codec);
      const seal = protect(codec, fingerprint(row, snapshot(db)));
      db.prepare(
        "UPDATE media_migration_snapshots SET state = 'sealed', encrypted_seal = ? WHERE version = ?",
      ).run(seal, VERSION);
      return true;
    });
  } catch {
    return false;
  }
}

function keyFor(row: Row, keys: string[]): string {
  if (keys.some((key) => row[key] == null)) throw new Error(INVALID);
  return JSON.stringify(keys.map((key) => row[key]));
}

/** Offline maintenance only. No startup, network-failure or request path calls this operation.
 * Restores configuration rows, not executable schema SQL. Keep the upgraded credential columns protected.
 */
export function restoreMediaMigrationSnapshot(
  db: DatabaseSync,
  codec: ProviderSecretCodec,
  options: { version: 1; confirm: true },
): void {
  if (options?.version !== VERSION || options.confirm !== true) throw new Error("请明确确认恢复的快照版本。");
  transaction(db, () => {
    const row = read(db);
    if (row?.state !== "sealed") throw new Error(INVALID);
    const original = decode(row, codec);
    const current = snapshot(db);
    if (decrypt(codec, row.encrypted_seal) !== fingerprint(row, current)) throw new Error(CHANGED);
    const credentials = new ProviderCredentials(db, codec);
    // Remove only migration-created rows (including its ledger) after verifying the complete post-migration state.
    for (const table of [...tables].reverse()) {
      const { keys } = schema(db, table);
      if (!keys.length) {
        if (original[table]?.length) throw new Error(INVALID);
        continue;
      }
      const keep = new Set((original[table] ?? []).map((record) => keyFor(record, keys)));
      const remove = db.prepare(
        `DELETE FROM ${table} WHERE ${keys.map((key) => quote(key) + " = ?").join(" AND ")}`,
      );
      for (const record of current[table] ?? []) {
        if (!keep.has(keyFor(record, keys))) remove.run(...keys.map((key) => record[key] ?? null));
      }
    }
    for (const table of tables) {
      const records = original[table];
      if (!records?.length) continue;
      const { names, keys } = schema(db, table);
      const previous = new Map((current[table] ?? []).map((record) => [keyFor(record, keys), record]));
      for (const record of records) {
        const live = previous.get(keyFor(record, keys));
        if (Object.keys(record).some((column) => !names.includes(column))) throw new Error(INVALID);
        const restored = { ...record };
        let key: string | undefined;
        let proxy: string | undefined;
        if (table === "provider_configs") {
          if (!names.includes("encrypted_api_key") || !names.includes("encrypted_upstream_proxy_url"))
            throw new Error(INVALID);
          if (record.api_key) {
            if (record.encrypted_api_key) throw new Error(INVALID);
            key = String(record.api_key);
            restored.api_key = "";
          }
          if (record.upstream_proxy_url && !record.encrypted_upstream_proxy_url) {
            proxy = String(record.upstream_proxy_url);
            restored.upstream_proxy_url = "";
          }
          // Old inline endpoint copies were materialised as references. Retain the normalized supplier data.
          const usedInlineEndpoints = original.provider_candidate_models?.some(
            (model) => model.provider_id === record.id && !("endpoint_id" in model),
          );
          if (live && (!("endpoints_json" in record) || usedInlineEndpoints))
            restored.endpoints_json = live.endpoints_json ?? "[]";
        } else if (table === "provider_candidate_models" && live && !("endpoint_id" in record)) {
          for (const column of [
            "base_url",
            "request_path",
            "version",
            "api_compat",
            "token_count_mode",
            "endpoint_id",
          ]) {
            if (names.includes(column)) restored[column] = live[column] ?? null;
          }
        }
        const fields = Object.keys(restored);
        const updates = names
          .filter((name) => !keys.includes(name))
          .map((name) => quote(name) + " = excluded." + quote(name));
        db.prepare(`INSERT INTO ${table} (${fields.map(quote).join(", ")})
          VALUES (${fields.map(() => "?").join(", ")})
          ON CONFLICT (${keys.map(quote).join(", ")}) DO ${updates.length ? "UPDATE SET " + updates.join(", ") : "NOTHING"}`).run(
          ...fields.map((field) => restored[field] ?? null),
        );
        if (table === "provider_configs") credentials.save(String(record.id), undefined, key, proxy);
      }
    }
    if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error(INVALID);
    db.prepare("UPDATE media_migration_snapshots SET state = 'restored' WHERE version = ?").run(VERSION);
  });
}
