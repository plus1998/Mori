import { expect, test } from "bun:test";
import type { AcpElicitationRequest } from "@eco/runtime";
import {
  createAcpElicitationHandler,
  mapAcpElicitationToClarification,
} from "../src/main/acp-elicitation-bridge";
import {
  buildIgnoredClarificationAnswers,
  getPendingClarificationByToolUseId,
  submitClarification,
} from "../src/main/clarification-bridge";
import { CLARIFICATION_CUSTOM_OPTION_LABEL } from "../src/shared/clarification";
import type { ClarificationAnswers, ClarificationRequest } from "../src/shared/ipc";

const AGY_SCHEMA = {
  type: "object",
  properties: {
    q1: {
      type: "string",
      title: "Which color should I use?",
      oneOf: [
        { const: "1", title: "Blue" },
        { const: "2", title: "Green" },
      ],
    },
    q1_other: { type: "string" },
  },
  required: ["q1"],
};

function wireRequest(overrides: Partial<AcpElicitationRequest> = {}): AcpElicitationRequest {
  const controller = new AbortController();
  return {
    jsonRpcRequestId: 41,
    sessionId: "agy_session_1",
    mode: "form",
    message: "Choose an option and add any useful context.",
    requestedSchema: AGY_SCHEMA,
    toolCallId: "agy_tool_1",
    signal: controller.signal,
    ...overrides,
  };
}

test("maps AGY oneOf values, question titles, optional free text, and message context", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_1", "Choose an option.", AGY_SCHEMA);
  expect(mapped.request.questions).toEqual([
    {
      question: "Which color should I use?",
      options: [{ label: "Blue" }, { label: "Green" }],
      allowCustom: false,
      form: { required: true, minSelections: 1, maxSelections: 1 },
    },
    {
      question: "Other",
      options: [],
      allowCustom: true,
      preserveCustomText: true,
      form: {
        required: false,
        text: { required: false, minLength: 0 },
      },
    },
  ]);
  expect(mapped.request).toMatchObject({
    presentation: "form",
    contextMessage: "Choose an option.",
  });
  expect(
    mapped.decode({
      toolUseId: "form_1",
      selections: [["Blue"], ["Blue"]],
    }),
  ).toEqual({ q1: "1", q1_other: "Blue" });
  expect(
    mapped.decode({
      toolUseId: "form_1",
      selections: [["Blue"], []],
    }),
  ).toEqual({ q1: "1" });
});

test("preserves custom text even when it matches an option label", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_custom", "Choose.", AGY_SCHEMA);
  expect(
    mapped.decode({
      toolUseId: "form_custom",
      selections: [["Blue"], ["Blue"]],
      customInputIndices: [1],
    }),
  ).toEqual({ q1: "1", q1_other: "Blue" });
});

test("keeps duplicate option titles distinct and decodes them to their own wire values", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_dupes", "Pick one.", {
    type: "object",
    properties: {
      choice: {
        type: "string",
        oneOf: [
          { const: "first", title: "Same label" },
          { const: "second", title: "Same label" },
        ],
      },
    },
    required: ["choice"],
  });
  expect(mapped.request.questions[0]?.options.map(({ label }) => label)).toEqual([
    "Same label",
    "Same label (2)",
  ]);
  expect(mapped.decode({ toolUseId: "form_dupes", selections: [["Same label (2)"]] })).toEqual({
    choice: "second",
  });
});

test("reserved panel labels cannot collide with wire option titles", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_reserved", "Pick one.", {
    type: "object",
    properties: {
      choice: {
        type: "string",
        oneOf: [
          { const: "skip", title: "跳过此项" },
          { const: "custom", title: CLARIFICATION_CUSTOM_OPTION_LABEL },
        ],
      },
    },
  });
  const labels = mapped.request.questions[0]?.options.map(({ label }) => label);
  expect(labels).toEqual(["跳过此项", `${CLARIFICATION_CUSTOM_OPTION_LABEL} (2)`]);
  expect(mapped.decode({ toolUseId: "form_reserved", selections: [["跳过此项"]] })).toEqual({
    choice: "skip",
  });
});

