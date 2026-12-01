import { expect, test } from "bun:test";
import { createElement } from "react";
import {
  buildClarificationAnswers,
  ClarificationPanel,
  nextClarificationMultiSelection,
} from "../src/renderer/ClarificationPanel";
import {
  CLARIFICATION_CUSTOM_OPTION_LABEL,
  isClarificationQuestionReady,
  optionRequiresCustomExplanation,
  resolveClarificationQuestionAnswer,
} from "../src/shared/clarification";
import { renderLocalized } from "./i18n-test";

test("optionRequiresCustomExplanation detects explanation-style labels", () => {
  expect(optionRequiresCustomExplanation("否，请说明希望如何调整")).toBe(true);
  expect(optionRequiresCustomExplanation("其他")).toBe(false);
  expect(optionRequiresCustomExplanation("其他方案")).toBe(false);
  expect(optionRequiresCustomExplanation(CLARIFICATION_CUSTOM_OPTION_LABEL)).toBe(true);
  expect(optionRequiresCustomExplanation("自动启用")).toBe(false);
});

test("isClarificationQuestionReady allows plain 其他 options", () => {
  expect(isClarificationQuestionReady(["其他"], "")).toBe(true);
  expect(isClarificationQuestionReady(["其他方案"], "")).toBe(true);
});

test("resolveClarificationQuestionAnswer prefers custom text over options", () => {
  expect(resolveClarificationQuestionAnswer(["自动启用"], "需要仅对 VIP 客户启用")).toEqual(["自动启用"]);
  expect(resolveClarificationQuestionAnswer(["自动启用"], "  ")).toEqual(["自动启用"]);
  expect(resolveClarificationQuestionAnswer([CLARIFICATION_CUSTOM_OPTION_LABEL], "我的说明")).toEqual([
    "我的说明",
  ]);
});

test("isClarificationQuestionReady requires custom option and text for free-form answers", () => {
  expect(isClarificationQuestionReady(["自动启用"], "")).toBe(true);
  expect(isClarificationQuestionReady(["否，请说明希望如何调整"], "")).toBe(false);
  expect(isClarificationQuestionReady(["否，请说明希望如何调整"], "按 A 方案")).toBe(false);
  expect(isClarificationQuestionReady([CLARIFICATION_CUSTOM_OPTION_LABEL], "")).toBe(false);
  expect(isClarificationQuestionReady([CLARIFICATION_CUSTOM_OPTION_LABEL], "按 A 方案")).toBe(true);
});

