import type { PromptImageAttachment } from "../shared/ipc";

export function detectInboundImageMediaType(bytes: Buffer): PromptImageAttachment["mediaType"] {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  const gifHeader = bytes.toString("latin1", 0, 6);
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") return "image/gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  throw new Error("飞书图片格式无法识别；目前支持 JPEG、PNG、GIF 和 WebP。");
}

/** Typed image output so only host tools can emit multimodal content. */
export class AssistantImageResult {
  constructor(readonly images: { type: "image"; mimeType: string; data: string }[]) {}
}
