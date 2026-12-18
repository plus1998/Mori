import { createHash } from "node:crypto";
import fsSync from "node:fs";
import path from "node:path";

const QUEUE_DIRECTORY = "eco-pending-spawns";
const FORCED_PLAN_DELEGATION_DIRECTORY = "eco-forced-plan-delegations";
const PAYLOAD_MAX_AGE_MS = 60 * 60 * 1_000;

export interface CodexSpawnPayload {
  agentRole?: string;
  message?: string;
  taskName?: string;
  toolUseId?: string;
  sessionId?: string;
  turnId?: string;
}

export interface CodexSpawnPayloadMatchInput {
  toolUseId?: string;
  sessionId?: string;
  turnId?: string;
  /** A protected project turn never consumes the legacy call-ID-only queue. */
  projectOnly?: boolean;
}

/** Directory of immutable per-call payloads; retained name for API compatibility. */
export function codexSpawnRoleQueuePath(codexHomeDir: string): string {
  return path.join(codexHomeDir, QUEUE_DIRECTORY);
}

export function codexSpawnPayloadPath(codexHomeDir: string, toolUseId: string): string {
  const callId = toolUseId.trim();
  if (!callId) {
    throw new Error("Codex spawn payload requires tool_use_id.");
  }
  const encodedCallId = Buffer.from(callId, "utf8").toString("base64url");
  return path.join(codexSpawnRoleQueuePath(codexHomeDir), `${encodedCallId}.json`);
}

function codexProjectSpawnPayloadPath(codexHomeDir: string, sessionId: string, turnId: string, callId: string): string {
  const digest = createHash("sha256").update(JSON.stringify([sessionId, turnId, callId])).digest("hex");
  return path.join(codexSpawnRoleQueuePath(codexHomeDir), `project.${digest}.json`);
}

export function clearCodexSpawnPayloadQueueSync(codexHomeDir: string): void {
  fsSync.rmSync(codexSpawnRoleQueuePath(codexHomeDir), { recursive: true, force: true });
}

/** Test/diagnostic helper using the same exclusive per-call write as the hook. */
export function writeCodexSpawnPayloadSync(
  codexHomeDir: string,
  payload: CodexSpawnPayload,
  at = Date.now(),
): string {
  const toolUseId = payload.toolUseId?.trim();
  if (!toolUseId) {
    throw new Error("Codex spawn payload requires tool_use_id.");
  }
  const sessionId = payload.sessionId?.trim();
  const turnId = payload.turnId?.trim();
  if (Boolean(sessionId) !== Boolean(turnId)) throw new Error("Codex project spawn payload requires native session and turn.");
  const payloadPath = sessionId && turnId
    ? codexProjectSpawnPayloadPath(codexHomeDir, sessionId, turnId, toolUseId)
    : codexSpawnPayloadPath(codexHomeDir, toolUseId);
  fsSync.mkdirSync(path.dirname(payloadPath), { recursive: true });
  fsSync.writeFileSync(
    payloadPath,
    `${JSON.stringify({
      ...(payload.agentRole?.trim() && { agentRole: payload.agentRole.trim().toLowerCase() }),
      ...(payload.message?.trim() && { message: payload.message.trim() }),
      ...(payload.taskName?.trim() && { task_name: payload.taskName.trim() }),
      tool_use_id: toolUseId,
      ...(sessionId && turnId && { session_id: sessionId, turn_id: turnId }),
      at,
    })}\n`,
    { encoding: "utf8", flag: "wx" },
  );
  return payloadPath;
}

/** Consume one exact project receipt, or use the existing legacy queue for an unprotected turn. */
export function dequeueCodexSpawnPayloadMatchingSync(
  codexHomeDir: string,
  input: CodexSpawnPayloadMatchInput,
): CodexSpawnPayload | undefined {
  purgeExpiredCodexSpawnPayloadsSync(codexHomeDir);
  const toolUseId = input.toolUseId?.trim();
  if (!toolUseId) return undefined;
  const sessionId = input.sessionId?.trim();
  const turnId = input.turnId?.trim();
  const consume = (payloadPath: string, matches: (payload: CodexSpawnPayload) => boolean) => {
    try {
      const parsed = parseCodexSpawnPayload(fsSync.readFileSync(payloadPath, "utf8"));
      if (parsed?.payload.toolUseId !== toolUseId || !matches(parsed.payload)) return undefined;
      fsSync.unlinkSync(payloadPath);
      return parsed.payload;
    } catch {
      return undefined;
    }
  };
  if (sessionId && turnId) {
    const project = consume(codexProjectSpawnPayloadPath(codexHomeDir, sessionId, turnId, toolUseId),
      payload => payload.sessionId === sessionId && payload.turnId === turnId);
    if (project) return project;
  }
  if (input.projectOnly) return undefined;
  return consume(codexSpawnPayloadPath(codexHomeDir, toolUseId), payload => !payload.sessionId && !payload.turnId);
}

