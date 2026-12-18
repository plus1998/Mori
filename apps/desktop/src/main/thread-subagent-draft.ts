import type { ConversationMessage } from "@eco/shared";
import { parseProjectSubagentRoles } from "../shared/project-subagent-config";
import type { DraftSubagentSelection } from "../shared/project-subagent-settings";

export function isSubagentDraftId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value);
}

export function parseSubagentDraft(value: unknown): DraftSubagentSelection {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("SubAgents 草稿配置无效。");
  const fields = value as Record<string, unknown>;
  const roles = parseProjectSubagentRoles(fields.roles);
  if (Object.keys(fields).length !== 4 || !isSubagentDraftId(fields.draftId) ||
      typeof fields.projectRevision !== "number" || !Number.isSafeInteger(fields.projectRevision) ||
      fields.projectRevision < 0 || typeof fields.binding !== "string" ||
      !/^[0-9a-f]{64}$/u.test(fields.binding) || !roles)
    throw new Error("SubAgents 草稿配置无效。");
  return { draftId: fields.draftId, projectRevision: fields.projectRevision, binding: fields.binding, roles };
}

export function assertSubagentDraftBinding(
  draft: DraftSubagentSelection, projectRevision: number, binding: string,
): void {
  if (draft.projectRevision !== projectRevision || draft.binding !== binding)
    throw new Error("SubAgents 的项目默认、主模型或角色已变化。请重新打开草稿设置并保存；未发送消息。");
}

/** Automation does not inherit authority just from an enabled session roster.
 * Only the original first message from the user-created schedule is eligible. */
export function isOriginalScheduledSubagentMessage(
  scheduleId: string,
  acceptedIds: readonly string[],
  userMessages: readonly Pick<ConversationMessage, "messageId" | "origin" | "isDeleted">[],
  hasRun: boolean,
): boolean {
  const first = userMessages[0];
  return !hasRun && acceptedIds.length === 1 && userMessages.length === 1 &&
    !!first && first.messageId === acceptedIds[0] && !first.isDeleted &&
    first.origin?.kind === "scheduled_message" && first.origin.scheduleId === scheduleId;
}
