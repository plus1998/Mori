import { expect, test } from "bun:test";
import { createElement } from "react";
import { mapAcpElicitationToClarification } from "../src/main/acp-elicitation-bridge";
import {
  nextClarificationFormAnswer,
  nextClarificationOptionIndex,
} from "../src/renderer/ClarificationFormPanel";
import { ClarificationPanel } from "../src/renderer/ClarificationPanel";
import { isClarificationFormAnswerValid } from "../src/shared/clarification";
import type { ClarificationRequest } from "../src/shared/ipc";
import { renderLocalized } from "./i18n-test";

const mappedRequest: ClarificationRequest = mapAcpElicitationToClarification(
  "thr-agy-form-test",
  "agy-form-test",
  "The agent has a question.",
  {
    type: "object",
    properties: {
      q1: {
        type: "string",
        title: "Which color?",
        oneOf: [
          { const: "1", title: "Blue with a long description that should wrap across the available width" },
          { const: "2", title: "Green" },
        ],
      },
      q1_other: { type: "string", maxLength: 2 },
    },
    required: ["q1"],
  },
).request;

function render(locale: "zh-CN" | "en-US", request: ClarificationRequest = mappedRequest) {
  return renderLocalized(
    createElement(ClarificationPanel, {
      request,
      onSubmit: () => undefined,
      onDismiss: () => undefined,
    }),
    locale,
  );
}

test("AGY form displays its context once, wraps long choices and keeps enum input closed", () => {
  const markup = render("zh-CN");
  expect(markup.match(/The agent has a question\./gu)).toHaveLength(1);
  expect(markup).toContain("Which color?");
  expect(markup).toContain("Blue with a long description that should wrap across the available width");
  expect(markup).toContain('role="radiogroup"');
  expect(markup).toContain('role="radio"');
  expect(markup.match(/role="radio"/gu)).toHaveLength(2);
  expect(markup).toContain('aria-checked="false"');
  expect(markup).toContain("（必填）");
  expect(markup.match(/clarification-custom-input/gu)).toHaveLength(1);
  expect(markup).not.toContain('maxLength="2"');
  expect(markup).not.toContain('maxlength="2"');
  expect(markup).toContain("发送回答");
});

test("optional AGY fields can be omitted while required fields still block empty submission", () => {
  expect(isClarificationFormAnswerValid(mappedRequest.questions[1]!, [], "")).toBe(true);
  expect(isClarificationFormAnswerValid(mappedRequest.questions[0]!, [], "")).toBe(false);
  expect(isClarificationFormAnswerValid(mappedRequest.questions[1]!, [], "a👍")).toBe(true);
  expect(isClarificationFormAnswerValid(mappedRequest.questions[1]!, [], "ab👍")).toBe(false);
});

test("optional single-select fields can be toggled off while required ones stay selected", () => {
  const optionalRadio = {
    question: "Optional color?",
    options: [{ label: "Blue" }, { label: "Green" }],
    allowCustom: false,
    form: { required: false, minSelections: 1, maxSelections: 1 },
  };
  const selected = nextClarificationFormAnswer(optionalRadio, { choices: [], text: "" }, "Blue");
  expect(selected.choices).toEqual(["Blue"]);
  const cleared = nextClarificationFormAnswer(optionalRadio, selected, "Blue");
  expect(cleared.choices).toEqual([]);

  const requiredRadio = mappedRequest.questions[0]!;
  const kept = nextClarificationFormAnswer(requiredRadio, { choices: ["Green"], text: "" }, "Green");
  expect(kept.choices).toEqual(["Green"]);
});

test("AGY form option keyboard navigation wraps and supports Home/End", () => {
  expect(nextClarificationOptionIndex(0, "ArrowUp", 3)).toBe(2);
  expect(nextClarificationOptionIndex(2, "ArrowDown", 3)).toBe(0);
  expect(nextClarificationOptionIndex(1, "ArrowLeft", 3)).toBe(0);
  expect(nextClarificationOptionIndex(1, "ArrowRight", 3)).toBe(2);
  expect(nextClarificationOptionIndex(2, "Home", 3)).toBe(0);
  expect(nextClarificationOptionIndex(0, "End", 3)).toBe(2);
  expect(nextClarificationOptionIndex(0, "Enter", 3)).toBeUndefined();
  expect(nextClarificationOptionIndex(0, "ArrowDown", 0)).toBeUndefined();
});

test("AGY form actions and free-text labels localize for English without leaking Chinese", () => {
  const markup = render("en-US");
  expect(markup).toContain("Custom explanation");
  expect(markup).toContain("Skip");
  expect(markup).toContain("Send answer");
  expect(markup).toContain("The agent has a question.");
  expect(markup).not.toMatch(/[\u3400-\u9fff]/u);
});
