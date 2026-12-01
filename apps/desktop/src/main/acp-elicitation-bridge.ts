import type { AcpElicitationHandler, AcpElicitationOutcome, AcpElicitationRequest } from "@eco/runtime";
import { CLARIFICATION_CUSTOM_OPTION_LABEL } from "../shared/clarification";
import type { ClarificationAnswers, ClarificationQuestion, ClarificationRequest } from "../shared/ipc";
import {
  cancelPendingClarification,
  formatClarificationAnswersSummary,
  registerPendingClarification,
} from "./clarification-bridge.js";

/**
 * Lossless bridge boundary: object forms with flat string fields and string enums,
 * plus string-array enum fields for multi-select. Nested objects, numeric/boolean
 * fields, refs, defaults, patterns, and conditional schemas are rejected explicitly.
 */
const EMPTY_ARRAY_OPTION_LABEL = "提交空列表";
let nextAcpElicitationId = 1;

export type AcpElicitationBridgeEmitType = "clarification.requested" | "clarification.answered";

export interface AcpElicitationBridgeDeps {
  emit: (
    type: AcpElicitationBridgeEmitType,
    message: string,
    clarification: ClarificationRequest,
    toolStatus: "started" | "completed",
  ) => void;
  updateThreadRunning: () => void;
  registerPending?: (
    threadId: string,
    toolUseId: string,
    questions: ClarificationRequest["questions"],
    validate: (answers: ClarificationAnswers) => void,
    requestOptions?: Pick<ClarificationRequest, "presentation" | "contextMessage">,
  ) => Promise<ClarificationAnswers>;
  cancelPending?: (toolUseId: string, reason: string) => boolean;
}

type WireChoice = { label: string; value: string; description?: string };

