import type { AcpElicitationHandler, AcpElicitationOutcome, AcpElicitationRequest } from "@eco/runtime";
import { CLARIFICATION_CUSTOM_OPTION_LABEL } from "../shared/clarification";
import type { ClarificationAnswers, ClarificationQuestion, ClarificationRequest } from "../shared/ipc";
import {
  cancelPendingClarification,
  formatClarificationAnswersSummary,
  getPendingClarificationByToolUseId,
  registerPendingClarification,
} from "./clarification-bridge.js";

/**
 * Lossless bridge boundary: object forms with flat string fields and string enums,
 * plus string-array enum fields for multi-select. Paired optional `<key>` + `<key>_other`
 * fields (Antigravity `ask_question` wire shape) merge into a single "choices + Other"
 * clarification question so the standard step-by-step ClarificationPanel handles them.
 * Nested objects, numeric/boolean fields, refs, defaults, patterns, and conditional
 * schemas are rejected explicitly.
 */
const EMPTY_ARRAY_OPTION_LABEL = "提交空列表";
const SKIP_OPTION_LABEL = "跳过此项";
const RECOMMENDED_LABEL_PREFIX = /^\s*(?:\(Recommended\)|（Recommended）|（推荐）)\s*/i;
const RECOMMENDED_LABEL_SUFFIX = /\s*(?:\(Recommended\)|（Recommended）|（推荐）)$/i;
let nextAcpElicitationId = 1;

export type AcpElicitationBridgeEmitType = "clarification.requested" | "clarification.answered";

export interface AcpElicitationBridgeDeps {
  emit: (
    type: AcpElicitationBridgeEmitType,
    message: string,
    clarification: ClarificationRequest,
    toolStatus: "started" | "completed",
    answers?: ClarificationAnswers,
  ) => void;
  updateThreadRunning: () => void;
  registerPending?: (
    threadId: string,
    toolUseId: string,
    questions: ClarificationRequest["questions"],
    validate: (answers: ClarificationAnswers) => void,
    requestOptions?: Pick<ClarificationRequest, "presentation" | "declineOnDismiss" | "contextMessage">,
  ) => Promise<ClarificationAnswers>;
  cancelPending?: (toolUseId: string, reason: string) => boolean;
  hasPending?: (toolUseId: string) => boolean;
}

type WireChoice = { label: string; value: string; description?: string; recommended?: boolean };

interface MappedField {
  key: string;
  question: ClarificationQuestion;
  decode: (
    selection: readonly string[],
    fromCustomInput: boolean,
  ) => Array<[string, unknown]>;
}

export interface MappedAcpElicitationForm {
  request: ClarificationRequest;
  decode: (answers: ClarificationAnswers) => Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(detail: string): never {
  throw Object.assign(new Error(`Antigravity elicitation ${detail}`), { code: -32602 });
}

function assertOnlyKeys(record: Record<string, unknown>, keys: readonly string[], context: string): void {
  const unsupported = Object.keys(record).filter((key) => !keys.includes(key));
  if (unsupported.length) {
    fail(`${context} uses unsupported schema keywords: ${unsupported.join(", ")}.`);
  }
}

function readOptionalText(value: unknown, key: string, context: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") fail(`${context}.${key} must be a string.`);
  const text = value.trim();
  return text || undefined;
}

function readNonNegativeInteger(value: unknown, fallback: number, key: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    fail(`${key} must be a non-negative integer.`);
  }
  return value as number;
}

function parseChoiceRecommendation(rawLabel: string): { label: string; recommended: boolean } {
  const trimmed = rawLabel.trim();
  if (!trimmed) fail("choice title must not be empty.");
  let label = trimmed;
  let recommended = false;
  if (RECOMMENDED_LABEL_PREFIX.test(label)) {
    const stripped = label.replace(RECOMMENDED_LABEL_PREFIX, "").trim();
    if (stripped) {
      label = stripped;
      recommended = true;
    }
  }
  if (RECOMMENDED_LABEL_SUFFIX.test(label)) {
    const stripped = label.replace(RECOMMENDED_LABEL_SUFFIX, "").trim();
    if (stripped) {
      label = stripped;
      recommended = true;
    }
  }
  return { label, recommended };
}

function addUniqueChoiceLabel(label: string, used: Set<string>): string {
  let result = label.trim();
  if (!result) fail("choice title must not be empty.");
  let suffix = 2;
  while (used.has(result)) result = `${label.trim()} (${suffix++})`;
  used.add(result);
  return result;
}

