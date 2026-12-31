import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type AssistantProfileRecord,
  type CreateWorkAssistantInput,
  DEFAULT_WORK_ASSISTANT_ID,
  isValidAssistantId,
  PERSONAL_ASSISTANT_ID,
  type UpdateAssistantProfileInput,
} from "../shared/mori-assistants";
import { moriBrowserScopeId } from "../shared/browser";

export interface AssistantPaths {
  assistantId: string;
  rootDir: string;
  stateFilePath: string;
  vaultFilePath: string;
  codexHomeDir: string;
  workspaceDir: string;
  storeDbPath: string;
  knowledgeDir: string;
  browserScopeId: string;
  wechatFilePath?: string;
}

interface AssistantRegistryFile {
  version: 1;
  activeAssistantId: string;
  assistants: AssistantProfileRecord[];
}

export interface AssistantRegistryDeps {
  dataDir: string;
  /** Personal assistant workspace directory (preserved for backward compatibility, e.g. ~/Mori Workspace). */
  personalWorkspaceDir: string;
  /** Only injected on a verified fresh installation; never rewrites loaded metadata. */
  initialPersonalName?: string;
  now?: () => string;
}

function nowIso(custom?: () => string): string {
  return custom ? custom() : new Date().toISOString();
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function moveIfTargetMissing(source: string, target: string): boolean {
  if (!fs.existsSync(source)) return false;
  if (fs.existsSync(target)) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.renameSync(source, target);
  return true;
}

function moveSqliteBundleIfTargetMissing(sourceDb: string, targetDb: string): boolean {
  if (!fs.existsSync(sourceDb)) return false;
  if (fs.existsSync(targetDb)) return false;
  fs.mkdirSync(path.dirname(targetDb), { recursive: true });
  const tmpTarget = `${targetDb}.${process.pid}.${Date.now()}.tmp`;
  // Atomically materialize a clean, self-contained SQLite file via VACUUM INTO (merges WAL safely without sidecar issues).
  const db = new DatabaseSync(sourceDb);
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    const escapedTmp = tmpTarget.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedTmp}';`);
  } finally {
    db.close();
  }
  fs.renameSync(tmpTarget, targetDb);
  for (const candidate of [sourceDb, `${sourceDb}-wal`, `${sourceDb}-shm`]) {
    if (fs.existsSync(candidate)) {
      fs.rmSync(candidate, { force: true });
    }
  }
  return true;
}

export function resolveAssistantPaths(
  dataDir: string,
  personalWorkspaceDir: string,
  assistantId: string,
): AssistantPaths {
  if (!isValidAssistantId(assistantId)) {
    throw new Error(`无效的助理标识：${assistantId}`);
  }
  if (assistantId === PERSONAL_ASSISTANT_ID) {
    return {
      assistantId: PERSONAL_ASSISTANT_ID,
      rootDir: path.join(dataDir, "mori-assistant"),
      stateFilePath: path.join(dataDir, "mori-assistant.json"),
      vaultFilePath: path.join(dataDir, "mori-vault.json"),
      codexHomeDir: path.join(dataDir, "mori-assistant", "codex"),
      workspaceDir: path.resolve(personalWorkspaceDir),
      storeDbPath: path.join(dataDir, "mori-personal.sqlite"),
      knowledgeDir: path.join(dataDir, "personal-knowledge"),
      browserScopeId: moriBrowserScopeId(PERSONAL_ASSISTANT_ID),
      wechatFilePath: path.join(dataDir, "mori-wechat.json"),
    };
  }

  const rootDir = path.join(dataDir, "assistants", assistantId);
  return {
    assistantId,
    rootDir,
    stateFilePath: path.join(rootDir, "assistant.json"),
    vaultFilePath: path.join(rootDir, "vault.json"),
    codexHomeDir: path.join(rootDir, "codex"),
    workspaceDir: path.join(rootDir, "workspace"),
    storeDbPath: path.join(rootDir, "store.sqlite"),
    knowledgeDir: path.join(rootDir, "knowledge"),
    browserScopeId: moriBrowserScopeId(assistantId),
  };
}

/**
 * Global registry of Mori assistant instances (1 built-in personal assistant + N work assistants).
 * Handles atomic persistence, physical path resolution, and lossless legacy migration.
 */
export class AssistantRegistry {
  readonly filePath: string;
  private state: AssistantRegistryFile;
  private initialized = false;

