import type { DatabaseSync } from "node:sqlite";
import type {
  CandidateModelInput,
  CandidateModelView,
  ProviderConfigInput,
  ProviderConfigView,
} from "../shared/ipc";
import { candidateEndpoints } from "../shared/provider-endpoints";

const mediaTables = [
  ["video_generation_settings", "candidate_model_id", "视频生成", null],
  ["asr_profiles", "candidate_model_id", "语音输入", "asr"],
  ["tts_profiles", "candidate_model_id", "语音合成", "tts"],
  ["tts_read_aloud_settings", "candidate_model_id", "在线朗读", null],
  ["image_generation_profiles", "candidate_model_id", "创意绘画", "image"],
  ["image_generation_profiles", "edit_candidate_model_id", "图片编辑", null],
] as const;

function hasColumn(db: DatabaseSync, table: string, column: string) {
  return db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name=?").get(table, column) != null;
}

export function reconcilePreparedMigrations(db: DatabaseSync) {
  for (const [table, column, , feature] of mediaTables) {
    if (!feature || !hasColumn(db, table, column)) continue;
    db.prepare(`UPDATE media_candidate_migrations SET status='bound'
      WHERE feature=? AND status!='bound' AND EXISTS (
        SELECT 1 FROM ${table} p WHERE p.id=profile_id AND p.${column}=candidate_id
        AND EXISTS (SELECT 1 FROM provider_candidate_models c WHERE c.id=p.${column})
      )`).run(feature);
  }
  // A migrated old reader can refer to a profile used only as provenance; the
  // active reader owns its own route even after its synthesis preset is archived.
  if (
    hasColumn(db, "tts_read_aloud_settings", "candidate_model_id") &&
    hasColumn(db, "tts_read_aloud_settings", "profile_id")
  ) {
    db.exec(`UPDATE media_candidate_migrations SET status='bound'
      WHERE feature='tts' AND status!='bound' AND EXISTS (
        SELECT 1 FROM tts_read_aloud_settings r WHERE r.profile_id=media_candidate_migrations.profile_id
        AND r.candidate_model_id=media_candidate_migrations.candidate_id
        AND EXISTS (SELECT 1 FROM provider_candidate_models c WHERE c.id=r.candidate_model_id)
      )`);
  }
}

/** Only preference IDs and labels are inspected; artifacts and legacy key columns are never read. */
export function mediaBindings(db: DatabaseSync, candidateId: string): string[] {
  const labels = new Set<string>();
  for (const [table, column, label] of mediaTables) {
    if (!hasColumn(db, table, column)) continue;
    const name = table === "video_generation_settings" || table === "tts_read_aloud_settings" ? "''" : "name";
    const settings =
      table === "asr_profiles"
        ? "asr_global_settings"
        : table === "tts_profiles"
          ? "tts_settings"
          : table === "image_generation_profiles"
            ? "image_generation_settings"
            : undefined;
    // A selected model stays protected when its feature is switched off. Archived
    // rows aren't live references even if an old schema or sync payload still lists them.
    const activeProfile =
      settings && hasColumn(db, settings, "active_profile_id")
        ? ` AND id = (SELECT active_profile_id FROM ${settings} WHERE singleton=1)`
        : "";
    const apiOnly =
      table === "image_generation_profiles" && hasColumn(db, table, "provider")
        ? " AND provider NOT IN ('codex', 'chatgpt_web')"
        : "";
    const rows = db
      .prepare(`SELECT ${name} AS label FROM ${table} WHERE ${column}=?${activeProfile}${apiOnly}`)
      .all(candidateId);
    for (const row of rows) labels.add(row.label ? label + " · " + String(row.label) : label);
  }
  for (const table of ["project_orchestration_settings", "project_harness_settings"]) {
    if (!hasColumn(db, table, "selection_json")) continue;
    const used = db
      .prepare(`SELECT 1 FROM ${table}, json_tree(CASE WHEN json_valid(selection_json) THEN selection_json ELSE '{}' END)
      WHERE key='candidateModelId' AND value=? LIMIT 1`)
      .get(candidateId);
    if (used) labels.add("项目主模型");
  }
  return [...labels];
}

export function assertCandidateUnbound(references: readonly string[]) {
  if (references.length)
    throw new Error(
      "仍在使用此候选模型：" + references.join("、") + "。请先更换或解除对应的模型绑定，或另建用法。",
    );
}

export function candidateMeaningChanged(current: CandidateModelView, input: CandidateModelInput): boolean {
  return (
    current.providerId !== input.providerId ||
    current.modelId !== input.modelId.trim() ||
    (input.endpointId !== undefined && input.endpointId !== current.endpointId) ||
    (input.apiCompat !== undefined && input.apiCompat !== current.apiCompat) ||
    (input.baseUrl !== undefined && input.baseUrl !== current.baseUrl) ||
    (input.requestPath !== undefined && input.requestPath !== current.requestPath) ||
    (input.version !== undefined && input.version !== current.version) ||
    (input.capabilities !== undefined &&
      current.capabilities?.some((cap) => !input.capabilities?.includes(cap)) === true)
  );
}

export function checkProviderEdit(
  current: ProviderConfigView,
  input: ProviderConfigInput,
  candidates: readonly CandidateModelView[],
  references: (id: string) => string[],
) {
  const target = new URL(input.baseUrl).origin;
  let previousOrigin: string | undefined;
  // ProviderStore deliberately masks invalid legacy addresses in settings. Their original
  // credential scope is unknown: confirmation alone must not attach an old key to a new host.
  try {
    previousOrigin = new URL(current.baseUrl).origin;
  } catch {
    // Keep the old address unavailable instead of surfacing its contents.
  }
  if (!previousOrigin && current.hasApiKey && !input.apiKey?.trim()) {
    throw new Error("旧服务地址无效，无法核对原密钥的授权范围。请重新输入 API Key 后保存。");
  }
  if (
    previousOrigin &&
    target !== previousOrigin &&
    current.hasApiKey &&
    !input.apiKey?.trim() &&
    input.confirmedCredentialOrigin !== target
  ) {
    throw new Error("请先确认是否授权将已保存的服务商凭据发送到 " + target + "。");
  }
  const next = candidateEndpoints({ ...current, ...input }, "");
  for (const candidate of candidates) {
    const endpoint = next.find((e) => e.id === (candidate.endpointId ?? "default"));
    if (
      !endpoint ||
      endpoint.apiCompat !== candidate.apiCompat ||
      (endpoint.baseUrl || input.baseUrl).replace(/\/+$/, "") !== candidate.baseUrl?.replace(/\/+$/, "") ||
      endpoint.requestPath !== (candidate.requestPath ?? "") ||
      endpoint.version !== candidate.version ||
      (endpoint.versionPolicy ?? "append") !== (candidate.versionPolicy ?? "append")
    ) {
      assertCandidateUnbound(references(candidate.id));
    }
  }
}
