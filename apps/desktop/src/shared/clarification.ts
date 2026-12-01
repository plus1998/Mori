import type { ClarificationQuestion } from "./ipc";

/** UI-only option label; answer submitted uses textarea content, not this label. */
export const CLARIFICATION_CUSTOM_OPTION_LABEL = "其他（自定义说明）";

export function optionRequiresCustomExplanation(label: string): boolean {
  if (label === CLARIFICATION_CUSTOM_OPTION_LABEL) {
    return true;
  }
  // Match AI options that explicitly ask for free-form input — not bare「其他」choices.
  return /请说明|请描述|请输入|请填写|自定义说明|(?:^|\b)other\b.*(?:specify|explain)|\bspecify\b|\bexplain\b/i.test(
    label,
  );
}

export function resolveClarificationQuestionAnswer(
  selectedLabels: string[],
  customText: string,
  preserveCustomText = false,
  allowCustom = true,
): string[] {
  if (!allowCustom) {
    return selectedLabels;
  }
  const trimmed = customText.trim();
  if (selectedLabels.includes(CLARIFICATION_CUSTOM_OPTION_LABEL)) {
    if (preserveCustomText && customText.length > 0) {
      return [customText];
    }
    if (trimmed) {
      return [trimmed];
    }
  }
  return selectedLabels.filter((label) => label !== CLARIFICATION_CUSTOM_OPTION_LABEL);
}

export function isClarificationQuestionReady(
  selectedLabels: string[],
  customText: string,
  preserveCustomText = false,
  allowCustom = true,
): boolean {
  if (!allowCustom) {
    return selectedLabels.length > 0;
  }
  if (selectedLabels.includes(CLARIFICATION_CUSTOM_OPTION_LABEL)) {
    return preserveCustomText ? customText.length > 0 : customText.trim().length > 0;
  }
  if (selectedLabels.length === 0) {
    return false;
  }
  if (selectedLabels.some((label) => optionRequiresCustomExplanation(label))) {
    return false;
  }
  return true;
}
export function isClarificationFormAnswerValid(
  question: ClarificationQuestion,
  choices: readonly string[],
  text: string,
): boolean {
  const form = question.form;
  if (!form) return false;
  const hasText = text.length > 0;
  const textLength = [...text].length;
  const selectable = choices.filter(
    (value) =>
      !["skip", "empty"].includes(question.options.find((option) => option.label === value)?.kind ?? ""),
  );
  const emptyListSelected = choices.some(
    (value) => question.options.find((option) => option.label === value)?.kind === "empty",
  );
  return (
    (!form.required || selectable.length > 0 || hasText || emptyListSelected) &&
    (!selectable.length || selectable.length >= (form.minSelections ?? 1)) &&
    selectable.length <= (form.maxSelections ?? (question.multiSelect ? question.options.length : 1)) &&
    new Set(choices).size === choices.length &&
    choices.every((value) => question.options.some((option) => option.label === value)) &&
    (!emptyListSelected || selectable.length === 0) &&
    (!form.text?.required || hasText) &&
    (!hasText ||
      Boolean(
        form.text &&
          textLength >= (form.text.minLength ?? 0) &&
          textLength <= (form.text.maxLength ?? Infinity),
      ))
  );
}