function readStringChoices(key: string, schema: Record<string, unknown>): WireChoice[] | undefined {
  const hasEnum = Object.hasOwn(schema, "enum");
  const hasOneOf = Object.hasOwn(schema, "oneOf");
  const hasAnyOf = Object.hasOwn(schema, "anyOf");
  if (Number(hasEnum) + Number(hasOneOf) + Number(hasAnyOf) > 1) {
    fail(`${key} must use only one of enum, oneOf, or anyOf.`);
  }
  if (!hasEnum && !hasOneOf && !hasAnyOf) return undefined;

  let rawChoices: WireChoice[];
  if (hasEnum) {
    const values = schema.enum;
    if (
      !Array.isArray(values) ||
      values.length === 0 ||
      !values.every((value) => typeof value === "string")
    ) {
      fail(`${key}.enum must be a non-empty array of strings.`);
    }
    const names = schema.enumNames;
    if (
      names !== undefined &&
      (!Array.isArray(names) ||
        names.length !== values.length ||
        !names.every((item) => typeof item === "string"))
    ) {
      fail(`${key}.enumNames must contain one string label per enum value.`);
    }
    rawChoices = values.map((value, index) => {
      const parsed = parseChoiceRecommendation(Array.isArray(names) ? (names[index] as string) : value);
      return {
        value,
        label: parsed.label,
        ...(parsed.recommended ? { recommended: true } : {}),
      };
    });
  } else {
    if (Object.hasOwn(schema, "enumNames")) {
      fail(`${key}.enumNames can only be used with enum.`);
    }
    const entries = hasOneOf ? schema.oneOf : schema.anyOf;
    if (!Array.isArray(entries) || entries.length === 0) {
      fail(`${key}.${hasOneOf ? "oneOf" : "anyOf"} must be a non-empty array.`);
    }
    rawChoices = entries.map((entry, index) => {
      if (!isRecord(entry)) fail(`${key} choice ${index + 1} must be an object.`);
      assertOnlyKeys(entry, ["const", "title", "description"], `${key} choice ${index + 1}`);
      if (typeof entry.const !== "string" || typeof entry.title !== "string") {
        fail(`${key} choices require string const and title values.`);
      }
      const parsed = parseChoiceRecommendation(entry.title);
      const description = readOptionalText(entry.description, "description", `${key} choice ${index + 1}`);
      return {
        value: entry.const,
        label: parsed.label,
        ...(parsed.recommended ? { recommended: true } : {}),
        ...(description ? { description } : {}),
      };
    });
  }

  if (new Set(rawChoices.map((choice) => choice.value)).size !== rawChoices.length) {
    fail(`${key} choice values must be unique.`);
  }
  const usedLabels = new Set<string>();
  return rawChoices.map((choice) => ({
    ...choice,
    label: addUniqueChoiceLabel(choice.label, usedLabels),
  }));
}

function buildFieldPrompt(key: string, schema: Record<string, unknown>, hasCompanionEnum: boolean): string {
  const schemaTitle = readOptionalText(schema.title, "title", key);
  const title =
    schemaTitle?.toLowerCase() === "other" && key.endsWith("_other") && hasCompanionEnum
      ? "Other"
      : (schemaTitle ?? (key.endsWith("_other") && hasCompanionEnum ? "Other" : key));
  const description = readOptionalText(schema.description, "description", key);
  return description && description !== title ? `${title}\n\n${description}` : title;
}

interface ParsedTextConstraints {
  label?: string;
  minLength: number;
  maxLength?: number;
}

function parseFreeTextSchema(key: string, rawSchema: Record<string, unknown>): ParsedTextConstraints {
  assertOnlyKeys(rawSchema, ["type", "title", "description", "minLength", "maxLength"], key);
  const minLength = readNonNegativeInteger(rawSchema.minLength, 0, `${key}.minLength`);
  const maxLength =
    rawSchema.maxLength === undefined
      ? undefined
      : readNonNegativeInteger(rawSchema.maxLength, 0, `${key}.maxLength`);
  if (maxLength !== undefined && minLength > maxLength) fail(`${key}.minLength exceeds maxLength.`);
  const label = readOptionalText(rawSchema.title, "title", key);
  return {
    ...(label ? { label } : {}),
    minLength,
    ...(maxLength !== undefined ? { maxLength } : {}),
  };
}

