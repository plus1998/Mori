import { randomUUID } from "node:crypto";
import { composerReferences, composerReferenceToken } from "../shared/composer-references";
import type { PromptImageAttachment } from "../shared/ipc";
import {
  projectTodoReference,
  TODO_EPHEMERAL_MAX_IMAGES,
  TODO_MAX_IMAGE_BYTES,
} from "../shared/project-todos";
import {
  mergedFollowUpItemNeedsReadTool,
  parseMergedFollowUpEnvelope,
  sliceMergedFollowUpAttachments,
} from "../shared/thread-follow-up-merge";
import type { ProjectTodoStore } from "./project-todo-store";

export interface MaterializedMergedPromptResult {
  prompt: string;
  attachments?: readonly PromptImageAttachment[];
  materialized: boolean;
}

/**
 * Turn a merged follow-up envelope into model input right before delivery:
 * - Short plain-text items stay inline (zero extra tool calls).
 * - Items with images or long text become hidden read-only ephemeral todos
 *   so each item keeps exact text-image binding via `mori_context.read_todo`.
 */
export async function materializeMergedFollowUpPromptForAgent(
  input: {
    workspacePath: string;
    prompt: string;
    attachments?: readonly PromptImageAttachment[];
  },
  deps: {
    todos: Pick<ProjectTodoStore, "save">;
    readAttachment: (attachment: PromptImageAttachment) => Promise<string>;
    thumbnail: (bytes: Buffer) => string;
  },
): Promise<MaterializedMergedPromptResult> {
  const envelope = parseMergedFollowUpEnvelope(input.prompt);
  if (!envelope) {
    return {
      prompt: input.prompt,
      ...(input.attachments ? { attachments: input.attachments } : {}),
      materialized: false,
    };
  }

  const slices = sliceMergedFollowUpAttachments(envelope.items, input.attachments);
  const lines: string[] = [];
  if (envelope.note) {
    lines.push(envelope.note, "");
  }

  for (let index = 0; index < envelope.items.length; index++) {
    const item = envelope.items[index]!;
    const itemAttachments = slices[index] ?? [];
    const number = index + 1;

    if (!mergedFollowUpItemNeedsReadTool({ prompt: item.prompt, imageCount: itemAttachments.length })) {
      lines.push(`${number}. ${item.prompt.trim()}`);
      continue;
    }

    if (itemAttachments.length > TODO_EPHEMERAL_MAX_IMAGES) {
      throw new Error(`单条合并消息最多支持 ${TODO_EPHEMERAL_MAX_IMAGES} 张图片。`);
    }

    const images = await Promise.all(
      itemAttachments.map(async (attachment) => {
        const data = await deps.readAttachment(attachment);
        const bytes = Buffer.from(data, "base64");
        if (!bytes.length) throw new Error("合并消息中的图片内容为空。");
        if (bytes.length > TODO_MAX_IMAGE_BYTES) throw new Error("合并消息中的图片超过 5 MB 上限。");
        return {
          id: randomUUID(),
          mediaType: attachment.mediaType,
          data,
          thumbnail: deps.thumbnail(bytes),
        };
      }),
    );

    const todo = deps.todos.save({
      projectPath: input.workspacePath,
      text: item.prompt,
      images,
      completed: false,
      status: "pending",
      ephemeral: true,
    });

    const ephemeralToken = composerReferenceToken(projectTodoReference(todo));
    // Preserve any existing @todo/@web/@plan/etc. references from the original item
    // so ComposerReferenceService still grants access to them.
    const nestedRefs = composerReferences(item.prompt);
    const nestedSuffix = nestedRefs.length
      ? ` ${nestedRefs.map((ref) => composerReferenceToken(ref)).join(" ")}`
      : "";
    lines.push(`${number}. ${ephemeralToken}${nestedSuffix}`);
  }

  return {
    prompt: lines.join("\n"),
    materialized: true,
  };
}