test("maps protocol array choices as multi-select and preserves required fields", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_multi", "Pick colors.", {
    type: "object",
    properties: {
      colors: {
        type: "array",
        items: { type: "string", enum: ["blue", "green"] },
      },
      note: { type: "string" },
    },
    required: ["colors"],
  });
  expect(mapped.request.questions[0]?.multiSelect).toBe(true);
  expect(mapped.request.questions[1]?.options).toEqual([]);
  expect(mapped.decode({ toolUseId: "form_multi", selections: [["blue", "green"], []] })).toEqual({
    colors: ["blue", "green"],
  });
  expect(mapped.decode({ toolUseId: "form_multi", selections: [["blue"], []] })).toEqual({
    colors: ["blue"],
  });
});

test("registers before emitting, accepts the chosen wire values, and closes the clarification", async () => {
  const events: Array<{ type: string; message: string; request: ClarificationRequest }> = [];
  const handler = createAcpElicitationHandler("thr_agy_accept", {
    updateThreadRunning: () => {},
    emit: (type, message, request) => {
      events.push({ type, message, request });
      if (type === "clarification.requested") {
        expect(getPendingClarificationByToolUseId(request.toolUseId)).toMatchObject({
          presentation: "form",
          contextMessage: "Choose an option and add any useful context.",
        });
        expect(
          submitClarification(request.toolUseId, {
            toolUseId: request.toolUseId,
            selections: [["Green"], ["Blue"]],
          }),
        ).toBe(true);
      }
    },
  });

  const outcome = await handler(wireRequest());
  expect(outcome).toEqual({
    action: "accept",
    content: { q1: "2", q1_other: "Blue" },
  });
  expect(events.map(({ type }) => type)).toEqual(["clarification.requested", "clarification.answered"]);
  expect(getPendingClarificationByToolUseId(events[0]!.request.toolUseId)).toBeUndefined();
});

test("explicit skip declines the AGY request and closes its history card", async () => {
  const events: string[] = [];
  const handler = createAcpElicitationHandler("thr_agy_skip", {
    updateThreadRunning: () => {},
    emit: (type, _message, request) => {
      events.push(type);
      if (type === "clarification.requested") {
        expect(submitClarification(request.toolUseId, buildIgnoredClarificationAnswers(request))).toBe(true);
      }
    },
  });

  await expect(handler(wireRequest())).resolves.toEqual({ action: "decline" });
  expect(events).toEqual(["clarification.requested", "clarification.answered"]);
});

test("remote cancellation removes only this pending card and returns cancel", async () => {
  const controller = new AbortController();
  const events: string[] = [];
  let toolUseId = "";
  const handler = createAcpElicitationHandler("thr_agy_cancel", {
    updateThreadRunning: () => {},
    emit: (type, _message, request) => {
      events.push(type);
      toolUseId = request.toolUseId;
    },
  });
  const pending = handler(wireRequest({ signal: controller.signal }));
  expect(getPendingClarificationByToolUseId(toolUseId)).toBeDefined();
  controller.abort();
  await expect(pending).resolves.toEqual({ action: "cancel" });
  expect(getPendingClarificationByToolUseId(toolUseId)).toBeUndefined();
  expect(events).toEqual(["clarification.requested", "clarification.answered"]);
});

test("request cancellation leaves another elicitation in the same thread pending", async () => {
  const firstController = new AbortController();
  const secondController = new AbortController();
  const requested: ClarificationRequest[] = [];
  const handler = createAcpElicitationHandler("thr_agy_parallel", {
    updateThreadRunning: () => {},
    emit: (type, _message, request) => {
      if (type === "clarification.requested") requested.push(request);
    },
  });
  const first = handler(wireRequest({ jsonRpcRequestId: 41, signal: firstController.signal }));
  const second = handler(wireRequest({ jsonRpcRequestId: 42, signal: secondController.signal }));
  expect(requested).toHaveLength(2);

  firstController.abort();
  await expect(first).resolves.toEqual({ action: "cancel" });
  expect(getPendingClarificationByToolUseId(requested[0]!.toolUseId)).toBeUndefined();
  expect(getPendingClarificationByToolUseId(requested[1]!.toolUseId)).toBeDefined();
  expect(
    submitClarification(requested[1]!.toolUseId, {
      toolUseId: requested[1]!.toolUseId,
      selections: [["Blue"], []],
    }),
  ).toBe(true);
  await expect(second).resolves.toEqual({ action: "accept", content: { q1: "1" } });
});