function validateTextValue(key: string, selection: readonly string[], constraints: ParsedTextConstraints): string {
  if (selection.length !== 1) fail(`${key} requires exactly one text value.`);
  const [value] = selection;
  if (value === undefined) fail(`${key} requires exactly one text value.`);
  const charLength = [...value].length;
  if (charLength < constraints.minLength) {
    fail(`${key} must contain at least ${constraints.minLength} characters.`);
  }
  if (constraints.maxLength !== undefined && charLength > constraints.maxLength) {
    fail(`${key} must contain at most ${constraints.maxLength} characters.`);
  }
  return value;
}

function mapAcpElicitationField(
  key: string,
  rawSchema: unknown,
  required: boolean,
  hasCompanionEnum: boolean,
  pairedOther?: { key: string; schema: Record<string, unknown> },
): MappedField {
  if (!isRecord(rawSchema)) fail(`${key} must have an object schema.`);
  const type = rawSchema.type;
  const baseKeys = ["type", "title", "description"] as const;
  const questionText = buildFieldPrompt(key, rawSchema, hasCompanionEnum);
  const otherConstraints = pairedOther ? parseFreeTextSchema(pairedOther.key, pairedOther.schema) : undefined;

  if (type === "string") {
    const choices = readStringChoices(key, rawSchema);
    if (choices) {
      assertOnlyKeys(rawSchema, [...baseKeys, "enum", "enumNames", "oneOf", "anyOf"], key);
      const usedLabels = new Set([CLARIFICATION_CUSTOM_OPTION_LABEL]);
      const displayChoices = choices.map((choice) => ({
        ...choice,
        label: addUniqueChoiceLabel(choice.label, usedLabels),
      }));
      const options: ClarificationQuestion["options"] = displayChoices.map(
        ({ label, description, recommended }) => ({
          label,
          ...(description ? { description } : {}),
          ...(recommended ? { recommended: true } : {}),
        }),
      );
      const skipLabel =
        !required && !pairedOther ? addUniqueChoiceLabel(SKIP_OPTION_LABEL, usedLabels) : undefined;
      if (skipLabel) options.push({ label: skipLabel, kind: "skip" });
      const byLabel = new Map(displayChoices.map((choice) => [choice.label, choice.value]));
      return {
        key,
        question: {
          question: questionText,
          options,
          allowCustom: Boolean(pairedOther),
          ...(pairedOther ? { preserveCustomText: true } : {}),
          form: {
            required: required || Boolean(pairedOther),
            minSelections: 1,
            maxSelections: 1,
            ...(otherConstraints
              ? {
                  text: {
                    required: false,
                    minLength: otherConstraints.minLength,
                    ...(otherConstraints.maxLength !== undefined
                      ? { maxLength: otherConstraints.maxLength }
                      : {}),
                  },
                }
              : {}),
          },
        },
        decode: (selection, fromCustomInput) => {
          if (fromCustomInput) {
            if (!pairedOther || !otherConstraints) fail(`${key} does not allow free-text input.`);
            const value = validateTextValue(pairedOther.key, selection, otherConstraints);
            return [[pairedOther.key, value]];
          }
          if (!required && (selection.length === 0 || (skipLabel && selection.length === 1 && selection[0] === skipLabel))) {
            return [];
          }
          if (selection.length !== 1) fail(`${key} requires exactly one option.`);
          const [selected] = selection;
          if (selected === undefined) fail(`${key} requires exactly one option.`);
          const value = byLabel.get(selected);
          if (value === undefined) fail(`${key} has an unknown option label.`);
          return [[key, value]];
        },
      };
    }

    const textConstraints = parseFreeTextSchema(key, rawSchema);
    const question: ClarificationQuestion = {
      question: questionText,
      options: [],
      allowCustom: true,
      preserveCustomText: true,
      form: {
        required,
        text: {
          ...(textConstraints.label ? { label: textConstraints.label } : {}),
          required,
          minLength: textConstraints.minLength,
          ...(textConstraints.maxLength !== undefined ? { maxLength: textConstraints.maxLength } : {}),
        },
      },
    };
    return {
      key,
      question,
      decode: (selection, fromCustomInput) => {
        if (!required && !fromCustomInput && selection.length === 0) {
          return [];
        }
        const value = validateTextValue(key, selection, textConstraints);
        return [[key, value]];
      },
    };
  }

  if (type === "array") {
    assertOnlyKeys(rawSchema, [...baseKeys, "items", "minItems", "maxItems"], key);
    if (!isRecord(rawSchema.items)) fail(`${key}.items must describe string choices.`);
    assertOnlyKeys(rawSchema.items, ["type", "enum", "enumNames", "oneOf", "anyOf"], `${key}.items`);
    if (rawSchema.items.type !== undefined && rawSchema.items.type !== "string") {
      fail(`${key}.items.type must be string.`);
    }
    const choices = readStringChoices(key, rawSchema.items);
    if (!choices) fail(`${key}.items must include enum, oneOf, or anyOf.`);
    const minItems = readNonNegativeInteger(rawSchema.minItems, 0, `${key}.minItems`);
    const maxItems =
      rawSchema.maxItems === undefined
        ? undefined
        : readNonNegativeInteger(rawSchema.maxItems, 0, `${key}.maxItems`);
    if (maxItems !== undefined && minItems > maxItems) fail(`${key}.minItems exceeds maxItems.`);
    if (minItems > choices.length) fail(`${key}.minItems exceeds available choices.`);
    const usedLabels = new Set<string>([CLARIFICATION_CUSTOM_OPTION_LABEL]);
    const displayChoices = choices.map((choice) => ({
      ...choice,
      label: addUniqueChoiceLabel(choice.label, usedLabels),
    }));
    const emptyLabel =
      !pairedOther && minItems === 0 ? addUniqueChoiceLabel(EMPTY_ARRAY_OPTION_LABEL, usedLabels) : undefined;
    const skipLabel =
      !required && !pairedOther ? addUniqueChoiceLabel(SKIP_OPTION_LABEL, usedLabels) : undefined;
    const options: ClarificationQuestion["options"] = displayChoices.map(
      ({ label, description, recommended }) => ({
        label,
        ...(description ? { description } : {}),
        ...(recommended ? { recommended: true } : {}),
      }),
    );
    if (emptyLabel) options.push({ label: emptyLabel, kind: "empty" });
    if (skipLabel) options.push({ label: skipLabel, kind: "skip" });
    const byLabel = new Map(displayChoices.map((choice) => [choice.label, choice.value]));
    return {
      key,
      question: {
        question: questionText,
        options,
        multiSelect: true,
        allowCustom: Boolean(pairedOther),
        ...(pairedOther ? { preserveCustomText: true } : {}),
        form: {
          required: required || Boolean(pairedOther),
          minSelections: pairedOther ? Math.max(minItems, 1) : minItems,
          ...(maxItems !== undefined ? { maxSelections: maxItems } : {}),
          ...(otherConstraints
            ? {
                text: {
                  required: false,
                  minLength: otherConstraints.minLength,
                  ...(otherConstraints.maxLength !== undefined
                    ? { maxLength: otherConstraints.maxLength }
                    : {}),
                },
              }
            : {}),
        },
      },
      decode: (selection, fromCustomInput) => {
        if (fromCustomInput) {
          if (!pairedOther || !otherConstraints) fail(`${key} does not allow free-text input.`);
          const value = validateTextValue(pairedOther.key, selection, otherConstraints);
          return [[pairedOther.key, value]];
        }
        if (selection.some((value, index) => selection.indexOf(value) !== index)) {
          fail(`${key} contains duplicate selections.`);
        }
        if (!required && selection.length === 0) return [];
        if (skipLabel && selection.includes(skipLabel)) {
          if (selection.length !== 1) fail(`${key} skip option cannot be combined with other choices.`);
          return [];
        }
        if (emptyLabel && selection.includes(emptyLabel)) {
          if (selection.length !== 1) fail(`${key} empty-list option cannot be combined with other choices.`);
          return [[key, []]];
        }
        const values = selection.map((label) => {
          const value = byLabel.get(label);
          if (value === undefined) fail(`${key} has an unknown option label.`);
          return value;
        });
        if (values.length < minItems) fail(`${key} requires at least ${minItems} selections.`);
        if (maxItems !== undefined && values.length > maxItems) {
          fail(`${key} allows at most ${maxItems} selections.`);
        }
        return [[key, values]];
      },
    };
  }

  fail(`${key} has unsupported type ${String(type)}; only string and string-array fields are supported.`);
}