  constructor(private readonly deps: AssistantRegistryDeps) {
    this.filePath = path.join(deps.dataDir, "mori-assistants.json");
    const ts = nowIso(deps.now);
    this.state = {
      version: 1,
      activeAssistantId: PERSONAL_ASSISTANT_ID,
      assistants: [
        {
          id: PERSONAL_ASSISTANT_ID,
          kind: "personal",
          name: deps.initialPersonalName ?? "Mori",
          roleTitle: "个人助理",
          description: "帮我打理日常事务、整理资料、跟进待办和查办工作事项，既能随时聊天，也能操作浏览器与电脑协助完成任务。",
          createdAt: ts,
          updatedAt: ts,
        },
      ],
    };
  }

  initialize(): { migratedLegacyOperator: boolean } {
    if (this.initialized) return { migratedLegacyOperator: false };
    this.initialized = true;

    let loadedFromDisk = false;
    if (fs.existsSync(this.filePath)) {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<AssistantRegistryFile>;
      if (parsed.version !== 1 || !Array.isArray(parsed.assistants)) {
        throw new Error(`助理注册表文件无效，原文件已保留：${this.filePath}`);
      }
      const validAssistants: AssistantProfileRecord[] = [];
      const seen = new Set<string>();
      for (const item of parsed.assistants) {
        if (!item || typeof item !== "object" || !isValidAssistantId(item.id) || seen.has(item.id)) {
          continue;
        }
        seen.add(item.id);
        validAssistants.push({
          id: item.id,
          kind: item.id === PERSONAL_ASSISTANT_ID ? "personal" : "work",
          name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : item.id,
          roleTitle:
            typeof item.roleTitle === "string"
              ? item.roleTitle.trim()
              : item.id === PERSONAL_ASSISTANT_ID
                ? "个人助理"
                : "工作助理",
          description: typeof item.description === "string" ? item.description.trim() : "",
          createdAt: typeof item.createdAt === "string" ? item.createdAt : nowIso(this.deps.now),
          updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : nowIso(this.deps.now),
        });
      }
      this.state = {
        version: 1,
        activeAssistantId:
          typeof parsed.activeAssistantId === "string" && seen.has(parsed.activeAssistantId)
            ? parsed.activeAssistantId
            : PERSONAL_ASSISTANT_ID,
        assistants: validAssistants,
      };
      loadedFromDisk = true;
    }

    let dirty = !loadedFromDisk;
    const ts = nowIso(this.deps.now);

    // Ensure built-in personal assistant always exists at index 0.
    const existingPersonalIdx = this.state.assistants.findIndex((a) => a.id === PERSONAL_ASSISTANT_ID);
    if (existingPersonalIdx === -1) {
      this.state.assistants.unshift({
        id: PERSONAL_ASSISTANT_ID,
        kind: "personal",
        name: "Mori",
        roleTitle: "个人助理",
        description: "帮我打理日常事务、整理资料、跟进待办和查办工作事项，既能随时聊天，也能操作浏览器与电脑协助完成任务。",
        createdAt: ts,
        updatedAt: ts,
      });
      dirty = true;
    } else if (existingPersonalIdx > 0) {
      const [personal] = this.state.assistants.splice(existingPersonalIdx, 1);
      if (personal) this.state.assistants.unshift(personal);
      dirty = true;
    }

    // Lossless legacy migration: upgrade legacy `<userData>/mori-operator.sqlite` + `operator-knowledge/`
    // into `assistants/work_default/` without touching personal data.
    const legacyOperatorDb = path.join(this.deps.dataDir, "mori-operator.sqlite");
    const legacyKnowledgeDir = path.join(this.deps.dataDir, "operator-knowledge");
    const workDefaultPaths = this.resolvePaths(DEFAULT_WORK_ASSISTANT_ID);
    const hasLegacyOperator = fs.existsSync(legacyOperatorDb) || fs.existsSync(legacyKnowledgeDir);
    let migratedLegacyOperator = false;

    if (hasLegacyOperator) {
      const movedDb = moveSqliteBundleIfTargetMissing(legacyOperatorDb, workDefaultPaths.storeDbPath);
      const movedKnowledge = moveIfTargetMissing(legacyKnowledgeDir, workDefaultPaths.knowledgeDir);
      migratedLegacyOperator = movedDb || movedKnowledge;
      if (!this.state.assistants.some((a) => a.id === DEFAULT_WORK_ASSISTANT_ID)) {
        this.state.assistants.push({
          id: DEFAULT_WORK_ASSISTANT_ID,
          kind: "work",
          name: "Kai",
          roleTitle: "工作助理",
          description: "团队协作、飞书工作沟通、项目需求分诊与工程任务派发。",
          createdAt: ts,
          updatedAt: ts,
        });
        dirty = true;
      }
    }

    const defaultWork = this.state.assistants.find((a) => a.id === DEFAULT_WORK_ASSISTANT_ID);
    if (defaultWork && defaultWork.name === "工作伙伴") {
      defaultWork.name = "Kai";
      defaultWork.updatedAt = ts;
      dirty = true;
    }

    if (!this.state.assistants.some((a) => a.id === this.state.activeAssistantId)) {
      this.state.activeAssistantId = PERSONAL_ASSISTANT_ID;
      dirty = true;
    }

    if (dirty) {
      this.persist();
    }
    return { migratedLegacyOperator };
  }

