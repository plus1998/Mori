import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeVideo } from "../src/main/video-input";
import { BashApprovalPanel } from "../src/renderer/BashApprovalPanel";
import { i18n } from "../src/renderer/i18n";
import type { BashApprovalRequest } from "../src/shared/ipc";
import type { VideoReview } from "../src/shared/video-generation";

function render(review?: VideoReview) {
  const request: BashApprovalRequest = {
    toolUseId: "id",
    threadId: "thread",
    agentId: "agent",
    kind: "video_generation",
    command: "generate video",
    reason: "plain approval reason",
    riskLevel: "high",
    riskScore: 75,
    cwd: "/",
    ...(review && { videoReview: review }),
  };
  return renderToStaticMarkup(createElement(BashApprovalPanel, { request, onResolve() {}, onSkip() {} }));
}

test("approval shows the exact web prompt, subscription, account and parameters", async () => {
  await i18n.changeLanguage("zh-CN");
  const input = normalizeVideo({ prompt: "A <stone>", ratio: "9:16", duration: 10 }, "/", "gemini_web");
  const html = render({
    id: "id",
    providerName: "studio@example.com",
    model: "Gemini Web",
    apiCompat: "gemini_web",
    endpoint: "https://gemini.google.com/app",
    input,
  });
  for (const label of [
    "订阅额度",
    "studio@example.com",
    "9:16",
    "720p",
    "Generate one 10-second",
    "A &lt;stone&gt;",
    "确认生成",
  ]) {
    expect(html).toContain(label);
  }
  expect(html).not.toContain("plain approval reason");
  expect(render()).not.toContain("video-approval-host");
});

test("paid approval labels both frames, discloses the endpoint and waits for previews", async () => {
  await i18n.changeLanguage("zh-CN");
  const input = normalizeVideo(
    { prompt: "Waves", image_mode: "frames", input_images: ["a.png", "b.png"] },
    "/",
    "ark_seedance",
  );
  const html = render({
    id: "id",
    providerName: "Ark",
    model: "Seedance",
    endpoint: "https://api.example.com",
    apiCompat: "ark_seedance",
    input,
  });
  expect(html).toContain("付费 API");
  expect(html).toContain("https://api.example.com");
  expect(html).toContain("首帧 · a.png");
  expect(html).toContain("尾帧 · b.png");
  expect(html).toMatch(/class="video-approval-primary"[^>]*disabled/);
});
