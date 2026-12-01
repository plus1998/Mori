import { Check, Loader2 } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isClarificationFormAnswerValid } from "../shared/clarification";
import type { ClarificationAnswers, ClarificationQuestion, ClarificationRequest } from "../shared/ipc";

type FormAnswer = { choices: string[]; text: string };
const EMPTY_FORM_ANSWER: FormAnswer = { choices: [], text: "" };

export function nextClarificationOptionIndex(index: number, key: string, length: number): number | undefined {
  if (length <= 0) return undefined;
  if (key === "ArrowDown" || key === "ArrowRight") return (index + 1) % length;
  if (key === "ArrowUp" || key === "ArrowLeft") return (index - 1 + length) % length;
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  return undefined;
}

export function nextClarificationFormAnswer(
  question: ClarificationQuestion,
  answer: FormAnswer,
  label: string,
): FormAnswer {
  const option = question.options.find((item) => item.label === label);
  if (option?.kind === "skip" || option?.kind === "empty") {
    return { choices: answer.choices.includes(label) ? [] : [label], text: "" };
  }
  const choices = question.multiSelect
    ? answer.choices.includes(label)
      ? answer.choices.filter((item) => item !== label)
      : [
          ...answer.choices.filter(
            (item) =>
              !["empty", "skip"].includes(
                question.options.find((optionItem) => optionItem.label === item)?.kind ?? "",
              ),
          ),
          label,
        ]
    : !question.form?.required && answer.choices.includes(label)
      ? []
      : [label];
  return {
    ...answer,
    choices: choices.filter(
      (item) => question.options.find((optionItem) => optionItem.label === item)?.kind !== "skip",
    ),
  };
}

function isAnswerValid(question: ClarificationQuestion, answer: FormAnswer): boolean {
  if (!question.form) return false;
  return isClarificationFormAnswerValid(question, answer.choices, answer.text);
}

