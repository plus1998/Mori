/** Offline, copy-only migration rehearsal. No source DB, application settings, or production install is mutated.
 * Usage: bun apps/desktop/scripts/assistant-topic-migrate.ts --source-db <path> --state <path> --owner-id <principal> [--target <new-directory>]
 * Without --target uses temporary rehearsal directory and removes its copies after reporting counts.
 * The source DB must be quiesced; explicit target is staged output, NOT an in-place migration or rollback. */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { OperatorStore } from "../src/main/operator-store";
import { readLegacyMetadata, snapshotStateBeforeMigration } from "../src/main/mori-topic-migration";

const { values } = parseArgs({
  options: {
    "source-db": { type: "string" },
    state: { type: "string" },
    "owner-id": { type: "string" },
    target: { type: "string" },
    "confirm-offline": { type: "boolean" },
  },
});
if (!values["source-db"] || !values.state || !values["owner-id"] || !values["confirm-offline"])
  throw new Error(
    "Requires --source-db, --state, --owner-id and --confirm-offline. Does not alter source files.",
  );
const data = readLegacyMetadata(values.state);
const persistent = values.target !== undefined;
const dir = persistent
  ? path.resolve(values.target!)
  : fs.mkdtempSync(path.join(os.tmpdir(), "mori-topic-migration-"));
if (persistent) fs.mkdirSync(dir, { recursive: false, mode: 0o700 });
const destination = path.join(dir, "store.sqlite");
const source = new DatabaseSync(values["source-db"], { readOnly: true });
const srcTables = [
  "assistant_work_items",
  "assistant_work_item_logs",
  "assistant_executions",
  "dispatch_jobs",
  "im_inbound_events",
  "im_outbox",
  "principals",
  "principal_identities",
  "im_channels",
  "im_outbound_messages",
  "im_message_batches",
  "im_single_approvals",
  "operator_request_cards",
  "operator_doc_write_requests",
  "operator_memories",
  "operator_memory_proposals",
  "operator_knowledge_docs",
];
const counts = (d: DatabaseSync) =>
  Object.fromEntries(
    srcTables
      .filter((n) => d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(n))
      .map((n) => [n, d.prepare(`SELECT count(*) AS n FROM ${n}`).get()?.n]),
  );
const before = counts(source);
const contentTables = [
  "assistant_work_items",
  "assistant_work_item_logs",
  "assistant_executions",
  "dispatch_jobs",
  "im_inbound_events",
  "im_outbox",
  "im_message_batches",
  "im_single_approvals",
  "im_outbound_messages",
  "operator_request_cards",
  "operator_doc_write_requests",
  "principals",
  "principal_identities",
  "im_channels",
];
const oldColumns = Object.fromEntries(
  contentTables
    .filter((name) => Object.hasOwn(before, name))
    .map((name) => [
      name,
      source
        .prepare(`PRAGMA table_info(${name})`)
        .all()
        .map((c) => String(c.name))
        .filter((c) => !c.startsWith("topic_") && c !== "spec_revision"),
    ]),
);
function fingerprints(d: DatabaseSync) {
  return Object.fromEntries(
    Object.entries(oldColumns).map(([name, columns]) => {
      const hash = createHash("sha256");
      const selected = columns.map((c) => '"' + c.replaceAll('"', '""') + '"').join(",");
      const rows = d.prepare(`SELECT ${selected} FROM "${name}" ORDER BY ${selected}`).iterate();
      for (const row of rows)
        hash.update(JSON.stringify(row, (_k, v) => (typeof v === "bigint" ? String(v) : v)) + "\n");
      return [name, hash.digest("hex")];
    }),
  );
}
const originals = fingerprints(source);
let db: DatabaseSync | undefined;
try {
  source.prepare("VACUUM INTO ?").run(destination);
  fs.chmodSync(destination, 0o600);
  snapshotStateBeforeMigration(values.state, dir);
  const stage = new OperatorStore(destination, {
    isAvailable: () => false,
    encrypt: () => {
      throw new Error("No credentials");
    },
    decrypt: () => {
      throw new Error("No credentials");
    },
  });
  const result = stage.topics.applyLegacyMetadata(data, values["owner-id"]);
  stage.close();
  db = new DatabaseSync(destination);
  const after = counts(db);
  if (
    JSON.stringify(before) !== JSON.stringify(after) ||
    JSON.stringify(originals) !== JSON.stringify(fingerprints(db)) ||
    db.prepare("PRAGMA foreign_key_check").all().length ||
    Object.values(db.prepare("PRAGMA quick_check").get() ?? {})[0] !== "ok"
  )
    throw new Error("Migration validation failed; source unmodified, do not switch.");
  const report = {
    mode: persistent ? "staged-copy" : "dry-run",
    schemaVersion: 1,
    countsBefore: before,
    countsAfter: after,
    migration: result,
    integrity: "ok",
    legacyContentVerified: true,
    sourceModified: false,
    readyForCutover: false,
  };
  if (persistent)
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(report));
} finally {
  db?.close();
  source.close();
  if (!persistent) fs.rmSync(dir, { recursive: true, force: true });
}