  private persist(): void {
    writeJsonAtomic(this.filePath, this.state);
  }

  list(): AssistantProfileRecord[] {
    return this.state.assistants.map((item) => ({ ...item }));
  }

  get(assistantId: string): AssistantProfileRecord | undefined {
    const found = this.state.assistants.find((item) => item.id === assistantId);
    return found ? { ...found } : undefined;
  }

  require(assistantId: string): AssistantProfileRecord {
    const found = this.get(assistantId);
    if (!found) {
      throw new Error(`未找到助理实例：${assistantId}`);
    }
    return found;
  }

  resolvePaths(assistantId: string): AssistantPaths {
    return resolveAssistantPaths(this.deps.dataDir, this.deps.personalWorkspaceDir, assistantId);
  }

  getActiveAssistantId(): string {
    return this.state.activeAssistantId;
  }

  setActiveAssistantId(assistantId: string): string {
    this.require(assistantId);
    if (this.state.activeAssistantId !== assistantId) {
      this.state.activeAssistantId = assistantId;
      this.persist();
    }
    return this.state.activeAssistantId;
  }

  createWorkAssistant(input: CreateWorkAssistantInput): AssistantProfileRecord {
    const name = input.name.trim();
    if (!name || name.length > 60) {
      throw new Error("工作助理名称需要 1–60 个字符。");
    }
    const roleTitle = (input.roleTitle ?? "").trim().slice(0, 60) || "工作助理";
    const description = (input.description ?? "").trim().slice(0, 500);
    const id = `work_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const ts = nowIso(this.deps.now);
    const record: AssistantProfileRecord = {
      id,
      kind: "work",
      name,
      roleTitle,
      description,
      createdAt: ts,
      updatedAt: ts,
    };
    const paths = this.resolvePaths(id);
    fs.mkdirSync(paths.rootDir, { recursive: true });
    fs.mkdirSync(paths.workspaceDir, { recursive: true });
    fs.mkdirSync(paths.knowledgeDir, { recursive: true });
    this.state.assistants.push(record);
    this.persist();
    return { ...record };
  }

  updateMeta(input: UpdateAssistantProfileInput): AssistantProfileRecord {
    const idx = this.state.assistants.findIndex((item) => item.id === input.assistantId);
    if (idx === -1) {
      throw new Error(`未找到助理实例：${input.assistantId}`);
    }
    const current = this.state.assistants[idx]!;
    const nextName = input.name !== undefined ? input.name.trim() : current.name;
    if (!nextName || nextName.length > 60) {
      throw new Error("助理名称需要 1–60 个字符。");
    }
    const nextRoleTitle =
      input.roleTitle !== undefined ? input.roleTitle.trim().slice(0, 60) : current.roleTitle;
    const nextDescription =
      input.description !== undefined ? input.description.trim().slice(0, 500) : current.description;
    const updated: AssistantProfileRecord = {
      ...current,
      name: nextName,
      roleTitle: nextRoleTitle,
      description: nextDescription,
      updatedAt: nowIso(this.deps.now),
    };
    this.state.assistants[idx] = updated;
    this.persist();
    return { ...updated };
  }

  deleteWorkAssistant(assistantId: string, options?: { deleteData?: boolean }): boolean {
    if (assistantId === PERSONAL_ASSISTANT_ID) {
      throw new Error("内置个人助理不可删除。");
    }
    const idx = this.state.assistants.findIndex((item) => item.id === assistantId);
    if (idx === -1) return false;
    this.state.assistants.splice(idx, 1);
    if (this.state.activeAssistantId === assistantId) {
      this.state.activeAssistantId = PERSONAL_ASSISTANT_ID;
    }
    this.persist();
    if (options?.deleteData !== false) {
      const paths = this.resolvePaths(assistantId);
      if (fs.existsSync(paths.rootDir)) {
        fs.rmSync(paths.rootDir, { recursive: true, force: true });
      }
    }
    return true;
  }
}
