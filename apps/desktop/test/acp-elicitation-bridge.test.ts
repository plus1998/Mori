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

/** Real Antigravity `ask_question` wire shape: optional `<key>` + optional `<key>_other`. */
const AGY_ASK_QUESTION_SCHEMA = {
  type: "object",
  properties: {
    q1: {
      type: "string",
      title: "Which color should I use?",
      oneOf: [
        { const: "1", title: "(Recommended) Blue" },
        { const: "2", title: "Green" },
      ],
    },
    q1_other: {
      type: "string",
      title: "Other",
      description: "Optional free-form answer to: Which color should I use?",
    },
  },
};

/** Schema where the choice is explicitly required and `_other` is an additional optional field. */
const AGY_REQUIRED_PLUS_OTHER_SCHEMA = {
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
    message: "The agent has a question.",
    requestedSchema: AGY_ASK_QUESTION_SCHEMA,
    toolCallId: "agy_tool_1",
    signal: controller.signal,
    ...overrides,
  };
}

test("merges optional AGY choice + _other pair into a single choices-plus-Other question with recommended badge", () => {
  const mapped = mapAcpElicitationToClarification(
    "thr_agy",
    "form_1",
    "The agent has a question.",
    AGY_ASK_QUESTION_SCHEMA,
  );
  expect(mapped.request.presentation).toBeUndefined();
  expect(mapped.request.declineOnDismiss).toBe(true);
  expect(mapped.request.questions).toEqual([
    {
      question: "Which color should I use?",
      options: [{ label: "Blue", recommended: true }, { label: "Green" }],
      allowCustom: true,
      preserveCustomText: true,
      form: {
        required: true,
        minSelections: 1,
        maxSelections: 1,
        text: { required: false, minLength: 0 },
      },
    },
  ]);

  // Choosing a fixed option submits only q1 (no q1_other).
  expect(
    mapped.decode({
      toolUseId: "form_1",
      selections: [["Blue"]],
    }),
  ).toEqual({ q1: "1" });

  // Choosing custom "Other" submits only q1_other (even if the text matches an option label).
  expect(
    mapped.decode({
      toolUseId: "form_1",
      selections: [["Blue"]],
      customInputIndices: [0],
    }),
  ).toEqual({ q1_other: "Blue" });
});

test("merges optional multi-select array choice + _other pair into a single multiSelect question", () => {
  const mapped = mapAcpElicitationToClarification("thr_agy", "form_multi_pair", "The agent has 2 questions.", {
    type: "object",
    properties: {
      q1: {
        type: "array",
        title: "Which platforms?",
        items: {
          type: "string",
          oneOf: [
            { const: "mac", title: "(Recommended) macOS" },
            { const: "win", title: "Windows" },
          ],
        },
      },
      q1_other: {
        type: "string",
        title: "Other",
        description: "Optional free-form answer to: Which platforms?",
        maxLength: 20,
      },
      q2: {
        type: "string",
        title: "Deploy now?",
        oneOf: [
          { const: "yes", title: "Yes" },
          { const: "no", title: "No" },
        ],
      },
      q2_other: {
        type: "string",
        title: "Other",
      },
    },
  });

  expect(mapped.request.questions).toHaveLength(2);
  expect(mapped.request.questions[0]).toMatchObject({
    question: "Which platforms?",
    multiSelect: true,
    allowCustom: true,
    preserveCustomText: true,
    options: [{ label: "macOS", recommended: true }, { label: "Windows" }],
  });
  expect(
    mapped.decode({
      toolUseId: "form_multi_pair",
      selections: [["macOS", "Windows"], ["Yes"]],
    }),
  ).toEqual({ q1: ["mac", "win"], q2: "yes" });
  expect(
    mapped.decode({
      toolUseId: "form_multi_pair",
      selections: [["Linux only"], ["Later"]],
      customInputIndices: [0, 1],
    }),
  ).toEqual({ q1_other: "Linux only", q2_other: "Later" });
});

test("keeps required choice and optional _other separate so required schema keys are never omitted", () => {
  const mapped = mapAcpElicitationToClarification(
    "thr_agy",
    "form_req",
    "Choose an option.",
    AGY_REQUIRED_PLUS_OTHER_SCHEMA,
  );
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
  expect(
    mapped.decode({
      toolUseId: "form_req",
      selections: [["Blue"], ["Blue"]],
      customInputIndices: [1],
    }),
  ).toEqual({ q1: "1", q1_other: "Blue" });
  expect(
    mapped.decode({
      toolUseId: "form_req",
      selections: [["Blue"], []],
    }),
  ).toEqual({ q1: "1" });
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
  const options = mapped.request.questions[0]?.options ?? [];
  expect(options).toEqual([
    { label: "跳过此项" },
    { label: `${CLARIFICATION_CUSTOM_OPTION_LABEL} (2)` },
    { label: "跳过此项 (2)", kind: "skip" },
  ]);
  expect(mapped.decode({ toolUseId: "form_reserved", selections: [["跳过此项"]] })).toEqual({
    choice: "skip",
  });
  expect(mapped.decode({ toolUseId: "form_reserved", selections: [["跳过此项 (2)"]] })).toEqual({});
});

