export const ACP_IMAGE_CAPABILITY_MISSING = "当前 ACP Agent 未声明图片输入能力，无法发送附件。";
export const ACP_IMAGE_ATTACHMENT_INVALID = "ACP 图片附件无效：缺少 data 或 mimeType 不受支持。";
export const ACP_AUDIO_CAPABILITY_MISSING = "当前 ACP Agent 未声明音频输入能力，无法发送音频附件。";
export const ACP_EMBEDDED_RESOURCE_CAPABILITY_MISSING = "当前 ACP Agent 未声明嵌入资源输入能力，无法发送该媒体附件。";
export const ACP_MEDIA_ATTACHMENT_INVALID = "ACP 媒体附件无效：缺少 data 或 mimeType 不受支持。";
export const ACP_PROMPT_EMPTY = "ACP prompt is empty";

const ALLOWED_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const ALLOWED_AUDIO_MEDIA_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/ogg", "audio/webm", "audio/mp4", "audio/aac", "audio/flac", "audio/x-m4a"]);
const ALLOWED_EMBEDDED_RESOURCE_PREFIXES = ["audio/", "video/"] as const;
const ALLOWED_EMBEDDED_RESOURCE_EXACT = new Set(["application/pdf"]);

export type AcpPromptImageAttachment = {
  mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  data: string;
};

export type AcpPromptAudioAttachment = {
  mediaType: string;
  data: string;
};

export type AcpPromptEmbeddedResourceAttachment = {
  uri: string;
  mimeType: string;
  blob: string;
};

export type AcpPromptContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: AcpPromptImageAttachment["mediaType"]; data: string }
  | { type: "audio"; mimeType: string; data: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentSupportsImagePrompt(initializeResult: {
  agentCapabilities?: { promptCapabilities?: unknown };
}): boolean {
  const caps = initializeResult.agentCapabilities?.promptCapabilities;
  return isRecord(caps) && caps.image === true;
}

/** True when `initialize` advertised ACP `promptCapabilities.audio: true` (e.g. AGY >= 1.5.27). */
export function agentSupportsAudioPrompt(initializeResult: {
  agentCapabilities?: { promptCapabilities?: unknown };
}): boolean {
  const caps = initializeResult.agentCapabilities?.promptCapabilities;
  return isRecord(caps) && caps.audio === true;
}

/** True when `initialize` advertised ACP `promptCapabilities.embeddedContext: true` (e.g. AGY >= 1.5.27 PDF/video/audio). */
export function agentSupportsEmbeddedContextPrompt(initializeResult: {
  agentCapabilities?: { promptCapabilities?: unknown };
}): boolean {
  const caps = initializeResult.agentCapabilities?.promptCapabilities;
  return isRecord(caps) && caps.embeddedContext === true;
}

function isSupportedEmbeddedMediaMimeType(mimeType: string): boolean {
  const normalized = mimeType.trim().toLowerCase();
  if (!normalized) return false;
  if (ALLOWED_EMBEDDED_RESOURCE_EXACT.has(normalized)) return true;
  return ALLOWED_EMBEDDED_RESOURCE_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function buildAcpPromptBlocks(input: {
  prompt: string;
  attachments?: readonly AcpPromptImageAttachment[];
  imageSupported: boolean;
  audioAttachments?: readonly AcpPromptAudioAttachment[];
  audioSupported?: boolean;
  embeddedResources?: readonly AcpPromptEmbeddedResourceAttachment[];
  embeddedContextSupported?: boolean;
}): AcpPromptContentBlock[] {
  const text = input.prompt.trim();
  const attachments = input.attachments ?? [];
  const audioAttachments = input.audioAttachments ?? [];
  const embeddedResources = input.embeddedResources ?? [];
  if (attachments.length === 0 && audioAttachments.length === 0 && embeddedResources.length === 0) {
    if (!text) {
      throw new Error(ACP_PROMPT_EMPTY);
    }
    return [{ type: "text", text }];
  }
  const blocks: AcpPromptContentBlock[] = text ? [{ type: "text", text }] : [];
  if (attachments.length > 0) {
    if (!input.imageSupported) {
      throw new Error(ACP_IMAGE_CAPABILITY_MISSING);
    }
    for (const attachment of attachments) {
      const data = attachment.data?.trim();
      if (!data || !ALLOWED_MEDIA_TYPES.has(attachment.mediaType)) {
        throw new Error(ACP_IMAGE_ATTACHMENT_INVALID);
      }
      blocks.push({
        type: "image",
        mimeType: attachment.mediaType,
        data,
      });
    }
  }
  if (audioAttachments.length > 0) {
    if (input.audioSupported !== true) {
      throw new Error(ACP_AUDIO_CAPABILITY_MISSING);
    }
    for (const audio of audioAttachments) {
      const data = audio.data?.trim();
      const mimeType = audio.mediaType?.trim().toLowerCase();
      if (!data || !mimeType || (!ALLOWED_AUDIO_MEDIA_TYPES.has(mimeType) && !mimeType.startsWith("audio/"))) {
        throw new Error(ACP_MEDIA_ATTACHMENT_INVALID);
      }
      blocks.push({
        type: "audio",
        mimeType,
        data,
      });
    }
  }
  if (embeddedResources.length > 0) {
    if (input.embeddedContextSupported !== true) {
      throw new Error(ACP_EMBEDDED_RESOURCE_CAPABILITY_MISSING);
    }
    for (const resource of embeddedResources) {
      const uri = resource.uri?.trim();
      const mimeType = resource.mimeType?.trim().toLowerCase();
      const blob = resource.blob?.trim();
      if (!uri || !blob || !isSupportedEmbeddedMediaMimeType(mimeType)) {
        throw new Error(ACP_MEDIA_ATTACHMENT_INVALID);
      }
      blocks.push({
        type: "resource",
        resource: { uri, mimeType, blob },
      });
    }
  }
  return blocks;
}
