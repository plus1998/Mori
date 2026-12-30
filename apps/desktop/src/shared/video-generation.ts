import { buildEcoMcpHubToolUsage } from "./mcp-hub-tool-usage";

export const VIDEO_SERVER = "mori_video_generation";
export const VIDEO_TOOL = "create_video";
export const VIDEO_RESUME_TOOL = "resume_video";
export const SEEDANCE_FLASH = "doubao-seedance-2-6-flash-261215";
export const GEMINI_OMNI = "gemini-omni-1.2-flash";
// A Web binding identifies an isolated browser profile, never a provider API credential.
export const GEMINI_WEB_PREFIX = "gemini-web:";
export const GEMINI_WEB_APP = "https://gemini.google.com/app";
export type VideoApiCompat = "ark_seedance" | "gemini_interactions_video" | "gemini_web";
export const VIDEO_RATIOS = ["adaptive", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;
export const VIDEO_RESOLUTIONS = ["480p", "720p", "1080p"] as const;
export const GEMINI_VIDEO_RATIOS = ["16:9", "9:16"] as const;
export const GEMINI_VIDEO_RESOLUTIONS = ["360p", "720p", "1080p", "4k"] as const;
export const VIDEO_MAX_ENCODED_IMAGE_BYTES = 63 * 1024 * 1024;
export const VIDEO_LIMITS = {
  gemini_web: { minSeconds: 3, maxSeconds: 10, references: 5, maxFrameSeconds: 0 },
  ark_seedance: { minSeconds: 4, maxSeconds: 30, references: 10, maxFrameSeconds: 30 },
  gemini_interactions_video: { minSeconds: 3, maxSeconds: 15, references: 6, maxFrameSeconds: 10 },
} as const;
export const VIDEO_IMAGE_MODES = ["reference", "frames"] as const;

export interface VideoSettings {
  candidateModelId: string;
  enabled: boolean;
  approvalMode: "always_ask" | "always_allow";
}
export interface VideoSettingsSnapshot extends VideoSettings {
  apiCompat?: VideoApiCompat;
  model?: string;
  providerName?: string;
  unavailableReason?: string;
}
export interface VideoInput {
  prompt: string;
  duration?: number;
  ratio?: (typeof VIDEO_RATIOS)[number];
  resolution?: (typeof VIDEO_RESOLUTIONS)[number] | (typeof GEMINI_VIDEO_RESOLUTIONS)[number];
  generate_audio?: boolean;
  input_images?: string[];
  image_mode?: (typeof VIDEO_IMAGE_MODES)[number];
}

export interface VideoReview {
  id: string;
  providerName: string;
  model: string;
  endpoint: string;
  apiCompat: VideoApiCompat;
  input: Required<VideoInput>;
}

export function isVideoTool(name: string) {
  const bare = name
    .trim()
    .toLowerCase()
    .replace(/^mcp__/, "")
    .replace(/^mori_video_generation(__|_|:)/, "");
  return bare === VIDEO_TOOL || bare === VIDEO_RESUME_TOOL;
}

export const VIDEO_PROMPT = [
  "Built-in Video Generation: create_video makes one MP4 using the selected subscription or paid API only when the user requests a video.",
  buildEcoMcpHubToolUsage({ server: VIDEO_SERVER }),
  "Check the active model’s tool schema for supported parameters. Use local input_images for references or keyframes. Mori handles approval and playback.",
  "Never create a test clip or automatically resubmit. If interrupted, use resume_video with the existing task_id to retrieve the same video without creating another task.",
].join("\n");