test("invalid submitted values fail the ACP request without returning accepted content", async () => {
  const events: Array<{ type: string; message: string }> = [];
  const handler = createAcpElicitationHandler("thr_agy_invalid", {
    updateThreadRunning: () => {},
    emit: (type, message, request) => {
      events.push({ type, message });
      if (type === "clarification.requested") {
        const invalid: ClarificationAnswers = {
          toolUseId: request.toolUseId,
          selections: [["Purple"], ["Blue"]],
        };
        expect(submitClarification(request.toolUseId, invalid)).toBe(true);
      }
    },
  });

  await expect(handler(wireRequest())).rejects.toThrow("q1 has an unknown option label");
  expect(events.map(({ type }) => type)).toEqual(["clarification.requested", "clarification.answered"]);
  expect(events[1]?.message).toContain("未提交");
});

test("rejects schema keywords the bridge cannot represent losslessly", () => {
  expect(() =>
    mapAcpElicitationToClarification("thr_agy", "form_bad", "Pick one.", {
      type: "object",
      properties: { q1: { type: "integer" } },
    }),
  ).toThrow("only string and string-array fields are supported");
});

test("validates text minLength and maxLength by Unicode code points", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_unicode", "Enter tag.", {
    type: "object",
    properties: {
      note: { type: "string", minLength: 2, maxLength: 2 },
    },
    required: ["note"],
  });
  expect(
    mapped.decode({
      toolUseId: "form_unicode",
      selections: [["a👍"]],
      customInputIndices: [0],
    }),
  ).toEqual({ note: "a👍" });
  expect(() =>
    mapped.decode({
      toolUseId: "form_unicode",
      selections: [["👍"]],
      customInputIndices: [0],
    }),
  ).toThrow("must contain at least 2 characters");
  expect(() =>
    mapped.decode({
      toolUseId: "form_unicode",
      selections: [["ab👍"]],
      customInputIndices: [0],
    }),
  ).toThrow("must contain at most 2 characters");
});

test("scopes _other companion detection per field and includes multi-select array enums", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_other_scope", "Fill fields.", {
    type: "object",
    properties: {
      tags: { type: "array", items: { type: "string", enum: ["a", "b"] } },
      tags_other: { type: "string" },
      standalone_other: { type: "string" },
    },
  });
  expect(mapped.request.questions.map((question) => question.question)).toEqual([
    "tags",
    "Other",
    "standalone_other",
  ]);
});

test("rejects invalid null schema values, enumNames on oneOf, and unsatisfiable minItems", () => {
  expect(() =>
    mapAcpElicitationToClarification("thr_agy", "form_null_max", "Text", {
      type: "object",
      properties: { note: { type: "string", maxLength: null } },
    }),
  ).toThrow("note.maxLength must be a non-negative integer");

  expect(() =>
    mapAcpElicitationToClarification("thr_agy", "form_null_items", "Items", {
      type: "object",
      properties: {
        tags: { type: "array", items: { type: "string", enum: ["a"] }, maxItems: null },
      },
    }),
  ).toThrow("tags.maxItems must be a non-negative integer");

  expect(() =>
    mapAcpElicitationToClarification("thr_agy", "form_null_req", "Req", {
      type: "object",
      properties: { note: { type: "string" } },
      required: null,
    }),
  ).toThrow("requestedSchema.required must be an array");

  expect(() =>
    mapAcpElicitationToClarification("thr_agy", "form_enumnames", "Choice", {
      type: "object",
      properties: {
        choice: {
          type: "string",
          oneOf: [{ const: "1", title: "One" }],
          enumNames: ["One"],
        },
      },
    }),
  ).toThrow("choice.enumNames can only be used with enum");

  expect(() =>
    mapAcpElicitationToClarification("thr_agy", "form_minitems", "Items", {
      type: "object",
      properties: {
        tags: { type: "array", items: { type: "string", enum: ["a", "b"] }, minItems: 3 },
      },
    }),
  ).toThrow("tags.minItems exceeds available choices");
});