export function mapAcpElicitationToClarification(
  threadId: string,
  toolUseId: string,
  message: string,
  rawSchema: unknown,
): MappedAcpElicitationForm {
  if (!isRecord(rawSchema) || rawSchema.type !== "object" || !isRecord(rawSchema.properties)) {
    fail("requestedSchema must be an object schema with properties.");
  }
  assertOnlyKeys(
    rawSchema,
    ["$schema", "type", "title", "description", "properties", "required"],
    "requestedSchema",
  );
  if (rawSchema.$schema !== undefined && typeof rawSchema.$schema !== "string") {
    fail("requestedSchema.$schema must be a string.");
  }
  const propertyEntries = Object.entries(rawSchema.properties);
  if (propertyEntries.length === 0) fail("requestedSchema.properties must not be empty.");
  if (propertyEntries.some(([key]) => !key.trim())) fail("property names must not be empty.");
  const propertyMap = new Map(propertyEntries);
  const rawRequired = rawSchema.required;
  if (
    rawRequired !== undefined &&
    (!Array.isArray(rawRequired) || !rawRequired.every((key) => typeof key === "string"))
  ) {
    fail("requestedSchema.required must be an array of property names.");
  }
  const requiredList = (rawRequired ?? []) as string[];
  const required = new Set(requiredList);
  if (required.size !== requiredList.length || [...required].some((key) => !propertyMap.has(key))) {
    fail("requestedSchema.required contains duplicate or unknown property names.");
  }
  if (typeof message !== "string") fail("message must be a string.");
  const hasChoiceKeyword = (schema: Record<string, unknown>): boolean =>
    Object.hasOwn(schema, "oneOf") || Object.hasOwn(schema, "enum") || Object.hasOwn(schema, "anyOf");
  const isChoiceField = (schema: unknown): boolean => {
    if (!isRecord(schema)) return false;
    if (schema.type === "string") return hasChoiceKeyword(schema);
    if (schema.type === "array" && isRecord(schema.items)) return hasChoiceKeyword(schema.items);
    return false;
  };
  const isFreeTextField = (schema: unknown): schema is Record<string, unknown> =>
    isRecord(schema) && schema.type === "string" && !hasChoiceKeyword(schema);
  const hasCompanionEnumForKey = (key: string): boolean => {
    if (!key.endsWith("_other")) return false;
    return isChoiceField(propertyMap.get(key.slice(0, -"_other".length)));
  };

  // Pair optional choice fields (`<key>`) with their optional `<key>_other` free-text companion
  // so Antigravity `ask_question` renders as a single "choices + Other" question.
  const mergedOtherKeys = new Set<string>();
  const pairedOthers = new Map<string, { key: string; schema: Record<string, unknown> }>();
  for (const [key, schema] of propertyEntries) {
    if (!isChoiceField(schema) || required.has(key)) continue;
    const otherKey = `${key}_other`;
    if (required.has(otherKey)) continue;
    const otherSchema = propertyMap.get(otherKey);
    if (isFreeTextField(otherSchema)) {
      pairedOthers.set(key, { key: otherKey, schema: otherSchema });
      mergedOtherKeys.add(otherKey);
    }
  }

  const fields: MappedField[] = [];
  for (const [key, schema] of propertyEntries) {
    if (mergedOtherKeys.has(key)) continue;
    fields.push(
      mapAcpElicitationField(
        key,
        schema,
        required.has(key),
        hasCompanionEnumForKey(key),
        pairedOthers.get(key),
      ),
    );
  }

  return {
    request: {
      toolUseId,
      threadId,
      questions: fields.map((field) => field.question),
      declineOnDismiss: true,
      ...(message.trim() ? { contextMessage: message.trim() } : {}),
    },
    decode: (answers) => {
      if (answers.toolUseId !== toolUseId) fail("answer toolUseId does not match the pending form.");
      if (!Array.isArray(answers.selections) || answers.selections.length !== fields.length) {
        fail(`expected ${fields.length} field answers.`);
      }
      const customIndices = answers.customInputIndices ?? [];
      if (
        !Array.isArray(customIndices) ||
        !customIndices.every((index) => Number.isSafeInteger(index) && index >= 0 && index < fields.length) ||
        new Set(customIndices).size !== customIndices.length
      ) {
        fail("custom-input provenance is invalid.");
      }
      const content: Record<string, unknown> = {};
      fields.forEach((field, index) => {
        const selection = answers.selections[index];
        if (!Array.isArray(selection) || !selection.every((value) => typeof value === "string")) {
          fail(`${field.key} answer must be an array of strings.`);
        }
        for (const [wireKey, wireValue] of field.decode(selection, customIndices.includes(index))) {
          content[wireKey] = wireValue;
        }
      });
      return content;
    },
  };
}