test("maps standalone protocol array choices as multi-select and preserves required fields", () => {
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

test("anchors toolUseId to wire toolCallId, passes structured answers, and closes the clarification", async () => {
  const events: Array<{
    type: string;
    message: string;
    request: ClarificationRequest;
    answers?: ClarificationAnswers;
  }> = [];
  const handler = createAcpElicitationHandler("thr_agy_accept", {
    updateThreadRunning: () => {},
    emit: (type, message, request, _status, answers) => {
      events.push({ type, message, request, answers });
      if (type === "clarification.requested") {
        expect(request.toolUseId).toBe("agy_tool_accept_1");
        expect(getPendingClarificationByToolUseId(request.toolUseId)).toMatchObject({
          declineOnDismiss: true,
          contextMessage: "The agent has a question.",
        });
        expect(
          submitClarification(request.toolUseId, {
            toolUseId: request.toolUseId,
            selections: [["Green"]],
          }),
        ).toBe(true);
      }
    },
  });

  const outcome = await handler(wireRequest({ toolCallId: "agy_tool_accept_1" }));
  expect(outcome).toEqual({
    action: "accept",
    content: { q1: "2" },
  });
  expect(events.map(({ type }) => type)).toEqual(["clarification.requested", "clarification.answered"]);
  expect(events[1]?.answers).toEqual({
    toolUseId: "agy_tool_accept_1",
    selections: [["Green"]],
  });
  expect(getPendingClarificationByToolUseId("agy_tool_accept_1")).toBeUndefined();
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

  await expect(handler(wireRequest({ toolCallId: "agy_tool_skip_1" }))).resolves.toEqual({
    action: "decline",
  });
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
  const pending = handler(wireRequest({ toolCallId: "agy_tool_cancel_1", signal: controller.signal }));
  expect(getPendingClarificationByToolUseId(toolUseId)).toBeDefined();
  controller.abort();
  await expect(pending).resolves.toEqual({ action: "cancel" });
  expect(getPendingClarificationByToolUseId(toolUseId)).toBeUndefined();
  expect(events).toEqual(["clarification.requested", "clarification.answered"]);
});

test("request cancellation leaves another elicitation in the same thread pending even with duplicate wire toolCallId", async () => {
  const firstController = new AbortController();
  const secondController = new AbortController();
  const requested: ClarificationRequest[] = [];
  const handler = createAcpElicitationHandler("thr_agy_parallel", {
    updateThreadRunning: () => {},
    emit: (type, _message, request) => {
      if (type === "clarification.requested") requested.push(request);
    },
  });
  const first = handler(
    wireRequest({ jsonRpcRequestId: 41, toolCallId: "agy_dup", signal: firstController.signal }),
  );
  const second = handler(
    wireRequest({ jsonRpcRequestId: 42, toolCallId: "agy_dup", signal: secondController.signal }),
  );
  expect(requested).toHaveLength(2);
  expect(requested[0]!.toolUseId).toBe("agy_dup");
  expect(requested[1]!.toolUseId).not.toBe("agy_dup");

  firstController.abort();
  await expect(first).resolves.toEqual({ action: "cancel" });
  expect(getPendingClarificationByToolUseId(requested[0]!.toolUseId)).toBeUndefined();
  expect(getPendingClarificationByToolUseId(requested[1]!.toolUseId)).toBeDefined();
  expect(
    submitClarification(requested[1]!.toolUseId, {
      toolUseId: requested[1]!.toolUseId,
      selections: [["Blue"]],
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
          selections: [["Purple"]],
        };
        expect(submitClarification(request.toolUseId, invalid)).toBe(true);
      }
    },
  });

  await expect(handler(wireRequest({ toolCallId: "agy_tool_invalid_1" }))).rejects.toThrow(
    "q1 has an unknown option label",
  );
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

test("validates text minLength and maxLength by Unicode code points on standalone and paired _other fields", () => {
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

  const paired = mapAcpElicitationToClarification("thr_agy", "form_pair_unicode", "Pick or type.", {
    type: "object",
    properties: {
      q1: { type: "string", oneOf: [{ const: "1", title: "Blue" }] },
      q1_other: { type: "string", maxLength: 2 },
    },
  });
  expect(
    paired.decode({
      toolUseId: "form_pair_unicode",
      selections: [["a👍"]],
      customInputIndices: [0],
    }),
  ).toEqual({ q1_other: "a👍" });
  expect(() =>
    paired.decode({
      toolUseId: "form_pair_unicode",
      selections: [["ab👍"]],
      customInputIndices: [0],
    }),
  ).toThrow("q1_other must contain at most 2 characters");
});

test("scopes _other pairing strictly to optional choice companions and preserves standalone_other", () => {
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
    "standalone_other",
  ]);
  expect(mapped.request.questions[0]?.allowCustom).toBe(true);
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