test("ClarificationPanel renders the AskUserQuestion surface as a Composer dock", () => {
  const markup = renderLocalized(
    createElement(ClarificationPanel, {
      request: {
        threadId: "thread-1",
        toolUseId: "tool-1",
        questions: [
          {
            question: "选择一种处理方式",
            options: [{ label: "软删除 (Recommended)", description: "保留审计记录" }],
            multiSelect: false,
          },
        ],
      },
      variant: "dock",
      onSubmit: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );

  expect(markup).toContain("clarification-dock-shell");
  expect(markup).toContain('aria-label="关闭问题"');
  expect(markup).not.toContain("跳过");
  expect(markup).not.toContain("下一题");
  // One-click fixed options — no secondary confirm for single-select last question.
  expect(markup).not.toContain(">确认<");
  expect(markup).toContain(">自定义说明<");
  expect(markup).toContain("（推荐）");
  expect(markup).not.toContain("(Recommended)");
  expect(markup).toContain("is-highlighted");
  expect(markup).not.toContain("is-selected");
  expect(markup).toContain('role="radiogroup"');
  expect(markup).toContain('role="radio"');
  expect(markup).toContain("保留审计记录");
});

test("ClarificationPanel hides freeform entry when the upstream field forbids it", () => {
  const markup = renderLocalized(
    createElement(ClarificationPanel, {
      request: {
        threadId: "thread-agy",
        toolUseId: "agy-form-enum",
        questions: [
          {
            question: "选择预设值",
            options: [{ label: "安全" }, { label: CLARIFICATION_CUSTOM_OPTION_LABEL }],
            allowCustom: false,
          },
        ],
      },
      variant: "dock",
      onSubmit: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );

  expect(markup).toContain("选择预设值");
  expect(markup).toContain("安全");
  expect(markup).not.toContain(CLARIFICATION_CUSTOM_OPTION_LABEL);
  expect(markup).not.toContain("clarification-custom-input");
  expect(markup).toContain('role="radiogroup"');
});

test("ClarificationPanel renders AGY free-text fields as a labelled input", () => {
  const markup = renderLocalized(
    createElement(ClarificationPanel, {
      request: {
        threadId: "thread-agy",
        toolUseId: "agy-form-text",
        questions: [
          {
            question: "填写补充说明",
            options: [],
            allowCustom: true,
            preserveCustomText: true,
          },
        ],
      },
      variant: "dock",
      onSubmit: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );

  expect(markup).toContain("填写补充说明");
  expect(markup).toContain('id="clarification-custom-agy-form-text"');
  expect(markup).toContain('for="clarification-custom-agy-form-text"');
  expect(markup).toContain('class="clarification-custom-input"');
  expect(markup).not.toContain('role="radiogroup"');
});

test("ClarificationPanel renders upstream multi-select choices as checkboxes", () => {
  const markup = renderLocalized(
    createElement(ClarificationPanel, {
      request: {
        threadId: "thread-agy",
        toolUseId: "agy-form-array",
        questions: [
          {
            question: "选择多个值",
            options: [{ label: "选项 A" }, { label: "选项 B" }, { label: "提交空列表" }],
            multiSelect: true,
            allowCustom: false,
          },
        ],
      },
      variant: "dock",
      onSubmit: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );

  expect(markup).toContain('role="group"');
  expect(markup).toContain('role="checkbox"');
  expect(markup).toContain('aria-checked="false"');
  expect(markup).toContain("提交空列表");
  expect(markup).not.toContain(CLARIFICATION_CUSTOM_OPTION_LABEL);
});

test("buildClarificationAnswers preserves AGY free text and includes its provenance", () => {
  const answers = buildClarificationAnswers(
    {
      threadId: "thread-agy",
      toolUseId: "agy-form",
      questions: [
        { question: "枚举", options: [{ label: "同名答案" }], allowCustom: false },
        { question: "自由文本", options: [], allowCustom: true, preserveCustomText: true },
        { question: "可选字段", options: [{ label: "跳过此项" }], allowCustom: true },
      ],
    },
    [["同名答案"], [CLARIFICATION_CUSTOM_OPTION_LABEL], ["跳过此项"]],
    ["同名答案", "  原样保留\n第二行  ", ""],
  );

  expect(answers).toEqual({
    toolUseId: "agy-form",
    selections: [["同名答案"], ["  原样保留\n第二行  "], ["跳过此项"]],
    customInputIndices: [1],
  });
});

test("multi-select skip and empty-list choices stay exclusive", () => {
  expect(nextClarificationMultiSelection(["选项 A"], "跳过此项")).toEqual(["跳过此项"]);
  expect(nextClarificationMultiSelection(["跳过此项"], "选项 B")).toEqual(["选项 B"]);
  expect(nextClarificationMultiSelection(["选项 A"], "提交空列表")).toEqual(["提交空列表"]);
  expect(nextClarificationMultiSelection(["提交空列表"], "提交空列表")).toEqual([]);
});

test("ClarificationPanel advances intermediate single-choice questions without a next button", () => {
  const markup = renderLocalized(
    createElement(ClarificationPanel, {
      request: {
        threadId: "thread-1",
        toolUseId: "tool-1",
        questions: [
          {
            question: "第一题",
            options: [{ label: "选项一", description: "说明" }],
            multiSelect: false,
          },
          {
            question: "第二题",
            options: [{ label: "选项二", description: "说明" }],
            multiSelect: false,
          },
        ],
      },
      variant: "dock",
      onSubmit: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );

  expect(markup).toContain("跳过");
  expect(markup).not.toContain(">下一题<");
  expect(markup).not.toContain(">确认<");
});

test("ClarificationPanel normalizes Codex full-width recommended labels", () => {
  const markup = renderLocalized(
    createElement(ClarificationPanel, {
      request: {
        threadId: "thread-1",
        toolUseId: "tool-1",
        questions: [
          {
            question: "是否保留记录？",
            options: [{ label: "保留（Recommended）", description: "便于审计" }],
            multiSelect: false,
          },
        ],
      },
      variant: "dock",
      onSubmit: () => {},
      onDismiss: () => {},
    }),
    "zh-CN",
  );

  expect(markup).toContain("（推荐）");
  expect(markup).not.toContain("（Recommended）");
});
