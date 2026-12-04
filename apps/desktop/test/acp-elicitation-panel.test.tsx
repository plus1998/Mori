import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import type { ConversationEventInput } from "@eco/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mapAcpElicitationToClarification } from "../src/main/acp-elicitation-bridge";
import { formatClarificationAnswersSummary } from "../src/main/clarification-bridge";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { ActivityLogView } from "../src/renderer/ActivityLogView";
import {
  buildClarificationAnswers,
  ClarificationPanel,
  nextClarificationMultiSelection,
} from "../src/renderer/ClarificationPanel";
import { installConversationV2Bootstrap } from "../src/renderer/conversation-v2-renderer-state";
import {
  CLARIFICATION_CUSTOM_OPTION_LABEL,
  isClarificationQuestionReady,
} from "../src/shared/clarification";
import type { ClarificationRequest } from "../src/shared/ipc";
import { renderLocalized } from "./i18n-test";

const mappedRequest: ClarificationRequest = mapAcpElicitationToClarification(
  "thr-agy-ask-test",
  "call_ask_1",
  "The agent has 2 questions.",
  {
    type: "object",
    properties: {
      q1: {
        type: "string",
        title: "按付款档位发随机红包后，与现有固定每日积分的关系是？",
        oneOf: [
          { const: "1", title: "(Recommended) 保留固定/随机两种模式切换" },
          { const: "2", title: "直接改为按付款档位随机红包" },
        ],
      },
      q1_other: {
        type: "string",
        title: "Other",
        description: "Optional free-form answer to: 按付款档位发随机红包后，与现有固定每日积分的关系是？",
        maxLength: 2,
      },
      q2: {
        type: "string",
        title: "是否需要保留周日额外奖励？",
        oneOf: [
          { const: "1", title: "保留" },
          { const: "2", title: "移除" },
        ],
      },
      q2_other: {
        type: "string",
        title: "Other",
        description: "Optional free-form answer to: 是否需要保留周日额外奖励？",
      },
    },
  },
).request;

function render(locale: "zh-CN" | "en-US", request: ClarificationRequest = mappedRequest) {
  return renderLocalized(
    createElement(ClarificationPanel, {
      request,
      variant: "dock",
      onSubmit: () => undefined,
      onDismiss: () => undefined,
    }),
    locale,
  );
}

test("AGY multi-question elicitation renders one question at a time in standard ClarificationPanel with Other option hidden until selected", () => {
  const markup = render("zh-CN");
  // Uses standard 1 / 2 pagination, does not dump all questions or raw English context/Other prompts.
  expect(markup).toContain("1 / 2");
  expect(markup).toContain("按付款档位发随机红包后，与现有固定每日积分的关系是？");
  expect(markup).not.toContain("是否需要保留周日额外奖励？");
  expect(markup).not.toContain("The agent has 2 questions.");
  expect(markup).not.toContain("Optional free-form answer");

  // Parses leading (Recommended) into the standard recommended badge instead of raw text.
  expect(markup).toContain("保留固定/随机两种模式切换");
  expect(markup).not.toContain("(Recommended)");
  expect(markup).toContain("clarification-recommended");

  // Options + Other row; textarea is NOT rendered until the user selects "自定义说明".
  expect(markup).toContain('role="radiogroup"');
  expect(markup.match(/role="radio"/gu)).toHaveLength(3);
  expect(markup).toContain(">自定义说明<");
  expect(markup).not.toContain("clarification-custom-input");
});

test("paired _other text constraints validate Unicode code points and optional standalone text can be blank", () => {
  const pairedQuestion = mappedRequest.questions[0]!;
  expect(
    isClarificationQuestionReady(["保留固定/随机两种模式切换"], "", true, true, pairedQuestion),
  ).toBe(true);
  expect(
    isClarificationQuestionReady([CLARIFICATION_CUSTOM_OPTION_LABEL], "", true, true, pairedQuestion),
  ).toBe(false);
  expect(
    isClarificationQuestionReady([CLARIFICATION_CUSTOM_OPTION_LABEL], "a👍", true, true, pairedQuestion),
  ).toBe(true);
  expect(
    isClarificationQuestionReady([CLARIFICATION_CUSTOM_OPTION_LABEL], "ab👍", true, true, pairedQuestion),
  ).toBe(false);

  const standaloneOptional = mapAcpElicitationToClarification("thr-opt", "opt-1", "Optional note", {
    type: "object",
    properties: {
      note: { type: "string", maxLength: 2 },
    },
  }).request;
  expect(
    isClarificationQuestionReady([CLARIFICATION_CUSTOM_OPTION_LABEL], "", true, true, standaloneOptional.questions[0]),
  ).toBe(true);
  expect(
    buildClarificationAnswers(standaloneOptional, [[CLARIFICATION_CUSTOM_OPTION_LABEL]], [""]),
  ).toEqual({
    toolUseId: "opt-1",
    selections: [[]],
  });
  expect(
    buildClarificationAnswers(standaloneOptional, [[CLARIFICATION_CUSTOM_OPTION_LABEL]], ["a👍"]),
  ).toEqual({
    toolUseId: "opt-1",
    selections: [["a👍"]],
    customInputIndices: [0],
  });
});

