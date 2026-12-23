import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../src/renderer/i18n";
import {
  buildImageGenerationLightboxEntries,
  ImageGenerationArtifactDetail,
  stepImageGenerationLightboxEntry,
} from "../src/renderer/ImageGenerationArtifactDetail";
import type { ImageGenerationArtifact } from "../src/shared/image-generation";

function makeArtifact(
  id: string,
  options: {
    status?: ImageGenerationArtifact["status"];
    prompt?: string;
    imageCount?: number;
  } = {},
): ImageGenerationArtifact {
  const imageCount = options.imageCount ?? (options.status === "completed" || !options.status ? 1 : 0);
  return {
    id,
    threadId: "thr_test",
    status: options.status ?? "completed",
    prompt: options.prompt ?? `Prompt for ${id}`,
    parameters: { size: "1024x1024", count: Math.max(1, imageCount) },
    provider: "codex",
    profileName: "ChatGPT Login · Codex",
    model: "gpt-image-2.6-flare",
    workspacePath: "/tmp/workspace",
    generationRoot: "/tmp/workspace/.mori/images",
    images: Array.from({ length: imageCount }, (_, index) => ({
      absolutePath: `/tmp/${id}-${index}.png`,
      relativePath: `${id}-${index}.png`,
      mimeType: "image/png",
      bytes: 1024,
    })),
    createdAt: "2026-12-23T02:00:00.000Z",
    updatedAt: "2026-12-23T02:00:00.000Z",
  };
}

const noop = () => {};

test("renders previous/next task navigation across multiple drawing tasks", () => {
  const [first, second, third] = [
    makeArtifact("task-1", { status: "running", imageCount: 0 }),
    makeArtifact("task-2", { status: "completed", imageCount: 1 }),
    makeArtifact("task-3", { status: "failed", imageCount: 0 }),
  ] as const;
  const artifacts = [first, second, third];

  const firstMarkup = renderToStaticMarkup(
    createElement(ImageGenerationArtifactDetail, {
      artifact: first,
      artifacts,
      onNavigate: noop,
    }),
  );
  expect(firstMarkup).toContain('class="image-artifact-detail image-artifact-detail--generation has-nav"');
  expect(firstMarkup).toContain('class="image-artifact-nav"');
  expect(firstMarkup).toContain('aria-label="第 1 个任务，共 3 个"');
  expect(firstMarkup).toContain('aria-label="上一个任务"');
  expect(firstMarkup).toContain('aria-label="下一个任务"');
  expect(firstMarkup).toContain('aria-keyshortcuts="ArrowLeft"');
  expect(firstMarkup).toContain('aria-keyshortcuts="ArrowRight"');
  expect(firstMarkup).toContain("← → 切换任务");
  expect(firstMarkup).toMatch(/disabled=""[^>]*aria-label="上一个任务"/);
  expect(firstMarkup).not.toMatch(/disabled=""[^>]*aria-label="下一个任务"/);

  const middleMarkup = renderToStaticMarkup(
    createElement(ImageGenerationArtifactDetail, {
      artifact: second,
      artifacts,
      onNavigate: noop,
    }),
  );
  expect(middleMarkup).toContain('aria-label="第 2 个任务，共 3 个"');
  expect(middleMarkup).not.toMatch(/disabled=""[^>]*aria-label="上一个任务"/);
  expect(middleMarkup).not.toMatch(/disabled=""[^>]*aria-label="下一个任务"/);

  const lastMarkup = renderToStaticMarkup(
    createElement(ImageGenerationArtifactDetail, {
      artifact: third,
      artifacts,
      onNavigate: noop,
    }),
  );
  expect(lastMarkup).toContain('aria-label="第 3 个任务，共 3 个"');
  expect(lastMarkup).not.toMatch(/disabled=""[^>]*aria-label="上一个任务"/);
  expect(lastMarkup).toMatch(/disabled=""[^>]*aria-label="下一个任务"/);
});

test("hides task navigation for a single drawing task or when navigation callback is absent", () => {
  const only = makeArtifact("task-only");
  const second = makeArtifact("task-second");

  const singleMarkup = renderToStaticMarkup(
    createElement(ImageGenerationArtifactDetail, {
      artifact: only,
      artifacts: [only],
      onNavigate: noop,
    }),
  );
  expect(singleMarkup).not.toContain('class="image-artifact-nav"');
  expect(singleMarkup).not.toContain("has-nav");

  const noCallbackMarkup = renderToStaticMarkup(
    createElement(ImageGenerationArtifactDetail, {
      artifact: only,
      artifacts: [only, second],
    }),
  );
  expect(noCallbackMarkup).not.toContain('class="image-artifact-nav"');
  expect(noCallbackMarkup).not.toContain("has-nav");
});

test("builds and steps lightbox entries across tasks while skipping tasks without images", () => {
  const [running, taskA, failed, taskB, taskC] = [
    makeArtifact("task-running", { status: "running", imageCount: 0 }),
    makeArtifact("task-a", { status: "completed", imageCount: 1 }),
    makeArtifact("task-failed", { status: "failed", imageCount: 0 }),
    makeArtifact("task-b", { status: "completed", imageCount: 2 }),
    makeArtifact("task-c", { status: "completed", imageCount: 1 }),
  ] as const;
  const artifacts = [running, taskA, failed, taskB, taskC];

  const entries = buildImageGenerationLightboxEntries(taskA, artifacts, true);
  expect(entries).toEqual([
    { artifactId: "task-a", imageIndex: 0 },
    { artifactId: "task-b", imageIndex: 0 },
    { artifactId: "task-b", imageIndex: 1 },
    { artifactId: "task-c", imageIndex: 0 },
  ]);

  expect(
    stepImageGenerationLightboxEntry(entries, { artifactId: "task-a", imageIndex: 0 }, -1),
  ).toBeUndefined();
  expect(stepImageGenerationLightboxEntry(entries, { artifactId: "task-a", imageIndex: 0 }, 1)).toEqual({
    artifactId: "task-b",
    imageIndex: 0,
  });
  expect(stepImageGenerationLightboxEntry(entries, { artifactId: "task-b", imageIndex: 0 }, 1)).toEqual({
    artifactId: "task-b",
    imageIndex: 1,
  });
  expect(stepImageGenerationLightboxEntry(entries, { artifactId: "task-c", imageIndex: 0 }, -1)).toEqual({
    artifactId: "task-b",
    imageIndex: 1,
  });
  expect(
    stepImageGenerationLightboxEntry(entries, { artifactId: "task-c", imageIndex: 0 }, 1),
  ).toBeUndefined();

  const localOnlyEntries = buildImageGenerationLightboxEntries(taskB, artifacts, false);
  expect(localOnlyEntries).toEqual([
    { artifactId: "task-b", imageIndex: 0 },
    { artifactId: "task-b", imageIndex: 1 },
  ]);
});
