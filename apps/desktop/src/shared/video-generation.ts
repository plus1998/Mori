import { buildEcoMcpHubToolUsage } from "./mcp-hub-tool-usage";

export const VIDEO_SERVER = "mori_video_generation";
export const VIDEO_TOOL = "create_video";
export const VIDEO_RESUME_TOOL = "resume_video";
export const SEEDANCE_FLASH = "doubao-seedance-2-6-flash-261215";
export const VIDEO_RATIOS = ["adaptive", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;
export const VIDEO_RESOLUTIONS = ["480p", "720p", "1080p"] as const;
export const VIDEO_IMAGE_MODES = ["reference", "frames"] as const;

export interface VideoSettings {
  candidateModelId: string;
  enabled: boolean;
  approvalMode: "always_ask" | "always_allow";
}
export interface VideoSettingsSnapshot extends VideoSettings {
  model?: string;
  providerName?: string;
  unavailableReason?: string;
}
export interface VideoInput {
  prompt: string;
  duration?: number;
  ratio?: (typeof VIDEO_RATIOS)[number];
  resolution?: (typeof VIDEO_RESOLUTIONS)[number];
  generate_audio?: boolean;
  input_images?: string[];
  image_mode?: (typeof VIDEO_IMAGE_MODES)[number];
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
  "Built-in Video Generation (Seedance): create_video makes one paid MP4 only when the user requests a video.",
  buildEcoMcpHubToolUsage({ server: VIDEO_SERVER }),
  "Use local input_images for reference or first/last frames. Mori handles approval and playback.",
  "Never create a test clip or automatically resubmit. If interrupted, use resume_video with the existing task_id to retrieve the same video without creating another task.",
].join("\n");
