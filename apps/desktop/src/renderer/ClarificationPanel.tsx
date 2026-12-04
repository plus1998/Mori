import { ChevronLeft, ChevronRight, Info, Loader2, Pencil, X } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  CLARIFICATION_CUSTOM_OPTION_LABEL,
  isClarificationOptionalTextOnly,
  isClarificationQuestionReady,
  resolveClarificationQuestionAnswer,
} from "../shared/clarification";
import type {
  ClarificationAnswers,
  ClarificationQuestion,
  ClarificationQuestionOption,
  ClarificationRequest,
} from "../shared/ipc";

interface ClarificationPanelProps {
  request: ClarificationRequest;
  busy?: boolean;
  variant?: "feed" | "dock";
  onSubmit: (answers: ClarificationAnswers) => void;
  onDismiss: () => void;
}

const RECOMMENDED_LABEL_PREFIX = /^\s*(?:\(Recommended\)|（Recommended）|（推荐）)\s*/i;
const RECOMMENDED_LABEL_SUFFIX = /\s*(?:\(Recommended\)|（Recommended）|（推荐）)$/i;
// Fallback control labels for legacy multi-select payloads that predate `option.kind`.
const LEGACY_EXCLUSIVE_MULTI_SELECT_LABELS = new Set(["跳过此项", "提交空列表"]);

function isExclusiveMultiSelectOption(
  label: string,
  options?: readonly ClarificationQuestionOption[],
): boolean {
  if (options) {
    const matched = options.find((option) => option.label === label);
    if (matched) {
      return matched.kind === "skip" || matched.kind === "empty";
    }
  }
  return LEGACY_EXCLUSIVE_MULTI_SELECT_LABELS.has(label);
}

function isRecommendedOption(option: { label: string; recommended?: boolean }): boolean {
  return (
    option.recommended === true ||
    RECOMMENDED_LABEL_PREFIX.test(option.label) ||
    RECOMMENDED_LABEL_SUFFIX.test(option.label)
  );
}

function formatOptionLabel(label: string): string {
  const withoutPrefix = label.replace(RECOMMENDED_LABEL_PREFIX, "").trim();
  const base = withoutPrefix || label.trim();
  const withoutSuffix = base.replace(RECOMMENDED_LABEL_SUFFIX, "").trim();
  return withoutSuffix || base;
}

function isQuestionReady(question: ClarificationQuestion, selection: string[], customText: string): boolean {
  const allowedSelection =
    question.allowCustom === false
      ? selection.filter((label) => label !== CLARIFICATION_CUSTOM_OPTION_LABEL)
      : selection;
  return isClarificationQuestionReady(
    allowedSelection,
    customText,
    question.preserveCustomText === true,
    question.allowCustom !== false,
    question,
  );
}

export function buildClarificationAnswers(
  request: ClarificationRequest,
  selections: readonly (readonly string[])[],
  customTexts: readonly string[],
): ClarificationAnswers {
  const customInputIndices: number[] = [];
  const resolvedSelections = request.questions.map((question, index) => {
    const selected = [...(selections[index] ?? [])];
    const allowCustom = question.allowCustom !== false;
    const customText = customTexts[index] ?? "";
    const optionalTextOnlyBlank =
      isClarificationOptionalTextOnly(question) &&
      selected.includes(CLARIFICATION_CUSTOM_OPTION_LABEL) &&
      customText.length === 0;
    if (allowCustom && selected.includes(CLARIFICATION_CUSTOM_OPTION_LABEL) && !optionalTextOnlyBlank) {
      customInputIndices.push(index);
    }
    const allowedSelection = allowCustom
      ? selected
      : selected.filter((label) => label !== CLARIFICATION_CUSTOM_OPTION_LABEL);
    return resolveClarificationQuestionAnswer(
      allowedSelection,
      customText,
      question.preserveCustomText === true,
      allowCustom,
      question,
    );
  });
  return {
    toolUseId: request.toolUseId,
    selections: resolvedSelections,
    ...(customInputIndices.length > 0 ? { customInputIndices } : {}),
  };
}