function createElicitationToolUseId(
  threadId: string,
  request: AcpElicitationRequest,
  hasPending: (toolUseId: string) => boolean,
): string {
  const rawToolCallId = request.toolCallId?.trim();
  if (rawToolCallId && !hasPending(rawToolCallId)) {
    return rawToolCallId;
  }
  const wireId = `${request.sessionId}:${JSON.stringify(request.jsonRpcRequestId)}:${rawToolCallId ?? ""}`;
  return `agy_elicitation:${encodeURIComponent(threadId)}:${encodeURIComponent(wireId)}:${nextAcpElicitationId++}`;
}

function isUserDismissal(answers: ClarificationAnswers): boolean {
  return answers.dismissed === true;
}

export function createAcpElicitationHandler(
  threadId: string,
  deps: AcpElicitationBridgeDeps,
): AcpElicitationHandler {
  const registerPending =
    deps.registerPending ??
    ((id, toolUseId, questions, validate, requestOptions) =>
      registerPendingClarification(id, toolUseId, { questions, validate, ...requestOptions }));
  const cancelPending = deps.cancelPending ?? cancelPendingClarification;
  const hasPending = deps.hasPending ?? ((id) => getPendingClarificationByToolUseId(id) !== undefined);
  return async (wireRequest): Promise<AcpElicitationOutcome> => {
    if (wireRequest.signal.aborted) return { action: "cancel" };
    const toolUseId = createElicitationToolUseId(threadId, wireRequest, hasPending);
    const mapped = mapAcpElicitationToClarification(
      threadId,
      toolUseId,
      wireRequest.message,
      wireRequest.requestedSchema,
    );
    const pendingAnswers = registerPending(
      threadId,
      toolUseId,
      mapped.request.questions,
      (answers) => {
        mapped.decode(answers);
      },
      {
        ...(mapped.request.presentation ? { presentation: mapped.request.presentation } : {}),
        ...(mapped.request.declineOnDismiss ? { declineOnDismiss: mapped.request.declineOnDismiss } : {}),
        ...(mapped.request.contextMessage ? { contextMessage: mapped.request.contextMessage } : {}),
      },
    );
    const answerResult = pendingAnswers.then(
      (answers) => ({ kind: "answers" as const, answers }),
      (error: unknown) => ({ kind: "cancelled" as const, error }),
    );
    const cancelForAbort = () =>
      cancelPending(toolUseId, "Antigravity elicitation cancelled by the remote peer.");
    wireRequest.signal.addEventListener("abort", cancelForAbort, { once: true });
    if (wireRequest.signal.aborted) cancelForAbort();
    if (wireRequest.signal.aborted) {
      await answerResult;
      wireRequest.signal.removeEventListener("abort", cancelForAbort);
      return { action: "cancel" };
    }

    try {
      deps.updateThreadRunning();
      // The waiter must exist before the renderer receives the request.
      deps.emit("clarification.requested", "主代理需要你回答几个问题。", mapped.request, "started");
      const result = await answerResult;
      if (wireRequest.signal.aborted) {
        deps.emit("clarification.answered", "Antigravity 表单请求已取消。", mapped.request, "completed");
        return { action: "cancel" };
      }
      if (result.kind === "cancelled") {
        deps.emit("clarification.answered", "Antigravity 表单请求已取消。", mapped.request, "completed");
        return { action: "cancel" };
      }
      if (isUserDismissal(result.answers)) {
        deps.updateThreadRunning();
        deps.emit("clarification.answered", "已跳过澄清问题。", mapped.request, "completed");
        return { action: "decline" };
      }
      let content: Record<string, unknown>;
      try {
        content = mapped.decode(result.answers);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        deps.emit(
          "clarification.answered",
          `Antigravity 表单输入无效，未提交：${detail}`,
          mapped.request,
          "completed",
        );
        throw error;
      }
      deps.updateThreadRunning();
      deps.emit(
        "clarification.answered",
        formatClarificationAnswersSummary(mapped.request, result.answers),
        mapped.request,
        "completed",
        result.answers,
      );
      return { action: "accept", content };
    } catch (error) {
      cancelPending(toolUseId, "Antigravity elicitation handler failed.");
      throw error;
    } finally {
      wireRequest.signal.removeEventListener("abort", cancelForAbort);
    }
  };
}