export function purgeExpiredCodexSpawnPayloadsSync(codexHomeDir: string, now = Date.now()): number {
  const queueDir = codexSpawnRoleQueuePath(codexHomeDir);
  let entries: string[];
  try {
    entries = fsSync.readdirSync(queueDir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const payloadPath = path.join(queueDir, entry);
    let parsed: ParsedCodexSpawnPayload | undefined;
    try {
      parsed = parseCodexSpawnPayload(fsSync.readFileSync(payloadPath, "utf8"));
    } catch {
      // Corrupt queue files are not attribution evidence.
    }
    if (parsed && now - parsed.at <= PAYLOAD_MAX_AGE_MS) {
      continue;
    }
    try {
      fsSync.unlinkSync(payloadPath);
      removed += 1;
    } catch {
      // Another consumer may have removed it.
    }
  }
  return removed;
}

export interface CodexForcedPlanDelegationPayload {
  /** Sanitized Codex role id (matches the spawn_agent `agent_type`). */
  agentRole: string;
  /** Canonical task text that replaces the parent agent's spawn `message`. */
  canonicalTask: string;
  sessionId?: string;
  turnId?: string;
}

/** Directory holding one immutable one-shot forced-delegation arm per target role. */
export function codexForcedPlanDelegationDir(codexHomeDir: string): string {
  return path.join(codexHomeDir, FORCED_PLAN_DELEGATION_DIRECTORY);
}

export function codexForcedPlanDelegationPath(codexHomeDir: string, agentRole: string): string {
  const role = normalizeForcedPlanDelegationRole(agentRole);
  if (!role) {
    throw new Error("Codex forced plan delegation requires a target agent role.");
  }
  return path.join(
    codexForcedPlanDelegationDir(codexHomeDir),
    `${Buffer.from(role, "utf8").toString("base64url")}.json`,
  );
}

/**
 * Arm a one-shot forced delegation for the approved plan. The exclusive (`wx`) write
 * guarantees a single attempt per role until the companion spawn hook claims it.
 */
export function writeCodexForcedPlanDelegationSync(
  codexHomeDir: string,
  payload: CodexForcedPlanDelegationPayload,
  at = Date.now(),
): string {
  const agentRole = normalizeForcedPlanDelegationRole(payload.agentRole);
  if (!agentRole) {
    throw new Error("Codex forced plan delegation requires a target agent role.");
  }
  const canonicalTask = payload.canonicalTask?.trim();
  if (!canonicalTask) {
    throw new Error("Codex forced plan delegation requires the approved plan text.");
  }
  const filePath = codexForcedPlanDelegationPath(codexHomeDir, agentRole);
  fsSync.mkdirSync(path.dirname(filePath), { recursive: true });
  fsSync.writeFileSync(
    filePath,
    `${JSON.stringify({
      agentRole,
      canonicalTask,
      ...(payload.sessionId?.trim() && { sessionId: payload.sessionId.trim() }),
      ...(payload.turnId?.trim() && { turnId: payload.turnId.trim() }),
      at,
    })}\n`,
    { encoding: "utf8", flag: "wx" },
  );
  return filePath;
}

export function clearCodexForcedPlanDelegationsSync(codexHomeDir: string): void {
  fsSync.rmSync(codexForcedPlanDelegationDir(codexHomeDir), { recursive: true, force: true });
}

export function purgeExpiredCodexForcedPlanDelegationsSync(codexHomeDir: string, now = Date.now()): number {
  const directory = codexForcedPlanDelegationDir(codexHomeDir);
  let entries: string[];
  try {
    entries = fsSync.readdirSync(directory);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const filePath = path.join(directory, entry);
    let at: number | undefined;
    try {
      const parsed = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as { at?: number };
      at = typeof parsed.at === "number" && Number.isFinite(parsed.at) ? parsed.at : undefined;
    } catch {
      // Corrupt arms are not valid evidence and are purged below.
    }
    if (at !== undefined && now - at <= PAYLOAD_MAX_AGE_MS) {
      continue;
    }
    try {
      fsSync.unlinkSync(filePath);
      removed += 1;
    } catch {
      // Another consumer may have removed it.
    }
  }
  return removed;
}

function normalizeForcedPlanDelegationRole(agentRole: string): string {
  return agentRole.trim().toLowerCase();
}

interface ParsedCodexSpawnPayload {
  payload: CodexSpawnPayload;
  at: number;
}

function parseCodexSpawnPayload(raw: string): ParsedCodexSpawnPayload | undefined {
  try {
    const parsed = JSON.parse(raw) as {
      agentRole?: string;
      message?: string;
      task_name?: string;
      tool_use_id?: string;
      session_id?: string;
      turn_id?: string;
      at?: number;
    };
    const toolUseId = parsed.tool_use_id?.trim();
    if (!toolUseId || typeof parsed.at !== "number" || !Number.isFinite(parsed.at)) {
      return undefined;
    }
    const agentRole = parsed.agentRole?.trim().toLowerCase();
    const message = parsed.message?.trim();
    const taskName = parsed.task_name?.trim();
    const sessionId = parsed.session_id?.trim();
    const turnId = parsed.turn_id?.trim();
    if (Boolean(sessionId) !== Boolean(turnId)) return undefined;
    return {
      payload: {
        ...(agentRole && { agentRole }),
        ...(message && { message }),
        ...(taskName && { taskName }),
        toolUseId,
        ...(sessionId && turnId && { sessionId, turnId }),
      },
      at: parsed.at,
    };
  } catch {
    return undefined;
  }
}