export function nextClarificationMultiSelection(
  selected: string[],
  optionLabel: string,
  options?: readonly ClarificationQuestionOption[],
): string[] {
  const withoutCustom = selected.filter((label) => label !== CLARIFICATION_CUSTOM_OPTION_LABEL);
  if (isExclusiveMultiSelectOption(optionLabel, options)) {
    return withoutCustom.includes(optionLabel)
      ? withoutCustom.filter((label) => label !== optionLabel)
      : [optionLabel];
  }
  const regularSelections = withoutCustom.filter((label) => !isExclusiveMultiSelectOption(label, options));
  return regularSelections.includes(optionLabel)
    ? regularSelections.filter((label) => label !== optionLabel)
    : [...regularSelections, optionLabel];
}

export function ClarificationPanel({
  request,
  busy,
  variant = "feed",
  onSubmit,
  onDismiss,
}: ClarificationPanelProps) {
  const { t } = useTranslation();
  const total = request.questions.length;
  const [questionIndex, setQuestionIndex] = useState(0);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [selections, setSelections] = useState<string[][]>(() =>
    request.questions.map((question) =>
      question.allowCustom !== false &&
      question.options.every((option) => option.label === CLARIFICATION_CUSTOM_OPTION_LABEL)
        ? [CLARIFICATION_CUSTOM_OPTION_LABEL]
        : [],
    ),
  );
  const [customTexts, setCustomTexts] = useState<string[]>(() => request.questions.map(() => ""));
  const customInputRef = useRef<HTMLTextAreaElement>(null);
  const optionButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectionsRef = useRef(selections);
  const customTextsRef = useRef(customTexts);
  selectionsRef.current = selections;
  customTextsRef.current = customTexts;

  const question = request.questions[questionIndex];
  const displayOptions = useMemo(() => {
    if (!question) {
      return [];
    }
    const hasCustomRow = question.options.some(
      (option) => option.label === CLARIFICATION_CUSTOM_OPTION_LABEL,
    );
    const options =
      question.allowCustom === false
        ? question.options.filter((option) => option.label !== CLARIFICATION_CUSTOM_OPTION_LABEL)
        : question.options;
    if (question.allowCustom === false || hasCustomRow) {
      return options;
    }
    return [
      ...options,
      {
        label: CLARIFICATION_CUSTOM_OPTION_LABEL,
        description: t("approval.clarification.customDescription"),
      },
    ];
  }, [question, t]);

  const optionCount = displayOptions.length;
  const customInputOnly = optionCount === 1 && displayOptions[0]?.label === CLARIFICATION_CUSTOM_OPTION_LABEL;

  const recommendedIndex = useMemo(() => {
    if (!question) {
      return -1;
    }
    return displayOptions.findIndex(isRecommendedOption);
  }, [question, displayOptions]);

  const currentSelection = selections[questionIndex] ?? [];
  const currentCustomText = customTexts[questionIndex] ?? "";
  const questionReady = question ? isQuestionReady(question, currentSelection, currentCustomText) : false;
  const allQuestionsReady = request.questions.every((item, index) =>
    isQuestionReady(item, selections[index] ?? [], customTexts[index] ?? ""),
  );
  const showCustomInput =
    question?.allowCustom !== false && currentSelection.includes(CLARIFICATION_CUSTOM_OPTION_LABEL);
  const optionalTextOnly = isClarificationOptionalTextOnly(question);
  const customTextConstraints = question?.form?.text;
  const customTextLength = [...currentCustomText].length;
  const customTextOverLimit =
    customTextConstraints?.maxLength !== undefined && customTextLength > customTextConstraints.maxLength;

  // Reset the highlighted option for each new question, even when the same index is recommended.
  // biome-ignore lint/correctness/useExhaustiveDependencies: The option set changes with questionIndex.
  useEffect(() => {
    setHighlightIndex(recommendedIndex >= 0 ? recommendedIndex : 0);
  }, [questionIndex, recommendedIndex]);

  // A new question can replace the textarea while showCustomInput stays true.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Refocus the replacement textarea on question changes.
  useEffect(() => {
    if (!showCustomInput || busy) {
      return;
    }
    customInputRef.current?.focus();
  }, [showCustomInput, questionIndex, busy]);

  const submitAll = useCallback(
    (selectionRows: string[][] = selectionsRef.current, texts: string[] = customTextsRef.current) => {
      onSubmit(buildClarificationAnswers(request, selectionRows, texts));
    },
    [onSubmit, request],
  );

  /**
   * Single-select fixed option: intermediate → next question; last → submit immediately.
   * Custom option only selects and focuses the free-form field.
   */
  function commitSingleSelect(selectionRows: string[][], nextSelection: string[]) {
    if (!question || question.multiSelect) {
      return;
    }
    if (nextSelection.includes(CLARIFICATION_CUSTOM_OPTION_LABEL)) {
      return;
    }
    const customText = customTextsRef.current[questionIndex] ?? "";
    if (!isQuestionReady(question, nextSelection, customText)) {
      return;
    }
    if (questionIndex >= total - 1) {
      const readyToSubmit = request.questions.every((item, index) =>
        isQuestionReady(item, selectionRows[index] ?? [], customTextsRef.current[index] ?? ""),
      );
      if (readyToSubmit) {
        submitAll(selectionRows, customTextsRef.current);
      }
      return;
    }
    setQuestionIndex((index) => index + 1);
  }

  function selectOption(optionLabel: string) {
    if (!question || busy) {
      return;
    }
    setSelections((current) => {
      const next = current.map((row) => [...row]);
      let nextSelection: string[] = [];
      if (question.multiSelect) {
        const row = next[questionIndex] ?? [];
        if (optionLabel === CLARIFICATION_CUSTOM_OPTION_LABEL) {
          next[questionIndex] = row.includes(optionLabel) ? [] : [optionLabel];
        } else {
          next[questionIndex] = nextClarificationMultiSelection(row, optionLabel, question.options);
        }
        nextSelection = next[questionIndex] ?? [];
      } else {
        next[questionIndex] = [optionLabel];
        nextSelection = next[questionIndex] ?? [];
        queueMicrotask(() => commitSingleSelect(next, nextSelection));
      }
      return next;
    });
  }

  function completeCurrentQuestion() {
    if (!questionReady || busy) {
      return;
    }
    if (questionIndex >= total - 1) {
      if (allQuestionsReady) {
        submitAll();
      }
      return;
    }
    setQuestionIndex((index) => index + 1);
  }

  function submitCustomFromInput() {
    if (!question || busy) {
      return;
    }
    const selection = selectionsRef.current[questionIndex] ?? [];
    const customText = customTextsRef.current[questionIndex] ?? "";
    if (!selection.includes(CLARIFICATION_CUSTOM_OPTION_LABEL)) {
      return;
    }
    if (!isQuestionReady(question, selection, customText)) {
      return;
    }
    if (questionIndex >= total - 1) {
      const readyToSubmit = request.questions.every((item, index) =>
        isQuestionReady(item, selectionsRef.current[index] ?? [], customTextsRef.current[index] ?? ""),
      );
      if (readyToSubmit) {
        submitAll(selectionsRef.current, customTextsRef.current);
      }
      return;
    }
    setQuestionIndex((index) => index + 1);
  }

  const isLastQuestion = questionIndex >= total - 1;
  const docked = variant === "dock";
  const needsExplicitConfirm = Boolean(question?.multiSelect || showCustomInput);
  const showConfirmFooter = Boolean(needsExplicitConfirm && isLastQuestion);
  const showStepContinueFooter = Boolean(needsExplicitConfirm && !isLastQuestion);
  const showBusyFooter = Boolean(busy && isLastQuestion && !needsExplicitConfirm);

  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) {
      event.preventDefault();
      onDismiss();
    }
  }

  function handleOptionsKeyDown(event: ReactKeyboardEvent<HTMLUListElement>) {
    if (busy || optionCount === 0) {
      return;
    }
    const focusedIndex = optionButtonRefs.current.indexOf(event.target as HTMLButtonElement);
    const currentIndex = focusedIndex >= 0 ? focusedIndex : highlightIndex;
    let nextIndex: number;
    if (event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % optionCount;
    } else if (event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + optionCount) % optionCount;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = optionCount - 1;
    } else {
      return;
    }
    event.preventDefault();
    setHighlightIndex(nextIndex);
    optionButtonRefs.current[nextIndex]?.focus();
  }

  if (!question) {
    return null;
  }

  const formattedQuestionTitle = question.question.replace(
    /^Other(?=\n|$)/u,
    t("approval.clarification.supplementalDetails"),
  );
  const customInputLabel =
    customTextConstraints?.label && customTextConstraints.label.toLowerCase() !== "other"
      ? customTextConstraints.label
      : t("approval.clarification.customLabel");
  const showCustomRequiredBadge =
    !optionalTextOnly &&
    (question.preserveCustomText ? currentCustomText.length === 0 : !currentCustomText.trim());

  const panelBody = (
    <>
      <header className="clarification-top">
        <h2 className="clarification-title">{formattedQuestionTitle}</h2>
        <div className="clarification-header-actions">
          {total > 1 ? (
            <div className="clarification-pagination">
              <button
                type="button"
                className="clarification-page-btn"
                disabled={busy || questionIndex === 0}
                onClick={() => setQuestionIndex((index) => index - 1)}
                aria-label={t("approval.clarification.previous")}
              >
                <ChevronLeft size={16} />
              </button>
              <span className="clarification-page-label">
                {questionIndex + 1} / {total}
              </span>
              <button
                type="button"
                className="clarification-page-btn"
                disabled={busy || questionIndex >= total - 1 || !questionReady}
                onClick={() => setQuestionIndex((index) => index + 1)}
                aria-label={t("approval.clarification.next")}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          ) : null}
          {docked ? (
            <button
              type="button"
              className="clarification-close"
              disabled={busy}
              onClick={onDismiss}
              aria-label={t("approval.clarification.close")}
            >
              <X size={18} />
            </button>
          ) : null}
        </div>
      </header>

      {!customInputOnly ? (
        <ul
          className="clarification-option-list"
          role={question.multiSelect ? "group" : "radiogroup"}
          aria-label={t("approval.clarification.options")}
          onKeyDown={handleOptionsKeyDown}
        >
          {displayOptions.map((option, optionIndex) => {
            const selected = currentSelection.includes(option.label);
            const highlighted = highlightIndex === optionIndex;
            const recommended = isRecommendedOption(option);
            const buttonProps = {
              type: "button" as const,
              tabIndex: question.multiSelect || highlighted ? undefined : -1,
              className: [
                "clarification-option-row",
                selected ? "is-selected" : "",
                highlighted ? "is-highlighted" : "",
              ]
                .filter(Boolean)
                .join(" "),
              disabled: busy,
              onMouseEnter: () => setHighlightIndex(optionIndex),
              onFocus: () => setHighlightIndex(optionIndex),
              onClick: () => selectOption(option.label),
              ref: (element: HTMLButtonElement | null) => {
                optionButtonRefs.current[optionIndex] = element;
              },
            };
            const optionLabelText =
              option.label === CLARIFICATION_CUSTOM_OPTION_LABEL
                ? t("approval.clarification.customLabel")
                : option.kind === "skip"
                  ? t("common.skip")
                  : option.kind === "empty"
                    ? t("approval.clarification.emptySelection")
                    : formatOptionLabel(option.label);
            const optionContent = (
              <>
                <span className="clarification-option-index">
                  {option.label === CLARIFICATION_CUSTOM_OPTION_LABEL ? (
                    <Pencil size={14} strokeWidth={1.75} aria-hidden />
                  ) : (
                    optionIndex + 1
                  )}
                </span>
                <span className="clarification-option-body">
                  <span className="clarification-option-label">
                    {optionLabelText}
                    {recommended ? (
                      <span className="clarification-recommended">
                        {t("approval.clarification.recommended")}
                      </span>
                    ) : null}
                  </span>
                  {option.description ? (
                    <span className="clarification-option-desc">{option.description}</span>
                  ) : null}
                </span>
                {option.description ? (
                  <span className="clarification-info" title={option.description}>
                    <Info size={14} aria-hidden />
                  </span>
                ) : null}
                {docked && selected && option.label !== CLARIFICATION_CUSTOM_OPTION_LABEL ? (
                  <ChevronRight className="clarification-option-arrow" size={18} aria-hidden />
                ) : null}
              </>
            );
            return (
              <li key={option.label} role="presentation">
                {question.multiSelect ? (
                  <button {...buttonProps} role="checkbox" aria-checked={selected}>
                    {optionContent}
                  </button>
                ) : (
                  <button {...buttonProps} role="radio" aria-checked={selected}>
                    {optionContent}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {showCustomInput ? (
        <div className="clarification-custom">
          <label className="clarification-custom-label" htmlFor={`clarification-custom-${request.toolUseId}`}>
            {customInputLabel}
            {showCustomRequiredBadge ? (
              <span className="clarification-custom-required">{t("approval.clarification.required")}</span>
            ) : null}
          </label>
          <textarea
            id={`clarification-custom-${request.toolUseId}`}
            ref={customInputRef}
            className="clarification-custom-input"
            disabled={busy}
            aria-invalid={customTextOverLimit || undefined}
            rows={3}
            placeholder={t("approval.clarification.placeholder")}
            value={currentCustomText}
            onChange={(event) => {
              const value = event.target.value;
              setCustomTexts((current) => {
                const next = [...current];
                next[questionIndex] = value;
                return next;
              });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                if (!isQuestionReady(question, currentSelection, currentCustomText)) {
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                submitCustomFromInput();
              }
            }}
          />
          {customTextConstraints?.maxLength !== undefined ? (
            <p className="clarification-custom-count">
              {customTextLength} / {customTextConstraints.maxLength}
            </p>
          ) : (
            <p className="clarification-custom-hint">{t("approval.clarification.customHint")}</p>
          )}
        </div>
      ) : null}

      <footer className="clarification-footer">
        {showBusyFooter ? (
          <button type="button" className="clarification-continue" disabled>
            <Loader2 size={14} className="spinning" aria-hidden />
            {t("approval.clarification.submitting")}
          </button>
        ) : null}
        {showConfirmFooter ? (
          <button
            type="button"
            className="clarification-continue"
            disabled={busy || !allQuestionsReady}
            onClick={completeCurrentQuestion}
          >
            {busy ? (
              <>
                <Loader2 size={14} className="spinning" aria-hidden />
                {t("approval.clarification.submitting")}
              </>
            ) : showCustomInput && !question.multiSelect ? (
              t("approval.clarification.sendAnswer")
            ) : (
              t("approval.clarification.completeSelection")
            )}
          </button>
        ) : null}
        {showStepContinueFooter ? (
          <>
            <button type="button" className="clarification-dismiss" disabled={busy} onClick={onDismiss}>
              {busy ? (
                <>
                  <Loader2 size={14} className="spinning" aria-hidden />
                  {t("common.processing")}
                </>
              ) : docked ? (
                t("common.skip")
              ) : (
                <>
                  {t("common.dismiss")} <kbd>ESC</kbd>
                </>
              )}
            </button>
            <button
              type="button"
              className="clarification-continue"
              disabled={busy || !questionReady}
              onClick={completeCurrentQuestion}
            >
              {t("approval.clarification.completeSelection")}
            </button>
          </>
        ) : null}
        {!isLastQuestion && !needsExplicitConfirm ? (
          <button type="button" className="clarification-dismiss" disabled={busy} onClick={onDismiss}>
            {busy ? (
              <>
                <Loader2 size={14} className="spinning" aria-hidden />
                {t("common.processing")}
              </>
            ) : docked ? (
              t("common.skip")
            ) : (
              <>
                {t("common.dismiss")} <kbd>ESC</kbd>
              </>
            )}
          </button>
        ) : null}
      </footer>
    </>
  );

  if (docked) {
    return (
      <div className="codex-composer is-compact clarification-dock-shell">
        <section
          className="composer-primary clarification-dock-inner"
          aria-label={t("approval.clarification.label")}
          onKeyDown={handlePanelKeyDown}
        >
          {panelBody}
        </section>
      </div>
    );
  }

  return (
    <section
      className="clarification-panel codex-style"
      aria-label={t("approval.clarification.label")}
      onKeyDown={handlePanelKeyDown}
    >
      {panelBody}
    </section>
  );
}