test("multi-select options clear the custom Other selection when a regular choice is picked", () => {
  expect(
    nextClarificationMultiSelection([CLARIFICATION_CUSTOM_OPTION_LABEL], "选项 A", [
      { label: "选项 A" },
      { label: "选项 B" },
    ]),
  ).toEqual(["选项 A"]);
});

test("AGY elicitation actions and custom option localize cleanly for English without leaking Chinese", () => {
  const englishMapped = mapAcpElicitationToClarification("thr-en", "call_en", "The agent has 2 questions.", {
    type: "object",
    properties: {
      q1: {
        type: "string",
        title: "Which color?",
        oneOf: [
          { const: "1", title: "(Recommended) Blue" },
          { const: "2", title: "Green" },
        ],
      },
      q1_other: { type: "string", title: "Other" },
      q2: {
        type: "string",
        title: "Optional choice?",
        oneOf: [{ const: "a", title: "Alpha" }],
      },
    },
  }).request;
  const markup = render("en-US", englishMapped);
  expect(markup).toContain("1 / 2");
  expect(markup).toContain("Recommended");
  expect(markup).toContain("Custom explanation");
  expect(markup).toContain("Skip");
  expect(markup).not.toMatch(/[\u3400-\u9fff]/u);
});

test("AGY ask_question + elicitation renders the standard ClarificationAnswersCard in Feed without duplicate AskUserQuestion tool rows or Other junk", () => {
  const db = new DatabaseSync(":memory:");
  const store = new ConversationV2Store(db);
  store.initialize();
  try {
    let seq = 0;
    const append = (type: ConversationEventInput["type"], payload: Record<string, unknown>, ids = {}) =>
      store.append({
        conversationId: "thr-agy-feed",
        runId: "run-1",
        turnId: "turn-1",
        eventId: `ev_${++seq}`,
        type,
        payload,
        occurredAt: `2026-12-02T00:00:${String(seq).padStart(2, "0")}.000Z`,
        ...ids,
      });

    append("run.started", { status: "running" });
    append(
      "message.created",
      { role: "user", channel: "answer", body: "帮我设计红包方案", status: "final" },
      { messageId: "prompt-1" },
    );
    append(
      "tool.started",
      { name: "AskUserQuestion", status: "running", input: { detail: "澄清 2 个问题" } },
      { toolCallId: "call_ask_1" },
    );
    append(
      "clarification.requested",
      { detailType: "clarification.requested", content: JSON.stringify({ clarification: mappedRequest }) },
      { toolCallId: "call_ask_1" },
    );
    const answers = {
      toolUseId: "call_ask_1",
      selections: [["保留固定/随机两种模式切换"], ["自定义保留规则"]],
      customInputIndices: [1],
    };
    append(
      "clarification.resolved",
      {
        detailType: "clarification.resolved",
        content: JSON.stringify({
          liveType: "clarification.answered",
          message: formatClarificationAnswersSummary(mappedRequest, answers),
          answers,
        }),
      },
      { toolCallId: "call_ask_1" },
    );
    append(
      "tool.completed",
      { name: "AskUserQuestion", status: "completed", input: { detail: "澄清 2 个问题" } },
      { toolCallId: "call_ask_1" },
    );

    const state = installConversationV2Bootstrap(store.bootstrap("thr-agy-feed"));
    const html = renderToStaticMarkup(createElement(ActivityLogView, { conversationV2: state }));
    expect(html.match(/class="clarification-answer-card"/g)).toHaveLength(1);
    expect(html).toContain("按付款档位发随机红包后，与现有固定每日积分的关系是？");
    expect(html).toContain("保留固定/随机两种模式切换");
    expect(html).toContain("是否需要保留周日额外奖励？");
    expect(html).toContain("自定义保留规则");
    expect(html).not.toContain("Optional free-form answer");
    expect(html).not.toContain("(Recommended)");
    expect(html).not.toContain("run-log-tool-group-trigger");
    expect(html).not.toContain("澄清 2 个问题");
  } finally {
    db.close();
  }
});