export function ClarificationFormPanel({
  request,
  busy,
  onSubmit,
  onDismiss,
}: {
  request: ClarificationRequest;
  busy?: boolean;
  onSubmit: (answers: ClarificationAnswers) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const optionButtonRefs = useRef<Array<Array<HTMLButtonElement | null>>>([]);
  const [answers, setAnswers] = useState<FormAnswer[]>(() =>
    request.questions.map(() => ({ choices: [], text: "" })),
  );
  const canSubmit = request.questions.every((question, index) =>
    isAnswerValid(question, answers[index] ?? EMPTY_FORM_ANSWER),
  );

  function handleOptionsKeyDown(
    event: ReactKeyboardEvent<HTMLUListElement>,
    questionIndex: number,
    optionCount: number,
  ) {
    if (busy) return;
    const focusedIndex =
      optionButtonRefs.current[questionIndex]?.indexOf(event.target as HTMLButtonElement) ?? -1;
    if (focusedIndex < 0) return;
    const nextIndex = nextClarificationOptionIndex(focusedIndex, event.key, optionCount);
    if (nextIndex === undefined) return;
    event.preventDefault();
    optionButtonRefs.current[questionIndex]?.[nextIndex]?.focus();
  }

  function selectOption(question: ClarificationQuestion, index: number, label: string) {
    setAnswers((current) =>
      current.map((answer, row) =>
        row === index ? nextClarificationFormAnswer(question, answer, label) : answer,
      ),
    );
  }

  return (
    <div className="codex-composer is-compact clarification-dock-shell">
      <form
        className="composer-primary clarification-dock-inner clarification-form"
        aria-label={t("approval.clarification.label")}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) {
            event.preventDefault();
            event.stopPropagation();
            onDismiss();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !canSubmit) return;
          const customInputIndices = answers.flatMap((answer, index) =>
            answer.text.length > 0 ? [index] : [],
          );
          onSubmit({
            toolUseId: request.toolUseId,
            selections: answers.map((answer) =>
              answer.text.length > 0 ? [...answer.choices, answer.text] : answer.choices,
            ),
            ...(customInputIndices.length ? { customInputIndices } : {}),
          });
        }}
      >
        {request.contextMessage && <p className="clarification-form-context">{request.contextMessage}</p>}
        <div className="clarification-form-fields">
          {request.questions.map((question, index) => {
            const answer = answers[index] ?? EMPTY_FORM_ANSWER;
            const fieldId = `${id}-${index}`;
            const field = question.form;
            if (!field) return null;
            const textLength = Array.from(answer.text).length;
            const textOverLimit = field.text?.maxLength !== undefined && textLength > field.text.maxLength;
            const optionItems = question.options.map((option, optionIndex) => {
              const selected = answer.choices.includes(option.label);
              const label =
                option.kind === "skip"
                  ? t("common.skip")
                  : option.kind === "empty"
                    ? t("approval.clarification.emptySelection")
                    : option.label;
              return (
                <li key={option.label} role="presentation">
                  <button
                    type="button"
                    role={question.multiSelect ? "checkbox" : "radio"}
                    aria-checked={selected}
                    tabIndex={
                      question.multiSelect || selected || (!answer.choices.length && optionIndex === 0)
                        ? 0
                        : -1
                    }
                    className={`clarification-option-row${selected ? " is-selected" : ""}`}
                    disabled={busy}
                    ref={(element) => {
                      const rowRefs = optionButtonRefs.current[index] ?? [];
                      rowRefs[optionIndex] = element;
                      optionButtonRefs.current[index] = rowRefs;
                    }}
                    onClick={() => selectOption(question, index, option.label)}
                  >
                    <span className="clarification-form-check" aria-hidden="true">
                      {selected &&
                        (question.multiSelect ? (
                          <Check size={14} />
                        ) : (
                          <span className="clarification-form-radio-dot" />
                        ))}
                    </span>
                    <span className="clarification-option-body">
                      <span className="clarification-option-label">{label}</span>
                      {option.description && (
                        <span className="clarification-option-desc">{option.description}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            });
            return (
              <section
                className="clarification-form-field"
                key={fieldId}
                aria-labelledby={`${fieldId}-title`}
              >
                <h3 className="clarification-title" id={`${fieldId}-title`}>
                  {question.question.replace(
                    /^Other(?=\n|$)/u,
                    t("approval.clarification.supplementalDetails"),
                  )}
                  {field.required && (
                    <span className="clarification-custom-required">
                      {t("approval.clarification.required")}
                    </span>
                  )}
                </h3>
                {question.options.length > 0 &&
                  (question.multiSelect ? (
                    <ul
                      className="clarification-option-list"
                      role="group"
                      aria-label={question.question}
                      onKeyDown={(event) => handleOptionsKeyDown(event, index, question.options.length)}
                    >
                      {optionItems}
                    </ul>
                  ) : (
                    <ul
                      className="clarification-option-list"
                      role="radiogroup"
                      aria-label={question.question}
                      aria-required={field.required}
                      onKeyDown={(event) => handleOptionsKeyDown(event, index, question.options.length)}
                    >
                      {optionItems}
                    </ul>
                  ))}
                {question.allowCustom && field.text && (
                  <div className="clarification-custom">
                    <label className="clarification-custom-label" htmlFor={fieldId}>
                      {field.text.label && field.text.label.toLowerCase() !== "other"
                        ? field.text.label
                        : t("approval.clarification.customLabel")}
                      {field.text.required && (
                        <span className="clarification-custom-required">
                          {t("approval.clarification.required")}
                        </span>
                      )}
                    </label>
                    <textarea
                      id={fieldId}
                      className="clarification-custom-input"
                      disabled={
                        busy ||
                        answer.choices.some(
                          (choice) =>
                            question.options.find((option) => option.label === choice)?.kind === "skip",
                        )
                      }
                      aria-required={field.text.required}
                      aria-invalid={textOverLimit || undefined}
                      rows={2}
                      value={answer.text}
                      onChange={(event) => {
                        const text = event.target.value;
                        setAnswers((current) =>
                          current.map((item, row) => (row === index ? { ...item, text } : item)),
                        );
                      }}
                    />
                    {field.text.maxLength !== undefined && (
                      <p className="clarification-custom-hint">
                        {textLength} / {field.text.maxLength}
                      </p>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        <footer className="clarification-footer">
          <button type="button" className="clarification-dismiss" disabled={busy} onClick={onDismiss}>
            {t("common.skip")}
          </button>
          <button type="submit" className="clarification-continue" disabled={busy || !canSubmit}>
            {busy && <Loader2 size={14} className="spinning" aria-hidden="true" />}
            {t(busy ? "approval.clarification.submitting" : "approval.clarification.sendAnswer")}
          </button>
        </footer>
      </form>
    </div>
  );
}
