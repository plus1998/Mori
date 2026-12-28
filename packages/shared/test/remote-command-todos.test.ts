import { expect, test } from "bun:test";
import { getRemoteCommandDefinition, validateRemoteCommandArgs } from "../src/remote-command-registry";

test("todo RPCs require paired access and versioned mutations", () => {
  for (const channel of [
    "project-todo:list",
    "project-todo:query",
    "project-todo:get",
    "project-todo:image-read",
    "project-todo:save",
    "project-todo:trash",
  ]) {
    expect(getRemoteCommandDefinition(channel)?.requiredCapabilities).toEqual(["rpc:invoke"]);
  }
  expect(validateRemoteCommandArgs("project-todo:get", ["todo", false]).ok).toBe(true);
  expect(
    validateRemoteCommandArgs("project-todo:query", [{ completed: false, limit: 20, search: "API" }]).ok,
  ).toBe(true);
  expect(validateRemoteCommandArgs("project-todo:query", [{}]).ok).toBe(false);
  expect(getRemoteCommandDefinition("project-todo:query")?.risk).toBe("read");
  expect(validateRemoteCommandArgs("project-todo:get", ["todo", "false"]).ok).toBe(false);
  expect(validateRemoteCommandArgs("project-todo:trash", [{ id: "todo", deleted: true }]).ok).toBe(false);
  expect(
    validateRemoteCommandArgs("project-todo:image-read", [{ id: "todo", imageId: "image", offset: 0 }]).ok,
  ).toBe(false);
  expect(validateRemoteCommandArgs("project-todo:save", [{ text: "incomplete" }]).ok).toBe(false);
  expect(getRemoteCommandDefinition("project-todo:save")?.risk).toBe("write_safe");
});

test("moving a queued message to todos requires the complete V2 mutation envelope", () => {
  const channel = "thread:follow-up-to-todo";
  expect(getRemoteCommandDefinition(channel)?.requiredCapabilities).toEqual(["rpc:invoke"]);
  expect(getRemoteCommandDefinition(channel)?.risk).toBe("write_safe");
  const request = { principalId: "user", clientCommandId: "move-1", threadId: "thread", followUpId: "queued", expectedHistoryRevision: 0 };
  expect(validateRemoteCommandArgs(channel, [request]).ok).toBe(true);
  for (const field of Object.keys(request)) {
    const incomplete = { ...request };
    delete incomplete[field as keyof typeof incomplete];
    expect(validateRemoteCommandArgs(channel, [incomplete]).ok).toBe(false);
  }
});

test("merging and splitting queued follow-ups require the complete V2 mutation envelope", () => {
  const mergeChannel = "thread:follow-up-merge";
  expect(getRemoteCommandDefinition(mergeChannel)?.requiredCapabilities).toEqual(["rpc:invoke"]);
  expect(getRemoteCommandDefinition(mergeChannel)?.risk).toBe("write_safe");
  const mergeReq = {
    principalId: "mobile-1",
    clientCommandId: "merge-1",
    threadId: "thread",
    followUpIds: ["f1", "f2"],
    expectedHistoryRevision: 0,
  };
  expect(validateRemoteCommandArgs(mergeChannel, [mergeReq]).ok).toBe(true);
  for (const field of Object.keys(mergeReq)) {
    const incomplete = { ...mergeReq };
    delete incomplete[field as keyof typeof incomplete];
    expect(validateRemoteCommandArgs(mergeChannel, [incomplete]).ok).toBe(false);
  }

  const splitChannel = "thread:follow-up-split";
  expect(getRemoteCommandDefinition(splitChannel)?.requiredCapabilities).toEqual(["rpc:invoke"]);
  expect(getRemoteCommandDefinition(splitChannel)?.risk).toBe("write_safe");
  const splitReq = {
    principalId: "mobile-1",
    clientCommandId: "split-1",
    threadId: "thread",
    followUpId: "bundle-1",
    expectedHistoryRevision: 0,
  };
  expect(validateRemoteCommandArgs(splitChannel, [splitReq]).ok).toBe(true);
  for (const field of Object.keys(splitReq)) {
    const incomplete = { ...splitReq };
    delete incomplete[field as keyof typeof incomplete];
    expect(validateRemoteCommandArgs(splitChannel, [incomplete]).ok).toBe(false);
  }
});
