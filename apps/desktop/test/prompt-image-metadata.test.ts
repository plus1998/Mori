import { expect, test } from "bun:test";
import { readPromptImagePreviews } from "../src/shared/prompt-image-metadata";

test("reads validated prompt image previews from run metadata", () => {
  expect(
    readPromptImagePreviews({
      promptImagePreviews: [
        { id: "preview-1", mediaType: "image/jpeg", data: "YWJj" },
        { id: "missing-data", mediaType: "image/png" },
      ],
    }),
  ).toEqual([{ id: "preview-1", mediaType: "image/jpeg", data: "YWJj" }]);
});

test("accepts durable V2 attachments without a UI-only id", () => {
  expect(
    readPromptImagePreviews({
      promptImagePreviews: [
        {
          mediaType: "image/png",
          contentRef: "sha256:abc",
          data: "YWJj",
        },
      ],
    }),
  ).toEqual([
    {
      id: "prompt-image:sha256:abc",
      mediaType: "image/png",
      contentRef: "sha256:abc",
      data: "YWJj",
    },
  ]);
});

test("the shared Feed can request previews from durable references without inline bytes", () => {
  const contentRef = `sha256:${"a".repeat(64)}`;
  const attachment = { mediaType: "image/png", contentRef, byteLength: 80 };
  const metadata = { promptImagePreviews: [attachment, { mediaType: "image/png", contentRef: "sha256:invalid" }] };
  expect(readPromptImagePreviews(metadata)).toEqual([]);
  expect(readPromptImagePreviews(metadata, true)).toEqual([
    { ...attachment, id: `prompt-image:${contentRef}` },
  ]);
});