interface MappedField {
  key: string;
  question: ClarificationQuestion;
  decode: (
    selection: readonly string[],
    fromCustomInput: boolean,
  ) => { present: true; value: unknown } | { present: false };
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
    rawChoices = values.map((value, index) => ({
      value,
      label: Array.isArray(names) ? (names[index] as string) : value,
    }));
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
      const description = readOptionalText(entry.description, "description", `${key} choice ${index + 1}`);
      return {
        value: entry.const,
        label: entry.title,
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

function mapAcpElicitationField(
  key: string,
  rawSchema: unknown,
  required: boolean,
  hasCompanionEnum: boolean,
): MappedField {
  if (!isRecord(rawSchema)) fail(`${key} must have an object schema.`);
  const type = rawSchema.type;
  const baseKeys = ["type", "title", "description"] as const;
  const questionText = buildFieldPrompt(key, rawSchema, hasCompanionEnum);
  if (type === "string") {
    const choices = readStringChoices(key, rawSchema);
    if (choices) {
      assertOnlyKeys(rawSchema, [...baseKeys, "enum", "enumNames", "oneOf", "anyOf"], key);
      const usedLabels = new Set([CLARIFICATION_CUSTOM_OPTION_LABEL]);
      const displayChoices = choices.map((choice) => ({
        ...choice,
        label: addUniqueChoiceLabel(choice.label, usedLabels),
      }));
      const options: ClarificationQuestion["options"] = displayChoices.map(({ label, description }) => ({
        label,
        ...(description ? { description } : {}),
      }));
      const byLabel = new Map(displayChoices.map((choice) => [choice.label, choice.value]));
      return {
        key,
        question: {
          question: questionText,
          options,
          allowCustom: false,
          form: { required, minSelections: 1, maxSelections: 1 },
        },
        decode: (selection, fromCustomInput) => {
          if (fromCustomInput) fail(`${key} does not allow free-text input.`);
          if (!required && selection.length === 0) return { present: false };
          if (selection.length !== 1) fail(`${key} requires exactly one option.`);
          const [selected] = selection;
          if (selected === undefined) fail(`${key} requires exactly one option.`);
          const value = byLabel.get(selected);
          if (value === undefined) fail(`${key} has an unknown option label.`);
          return { present: true, value };
        },
      };
    }

    assertOnlyKeys(rawSchema, [...baseKeys, "minLength", "maxLength"], key);
    const minLength = readNonNegativeInteger(rawSchema.minLength, 0, `${key}.minLength`);
    const maxLength =
      rawSchema.maxLength === undefined
        ? undefined
        : readNonNegativeInteger(rawSchema.maxLength, 0, `${key}.maxLength`);
    if (maxLength !== undefined && minLength > maxLength) fail(`${key}.minLength exceeds maxLength.`);
    const textLabel = readOptionalText(rawSchema.title, "title", key);
    const options: ClarificationQuestion["options"] = [];
    const question: ClarificationQuestion = {
      question: questionText,
      options,
      allowCustom: true,
      preserveCustomText: true,
      form: {
        required,
        text: {
          ...(textLabel ? { label: textLabel } : {}),
          required,
          minLength,
          ...(maxLength !== undefined ? { maxLength } : {}),
        },
      },
    };
    return {
      key,
      question,
      decode: (selection, fromCustomInput) => {
        if (!required && !fromCustomInput && selection.length === 0) {
          return { present: false };
        }
        if (selection.length !== 1) fail(`${key} requires exactly one text value.`);
        const [value] = selection;
        if (value === undefined) fail(`${key} requires exactly one text value.`);
        const charLength = [...value].length;
        if (charLength < minLength) fail(`${key} must contain at least ${minLength} characters.`);
        if (maxLength !== undefined && charLength > maxLength) {
          fail(`${key} must contain at most ${maxLength} characters.`);
        }
        return { present: true, value };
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
      minItems === 0 ? addUniqueChoiceLabel(EMPTY_ARRAY_OPTION_LABEL, usedLabels) : undefined;
    const options: ClarificationQuestion["options"] = displayChoices.map(({ label, description }) => ({
      label,
      ...(description ? { description } : {}),
    }));
    if (emptyLabel) options.push({ label: emptyLabel, kind: "empty" });
    const byLabel = new Map(displayChoices.map((choice) => [choice.label, choice.value]));
    return {
      key,
      question: {
        question: questionText,
        options,
        multiSelect: true,
        allowCustom: false,
        form: {
          required,
          minSelections: minItems,
          ...(maxItems !== undefined ? { maxSelections: maxItems } : {}),
        },
      },
      decode: (selection, fromCustomInput) => {
        if (fromCustomInput) fail(`${key} does not allow free-text input.`);
        if (selection.some((value, index) => selection.indexOf(value) !== index)) {
          fail(`${key} contains duplicate selections.`);
        }
        if (!required && selection.length === 0) return { present: false };
        if (emptyLabel && selection.includes(emptyLabel)) {
          if (selection.length !== 1) fail(`${key} empty-list option cannot be combined with other choices.`);
          return { present: true, value: [] };
        }
        const values = selection.map((label) => {
          const value = byLabel.get(label);
          if (value === undefined) fail(`${key} has an unknown option label.`);
          return value;
        });
        if (values.length < minItems) fail(`${key} requires at least ${minItems} selections.`);
        if (maxItems !== undefined && values.length > maxItems)
          fail(`${key} allows at most ${maxItems} selections.`);
        return { present: true, value: values };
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
  const hasCompanionEnumForKey = (key: string): boolean => {
    if (!key.endsWith("_other")) return false;
    const candidate = propertyMap.get(key.slice(0, -"_other".length));
    if (!isRecord(candidate)) return false;
    if (candidate.type === "string") return hasChoiceKeyword(candidate);
    if (candidate.type === "array" && isRecord(candidate.items)) return hasChoiceKeyword(candidate.items);
    return false;
  };
  const fields = propertyEntries.map(([key, schema]) =>
    mapAcpElicitationField(key, schema, required.has(key), hasCompanionEnumForKey(key)),
  );
  return {
    request: {
      toolUseId,
      threadId,
      questions: fields.map((field) => field.question),
      presentation: "form",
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
        const decoded = field.decode(selection, customIndices.includes(index));
        if (decoded.present) content[field.key] = decoded.value;
      });
      return content;
    },
  };
}

function createElicitationToolUseId(threadId: string, request: AcpElicitationRequest): string {
  const wireId = `${request.sessionId}:${JSON.stringify(request.jsonRpcRequestId)}:${request.toolCallId ?? ""}`;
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
  return async (wireRequest): Promise<AcpElicitationOutcome> => {
    if (wireRequest.signal.aborted) return { action: "cancel" };
    const toolUseId = createElicitationToolUseId(threadId, wireRequest);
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
      deps.emit("clarification.requested", "Antigravity 需要你提供信息。", mapped.request, "started");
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
        deps.emit("clarification.answered", "已跳过 Antigravity 表单。", mapped.request, "completed");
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
