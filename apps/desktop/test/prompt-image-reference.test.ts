import { expect, test } from "bun:test";
import { buildPromptWithImageReferences, resolveCodexAsyncAnswerPrompt } from "../src/shared/prompt-image-reference";
import { buildCodexAsyncQuestionReplyText, parseCodexAsyncQuestionReplyText } from "../src/shared/codex-async-questions";

test("Login attachments use native paths in regular prompts and async answers", async () => {
  const attachments = [{ mediaType: "image/png" as const, path: "/tmp/图片.png", contentRef: "sha256:abc", data: "secret-bytes" }];
  const prompt = buildPromptWithImageReferences({ prompt: "请看图", attachments, codexNative: true });
  expect(prompt).toContain("native view_image");
  expect(prompt).toContain('path="/tmp/图片.png"');
  expect(prompt).not.toMatch(/image_view|secret-bytes|sha256/);
  const reply = buildCodexAsyncQuestionReplyText([{ questionItemId: "q", question: "哪张？", answer: "请看图" }]);
  const resolved = await resolveCodexAsyncAnswerPrompt(reply, async text => text, text => text, attachments, true);
  expect(parseCodexAsyncQuestionReplyText(resolved!)?.[0]?.answer).toBe(prompt);
  expect(() => buildPromptWithImageReferences({
    prompt: "", codexNative: true, attachments: [{ mediaType: "image/png", contentRef: "sha256:abc" }],
  })).toThrow("本地图片路径");
});

test("main prompt carries a path handle without embedding image bytes", () => {
  const data = "a".repeat(4096);
  const prompt = buildPromptWithImageReferences({
    prompt: "请检查图片",
    attachments: [
      {
        mediaType: "image/png",
        path: "/tmp/prompt-image.png",
        contentRef: "sha256:abc",
        data,
      },
    ],
  });

  expect(prompt).toContain('path="/tmp/prompt-image.png"');
  expect(prompt).not.toContain(data);
});

test("main prompt falls back to the durable ref when no path is available", () => {
  const prompt = buildPromptWithImageReferences({
    prompt: "describe it",
    attachments: [
      {
        mediaType: "image/jpeg",
        contentRef: "sha256:abc",
        data: "YWJj",
      },
    ],
  });

  expect(prompt).toContain('ref="sha256:abc"');
  expect(prompt).not.toContain("YWJj");
});

test("image-only prompts carry tool references without adding a user instruction", () => {
  const prompt = buildPromptWithImageReferences({
    prompt: "",
    attachments: [{ mediaType: "image/png", path: "/tmp/prompt-image.png" }],
  });
  expect(prompt).toContain('path="/tmp/prompt-image.png"');
  expect(prompt.startsWith("Composer image references")).toBe(true);
  expect(prompt).not.toContain("Use the supplied image references");
});

test("local image references retain the Mori entry and never embed image bytes", () => {
  const prompt = buildPromptWithImageReferences({
    prompt: "这是什么？",
    attachments: [{ mediaType: "image/png", path: "/tmp/图片.png", data: "secret-bytes" }],
  });
  expect(prompt).toContain('path="/tmp/图片.png"');
  expect(prompt).toContain("image_view tool");
  expect(prompt).not.toContain("secret-bytes");
});
