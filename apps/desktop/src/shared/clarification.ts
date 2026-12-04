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

export function isClarificationOptionalTextOnly(question?: ClarificationQuestion): boolean {
  return Boolean(
    question &&
      question.options.length === 0 &&
      question.allowCustom !== false &&
      question.form?.required === false,
  );
}

export function resolveClarificationQuestionAnswer(
  selectedLabels: string[],
  customText: string,
  preserveCustomText = false,
  allowCustom = true,
  question?: ClarificationQuestion,
): string[] {
  if (!allowCustom) {
    return selectedLabels;
  }
  const trimmed = customText.trim();
  if (selectedLabels.includes(CLARIFICATION_CUSTOM_OPTION_LABEL)) {
    if (isClarificationOptionalTextOnly(question) && customText.length === 0) {
      return [];
    }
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
  question?: ClarificationQuestion,
): boolean {
  const textConstraints = question?.form?.text;
  if (allowCustom && selectedLabels.includes(CLARIFICATION_CUSTOM_OPTION_LABEL)) {
    if (isClarificationOptionalTextOnly(question) && customText.length === 0) {
      return true;
    }
    const hasText = preserveCustomText ? customText.length > 0 : customText.trim().length > 0;
    if (!hasText) {
      return false;
    }
    if (textConstraints) {
      const length = [...customText].length;
      if (length < (textConstraints.minLength ?? 0)) {
        return false;
      }
      if (textConstraints.maxLength !== undefined && length > textConstraints.maxLength) {
        return false;
      }
    }
    return true;
  }
  if (selectedLabels.length === 0) {
    return false;
  }
  const hasExclusiveControl = selectedLabels.some((label) => {
    const kind = question?.options.find((option) => option.label === label)?.kind;
    return kind === "skip" || kind === "empty";
  });
  if (hasExclusiveControl) {
    return selectedLabels.length === 1;
  }
  if (allowCustom && selectedLabels.some((label) => optionRequiresCustomExplanation(label))) {
    return false;
  }
  if (question?.form) {
    const minSelections = question.form.minSelections ?? 1;
    const maxSelections = question.form.maxSelections ?? (question.multiSelect ? question.options.length : 1);
    if (selectedLabels.length < minSelections || selectedLabels.length > maxSelections) {
      return false;
    }
  }
  return true;
}
