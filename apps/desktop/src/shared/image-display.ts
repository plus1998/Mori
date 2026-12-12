export const ECO_IMAGE_DISPLAY_MCP_SERVER = "mori_image_display";
export const ECO_IMAGE_DISPLAY_TOOL = "show_media_to_user";
export const ECO_IMAGE_DISPLAY_FULL_TOOL = `mcp__${ECO_IMAGE_DISPLAY_MCP_SERVER}__${ECO_IMAGE_DISPLAY_TOOL}`;
export const IMAGE_DISPLAY_TASK_TAB_PREFIX = "image-display:";
export const MEDIA_DISPLAY_MAX_BYTES = 100 * 1024 * 1024;

export function imageDisplayTaskTabId(artifactId: string): string {
  return `${IMAGE_DISPLAY_TASK_TAB_PREFIX}${artifactId}`;
}

export function parseImageDisplayTaskTabId(tabId: string): string | undefined {
  return tabId.startsWith(IMAGE_DISPLAY_TASK_TAB_PREFIX)
    ? tabId.slice(IMAGE_DISPLAY_TASK_TAB_PREFIX.length) || undefined
    : undefined;
}

export type ImageDisplaySourceKind = "path" | "url" | "base64";

export type ImageDisplayArtifactStatus = "completed" | "failed";

export interface ImageDisplayArtifact {
  id: string;
  threadId: string;
  toolUseId?: string;
  status: ImageDisplayArtifactStatus;
  sourceKind: ImageDisplaySourceKind;
  title?: string;
  mimeType: string;
  filePath: string;
  sourceRef?: string;
  bytes: number;
  width?: number;
  height?: number;
  createdAt: string;
  updatedAt: string;
}

// Keep the largest RGBA PNG preview, including Base64 and RPC overhead, within
// the 256 KB Supabase Realtime broadcast limit on the Free plan.
export const IMAGE_DISPLAY_THUMBNAIL_EDGES = [64, 128, 192] as const;
export type ImageDisplayThumbnailEdge = (typeof IMAGE_DISPLAY_THUMBNAIL_EDGES)[number];
export const DEFAULT_IMAGE_DISPLAY_THUMBNAIL_EDGE = IMAGE_DISPLAY_THUMBNAIL_EDGES[0];

export function isImageDisplayThumbnailEdge(value: unknown): value is ImageDisplayThumbnailEdge {
  return IMAGE_DISPLAY_THUMBNAIL_EDGES.some((edge) => edge === value);
}

export interface ImageDisplayArtifactReadRequest {
  artifactId: string;
  /** Bounded PNG preview for history-list icons; the original remains unchanged. */
  thumbnail?: boolean;
  thumbnailMaxEdge?: ImageDisplayThumbnailEdge;
}

export interface ImageDisplayArtifactDeleted {
  artifactId: string;
  threadId: string;
}

export interface ImageDisplayArtifactReadResult {
  dataBase64: string;
  mimeType: string;
  path: string;
  fileName: string;
  bytes: number;
  width?: number;
  height?: number;
}

export interface ImageDisplayReadFailureResult {
  ok: false;
  code: ImageDisplayReadFailureCode;
}

export interface ImageDisplayReadSuccessResult extends ImageDisplayArtifactReadResult {
  ok: true;
  thumbnailMaxEdge?: ImageDisplayThumbnailEdge;
}

export type ImageDisplayReadResult = ImageDisplayReadSuccessResult | ImageDisplayReadFailureResult;

export type ImageDisplayReadFailureCode =
  | "invalid_artifact"
  | "not_found"
  | "too_large"
  | "unsupported_type"
  | "read_failed";

export interface ImageDisplayToolInput {
  source: ImageDisplaySourceKind;
  path?: string;
  url?: string;
  data?: string;
  mimeType?: string;
  title?: string;
}
